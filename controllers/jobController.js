const Company = require("../models/Company");
const Job = require("../models/Job");
const Application = require("../models/Application");
const asyncHandler = require("../utils/asyncHandler");
const httpError = require("../utils/httpError");
const { slugify, parseStringList } = require("../utils/formatters");

const EXPERIENCE_FILTERS = {
  "0-1": { minimum: 0, maximum: 1 },
  "1-3": { minimum: 1, maximum: 3 },
  "3-5": { minimum: 3, maximum: 5 },
  "5+": { minimum: 5, maximum: null },
};

function experienceRangeMatches(storedExperience, selectedExperience) {
  if (selectedExperience === "Internship") {
    return /internship/i.test(String(storedExperience || ""));
  }

  const selected = EXPERIENCE_FILTERS[selectedExperience];
  if (!selected) {
    return new RegExp(escapeRegex(selectedExperience), "i").test(String(storedExperience || ""));
  }

  const values = String(storedExperience || "").match(/\d+(?:\.\d+)?/g);
  if (!values?.length) return false;

  const recordMinimum = Number(values[0]);
  const recordMaximum = values.length > 1
    ? Number(values[1])
    : /\+/.test(storedExperience)
      ? Number.POSITIVE_INFINITY
      : recordMinimum;

  return (
    (selected.maximum === null || recordMinimum <= selected.maximum) &&
    recordMaximum >= selected.minimum
  );
}

function buildExperienceRangeExpression(selected) {
  const expression = {
    $let: {
      vars: { experienceText: { $ifNull: ["$experience", ""] } },
      in: {
        $let: {
          vars: {
            experienceNumbers: {
              $map: {
                input: {
                  $regexFindAll: {
                    input: "$$experienceText",
                    regex: "[0-9]+(?:\\.[0-9]+)?",
                  },
                },
                as: "numberMatch",
                in: { $toDouble: "$$numberMatch.match" },
              },
            },
            isOpenEnded: {
              $regexMatch: { input: "$$experienceText", regex: "\\+" },
            },
          },
          in: {
            $let: {
              vars: {
                recordMinimum: { $arrayElemAt: ["$$experienceNumbers", 0] },
                recordMaximum: {
                  $cond: [
                    { $gte: [{ $size: "$$experienceNumbers" }, 2] },
                    { $arrayElemAt: ["$$experienceNumbers", 1] },
                    {
                      $cond: [
                        "$$isOpenEnded",
                        1e12,
                        { $arrayElemAt: ["$$experienceNumbers", 0] },
                      ],
                    },
                  ],
                },
              },
              in: {
                $and: [
                  { $gte: ["$$recordMaximum", selected.minimum] },
                  ...(selected.maximum === null
                    ? []
                    : [{ $lte: ["$$recordMinimum", selected.maximum] }]),
                ],
              },
            },
          },
        },
      },
    },
  };

  return { $expr: expression };
}

async function findOrCreateCompany({ name, location, createdBy, extras = {} }) {
  const slug = slugify(name);
  let company = await Company.findOne({ slug });

  if (company) {
    if (String(company.createdBy) !== String(createdBy)) {
      throw httpError("A company with this name belongs to another recruiter", 409);
    }
    return company;
  }

  try {
    return await Company.create({
      name: name.trim(),
      slug,
      location: location || extras.location || "",
      industry: extras.industry || "",
      employees: extras.employees || "",
      about: extras.about || "",
      website: extras.website || "",
      createdBy,
    });
  } catch (error) {
    if (Number(error?.code) !== 11000) {
      throw error;
    }

    company = await Company.findOne({ slug });
    if (company && String(company.createdBy) === String(createdBy)) {
      return company;
    }
    if (company) {
      throw httpError("A company with this name belongs to another recruiter", 409);
    }
    throw error;
  }
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function mongoSupportsTransactions() {
  const type = Job.db?.client?.topology?.description?.type;
  return type === "ReplicaSetWithPrimary" || type === "Sharded" || type === "LoadBalanced";
}

async function deleteJobAndApplications(job) {
  if (mongoSupportsTransactions()) {
    const session = await Job.startSession();
    try {
      await session.withTransaction(async () => {
        await Application.deleteMany({ job: job._id }, { session });
        await job.deleteOne({ session });
      });
    } finally {
      await session.endSession();
    }
    return;
  }

  await Application.deleteMany({ job: job._id });
  await job.deleteOne();
}

function buildJobFilter(query) {
  const filter = {};
  const q = String(query.q || "").trim();
  const location = String(query.location || "").trim();
  const type = String(query.type || "");
  const category = String(query.category || "");
  const experience = String(query.experience || "").trim();
  const company = String(query.company || "").trim();
  const remote = query.remote;

  if (q) {
    const regex = new RegExp(escapeRegex(q), "i");
    filter.$or = [
      { title: regex },
      { company: regex },
      { tags: regex },
      { category: regex },
      { location: regex },
    ];
  }

  if (location) {
    filter.location = new RegExp(escapeRegex(location), "i");
  }

  if (type && type !== "All") {
    filter.type = type;
  }

  if (category && category !== "all") {
    filter.category = category;
  }

  if (experience) {
    const selectedExperience = EXPERIENCE_FILTERS[experience];
    if (selectedExperience) {
      Object.assign(filter, buildExperienceRangeExpression(selectedExperience));
    } else if (experience.toLowerCase() === "internship") {
      filter.experience = /internship/i;
    } else {
      filter.experience = new RegExp(escapeRegex(experience), "i");
    }
  }

  if (company) {
    filter.companyId = company.toLowerCase();
  }

  if (remote === "true" || remote === true) {
    filter.remote = true;
  }

  return filter;
}

const getJobs = asyncHandler(async (req, res) => {
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 50);
  const skip = (page - 1) * limit;
  const filter = buildJobFilter(req.query);

  const [jobs, total] = await Promise.all([
    Job.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).populate("postedBy", "name"),
    Job.countDocuments(filter),
  ]);

  res.status(200).json({
    success: true,
    count: jobs.length,
    total,
    page,
    limit,
    pages: Math.ceil(total / limit) || 1,
    jobs: jobs.map((job) => job.toPublicObject()),
  });
});

