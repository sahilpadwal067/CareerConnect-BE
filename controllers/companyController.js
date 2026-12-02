const mongoose = require("mongoose");
const Company = require("../models/Company");
const Job = require("../models/Job");
const asyncHandler = require("../utils/asyncHandler");
const httpError = require("../utils/httpError");
const { slugify } = require("../utils/formatters");
const { isValidCompanyWebsite } = require("../middleware/validateCompany");

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasDuplicateSlug(error) {
  return Number(error?.code) === 11000;
}

function supportsCompanyTransactions() {
  const type = Company.db?.client?.topology?.description?.type;
  return type === "ReplicaSetWithPrimary" || type === "Sharded" || type === "LoadBalanced";
}

function companyJobFilter(company, slug) {
  return {
    $or: [
      { companyRef: company._id },
      { companyId: slug },
    ],
  };
}

function isObjectId(value) {
  return mongoose.Types.ObjectId.isValid(value) && String(new mongoose.Types.ObjectId(value)) === value;
}

async function withOpenRoles(companies) {
  const slugs = companies.map((company) => company.slug);
  const counts = await Job.aggregate([
    { $match: { companyId: { $in: slugs } } },
    { $group: { _id: "$companyId", total: { $sum: 1 } } },
  ]);
  const countMap = Object.fromEntries(counts.map((item) => [item._id, item.total]));

  return companies.map((company) =>
    company.toPublicObject(countMap[company.slug] || 0)
  );
}

const getCompanies = asyncHandler(async (req, res) => {
  const q = (req.query.q || "").trim();
  const filter = q
    ? {
        $or: [
          { name: new RegExp(escapeRegex(q), "i") },
          { industry: new RegExp(escapeRegex(q), "i") },
          { location: new RegExp(escapeRegex(q), "i") },
        ],
      }
    : {};

  const companies = await Company.find(filter).sort({ name: 1 });

  res.status(200).json({
    success: true,
    count: companies.length,
    companies: await withOpenRoles(companies),
  });
});

const getCompany = asyncHandler(async (req, res) => {
  const { idOrSlug } = req.params;
  let found = null;

  if (isObjectId(idOrSlug)) {
    found = await Company.findById(idOrSlug);
  }
  if (!found) {
    found = await Company.findOne({ slug: idOrSlug.toLowerCase() });
  }

  if (!found) {
    throw httpError("Company not found", 404);
  }

  const [payload] = await withOpenRoles([found]);
  const jobs = await Job.find({ companyId: found.slug })
    .sort({ createdAt: -1 })
    .populate("postedBy", "name");

  res.status(200).json({
    success: true,
    company: payload,
    jobs: jobs.map((job) => job.toPublicObject()),
  });
});

const createCompany = asyncHandler(async (req, res) => {
  if (!isValidCompanyWebsite(req.body.website)) {
    throw httpError("Website must be a valid HTTP or HTTPS URL", 400);
  }

  const slug = slugify(req.body.name);
  const existing = await Company.findOne({ slug });
  if (existing) {
    throw httpError("A company with this name already exists", 409);
  }

  const company = await Company.create({
    name: req.body.name.trim(),
    slug,
    industry: (req.body.industry || "").trim(),
    location: (req.body.location || "").trim(),
    employees: (req.body.employees || "").trim(),
    about: (req.body.about || "").trim(),
    website: (req.body.website || "").trim(),
    createdBy: req.user._id,
  });

  res.status(201).json({
    success: true,
    message: "Company created",
    company: company.toPublicObject(0),
  });
});

const updateCompany = asyncHandler(async (req, res) => {
  const company = await Company.findById(req.params.id);

  if (!company) {
    throw httpError("Company not found", 404);
  }

  if (String(company.createdBy) !== String(req.user._id)) {
    throw httpError("You can only update companies you created", 403);
  }

  if (!isValidCompanyWebsite(req.body.website)) {
    throw httpError("Website must be a valid HTTP or HTTPS URL", 400);
  }

  const oldName = company.name;
  const oldSlug = company.slug;
  const nextName = req.body.name === undefined ? oldName : String(req.body.name).trim();
  const nextSlug = req.body.name ? slugify(nextName) : oldSlug;
  const identityChanged = nextName !== oldName || nextSlug !== oldSlug;

  if (nextSlug !== oldSlug) {
    const conflict = await Company.findOne({ slug: nextSlug, _id: { $ne: company._id } });
    if (conflict) {
      throw httpError("A company with this name already exists", 409);
    }
  }

  ["name", "industry", "location", "employees", "about", "website"].forEach((field) => {
    if (req.body[field] !== undefined) {
      company[field] = String(req.body[field]).trim();
    }
  });

  if (req.body.name) {
    company.slug = nextSlug;
  }

  const restoreCompany = () => {
    company.name = oldName;
    company.slug = oldSlug;
  };
  const updateRelatedJobs = (session) =>
    Job.updateMany(
      companyJobFilter(company, oldSlug),
      { $set: { company: nextName, companyId: nextSlug } },
      session ? { session } : {}
    );

  if (identityChanged && supportsCompanyTransactions()) {
    const session = await Company.startSession();
    try {
      await session.withTransaction(async () => {
        await company.save({ session });
        await updateRelatedJobs(session);
      });
    } catch (error) {
      restoreCompany();
      if (hasDuplicateSlug(error)) {
        throw httpError("A company with this name already exists", 409);
      }
      throw error;
    } finally {
      await session.endSession();
    }
  } else {
    let companySaved = false;
    let jobsUpdateAttempted = false;
    try {
      await company.save();
      companySaved = true;
      if (identityChanged) {
        jobsUpdateAttempted = true;
        await updateRelatedJobs();
      }
    } catch (error) {
      restoreCompany();
      if (companySaved || jobsUpdateAttempted) {
        try {
          if (companySaved) {
            await company.save();
          }
          if (jobsUpdateAttempted) {
            await Job.updateMany(
              companyJobFilter(company, nextSlug),
              { $set: { company: oldName, companyId: oldSlug } }
            );
          }
        } catch (_rollbackError) {
          throw httpError("Company update could not be completed safely", 500);
        }
      }
      if (hasDuplicateSlug(error)) {
        throw httpError("A company with this name already exists", 409);
      }
      throw error;
    }
  }

  const [payload] = await withOpenRoles([company]);

  res.status(200).json({
    success: true,
    message: "Company updated",
    company: payload,
  });
});

module.exports = {
  getCompanies,
  getCompany,
  createCompany,
  updateCompany,
};