const getJobById = asyncHandler(async (req, res) => {
  const job = await Job.findById(req.params.id).populate("postedBy", "name");

  if (!job) {
    throw httpError("Job not found", 404);
  }

  const payload = job.toPublicObject();
  payload.applied = false;
  payload.isOwner = Boolean(req.user && String(job.postedBy?._id || job.postedBy) === String(req.user._id));

  if (req.user && req.user.role === "jobSeeker") {
    payload.applied = Boolean(
      await Application.exists({ job: job._id, applicant: req.user._id })
    );
  }

  res.status(200).json({
    success: true,
    job: payload,
  });
});

const getMyJobs = asyncHandler(async (req, res) => {
  const jobs = await Job.find({ postedBy: req.user._id })
    .sort({ createdAt: -1 })
    .populate("postedBy", "name");

  const jobIds = jobs.map((job) => job._id);
  const countsByJob = jobIds.length > 0
    ? await Application.aggregate([
        { $match: { job: { $in: jobIds } } },
        { $group: { _id: "$job", count: { $sum: 1 } } },
      ])
    : [];
  const countMap = countsByJob.reduce((acc, row) => {
    acc[String(row._id)] = row.count;
    return acc;
  }, {});

  res.status(200).json({
    success: true,
    count: jobs.length,
    jobs: jobs.map((job) =>
      job.toPublicObject({ applicationsCount: countMap[String(job._id)] || 0 })
    ),
  });
});

const createJob = asyncHandler(async (req, res) => {
  const companyName = req.body.company.trim();
  const location = req.body.location.trim();
  const company = await findOrCreateCompany({
    name: companyName,
    location,
    createdBy: req.user._id,
  });

  const job = await Job.create({
    title: req.body.title.trim(),
    company: company.name,
    companyId: company.slug,
    companyRef: company._id,
    location,
    type: req.body.type || "Full-time",
    category: req.body.category || "it-software",
    salary: (req.body.salary || "").trim(),
    experience: (req.body.experience || "").trim(),
    remote: Boolean(req.body.remote) || location.toLowerCase() === "remote",
    tags: parseStringList(req.body.tags),
    description: req.body.description.trim(),
    requirements: parseStringList(req.body.requirements),
    postedBy: req.user._id,
  });

  await job.populate("postedBy", "name");

  res.status(201).json({
    success: true,
    message: "Job posted",
    job: job.toPublicObject(),
  });
});

const updateJob = asyncHandler(async (req, res) => {
  const job = await Job.findById(req.params.id);

  if (!job) {
    throw httpError("Job not found", 404);
  }

  if (String(job.postedBy) !== String(req.user._id)) {
    throw httpError("You can only update jobs you posted", 403);
  }

  const updatable = [
    "title",
    "location",
    "type",
    "category",
    "salary",
    "experience",
    "remote",
    "description",
  ];

  updatable.forEach((field) => {
    if (req.body[field] !== undefined) {
      job[field] = typeof req.body[field] === "string" ? req.body[field].trim() : req.body[field];
    }
  });

  if (req.body.tags !== undefined) {
    job.tags = parseStringList(req.body.tags);
  }
  if (req.body.requirements !== undefined) {
    job.requirements = parseStringList(req.body.requirements);
  }
  if (req.body.company) {
    const company = await findOrCreateCompany({
      name: req.body.company,
      location: job.location,
      createdBy: req.user._id,
    });
    job.company = company.name;
    job.companyId = company.slug;
    job.companyRef = company._id;
  }

  await job.save();
  await job.populate("postedBy", "name");

  res.status(200).json({
    success: true,
    message: "Job updated",
    job: job.toPublicObject(),
  });
});

const deleteJob = asyncHandler(async (req, res) => {
  const job = await Job.findById(req.params.id);

  if (!job) {
    throw httpError("Job not found", 404);
  }

  if (String(job.postedBy) !== String(req.user._id)) {
    throw httpError("You can only delete jobs you posted", 403);
  }

  await deleteJobAndApplications(job);

  res.status(200).json({
    success: true,
    message: "Job deleted",
  });
});

module.exports = {
  getJobs,
  findOrCreateCompany,
  buildJobFilter,
  experienceRangeMatches,
  getJobs,
  getJobById,
  getMyJobs,
  createJob,
  updateJob,
  deleteJob,
};
