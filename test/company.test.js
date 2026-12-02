const assert = require("node:assert/strict");
const test = require("node:test");

const Company = require("../models/Company");
const Job = require("../models/Job");
const companyController = require("../controllers/companyController");
const { findOrCreateCompany } = require("../controllers/jobController");
const { isValidCompanyWebsite, validateCompany } = require("../middleware/validateCompany");

function invoke(handler, req) {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        resolve({ status: this.statusCode, body });
      },
    };
    handler(req, res, reject);
  });
}

function duplicateKeyError() {
  const error = new Error("duplicate key");
  error.code = 11000;
  return error;
}

test("company URL, search, ownership, and rename integrity", async (t) => {
  const originals = {
    companyFind: Company.find,
    companyFindOne: Company.findOne,
    companyFindById: Company.findById,
    companyCreate: Company.create,
    jobAggregate: Job.aggregate,
    jobUpdateMany: Job.updateMany,
  };

  t.after(() => {
    Company.find = originals.companyFind;
    Company.findOne = originals.companyFindOne;
    Company.findById = originals.companyFindById;
    Company.create = originals.companyCreate;
    Job.aggregate = originals.jobAggregate;
    Job.updateMany = originals.jobUpdateMany;
  });

  await t.test("accepts only normal HTTP/HTTPS website URLs", () => {
    for (const url of ["https://example.com", "http://example.com/path?q=1"]) {
      assert.equal(isValidCompanyWebsite(url), true);
    }
    for (const url of ["javascript:alert(1)", "data:text/html,hi", "ftp://example.com", "not a url"]) {
      assert.equal(isValidCompanyWebsite(url), false);
    }

    let status;
    let body;
    validateCompany(
      { body: { name: "Example Co", website: "javascript:alert(1)" } },
      {
        status(code) {
          status = code;
          return this;
        },
        json(value) {
          body = value;
        },
      },
      () => assert.fail("unsafe website must be rejected")
    );
    assert.equal(status, 400);
    assert.match(body.errors[0], /HTTP or HTTPS/);
  });

  await t.test("escapes regex search while preserving literal partial matching", async () => {
    let capturedFilter;
    Company.find = (filter) => {
      capturedFilter = filter;
      return { sort: async () => [] };
    };
    Job.aggregate = async () => [];

    const response = await invoke(companyController.getCompanies, { query: { q: ".*" } });
    assert.equal(response.status, 200);
    const regex = capturedFilter.$or[0].name;
    assert.equal(regex.source, "\\.\\*");
    assert.equal(regex.test("Example .* Company"), true);
    assert.equal(regex.test("Example Company"), false);
  });

  await t.test("does not reuse a matching slug owned by another recruiter", async () => {
    const foreignCompany = { slug: "acme", createdBy: "recruiter-a" };
    Company.findOne = async () => foreignCompany;
    Company.create = async () => assert.fail("must not create or modify a foreign company");

    await assert.rejects(
      findOrCreateCompany({ name: "Acme", createdBy: "recruiter-b" }),
      (error) => error.statusCode === 409
    );

    const ownedCompany = { slug: "acme", createdBy: "recruiter-b" };
    Company.findOne = async () => ownedCompany;
    assert.equal(
      await findOrCreateCompany({ name: "Acme", createdBy: "recruiter-b" }),
      ownedCompany
    );
  });

  await t.test("handles a duplicate slug race without using a foreign company", async () => {
    const foreignCompany = { slug: "acme", createdBy: "recruiter-a" };
    let lookups = 0;
    Company.findOne = async () => (++lookups === 1 ? null : foreignCompany);
    Company.create = async () => {
      throw duplicateKeyError();
    };

    await assert.rejects(
      findOrCreateCompany({ name: "Acme", createdBy: "recruiter-b" }),
      (error) => error.statusCode === 409
    );
  });

  await t.test("renames a company and synchronizes slug and name on related jobs", async () => {
    const company = {
      _id: "company-id",
      createdBy: "recruiter-a",
      name: "Acme Inc",
      slug: "acme-inc",
      website: "https://old.example",
      async save() {},
      toPublicObject() {
        return { id: this.slug, _id: this._id, name: this.name, slug: this.slug };
      },
    };
    let jobUpdate;
    Company.findById = async () => company;
    Company.findOne = async () => null;
    Job.updateMany = async (filter, update) => {
      jobUpdate = { filter, update };
      return { modifiedCount: 2 };
    };
    Job.aggregate = async () => [];

    const response = await invoke(companyController.updateCompany, {
      params: { id: "company-id" },
      body: { name: "Acme Global", website: "https://new.example" },
      user: { _id: "recruiter-a" },
    });

    assert.equal(response.status, 200);
    assert.equal(company.slug, "acme-global");
    assert.equal(jobUpdate.filter.$or[0].companyRef, "company-id");
    assert.equal(jobUpdate.filter.$or[1].companyId, "acme-inc");
    assert.deepEqual(jobUpdate.update.$set, { company: "Acme Global", companyId: "acme-global" });
    assert.equal(response.body.company.id, "acme-global");
    assert.equal(response.body.company._id, "company-id");
  });

  await t.test("rejects duplicate rename slugs without touching company or jobs", async () => {
    const company = {
      _id: "company-id",
      createdBy: "recruiter-a",
      name: "Acme Inc",
      slug: "acme-inc",
      save: async () => assert.fail("duplicate slug must be checked before save"),
    };
    Company.findById = async () => company;
    Company.findOne = async () => ({ _id: "other-company", slug: "acme-global" });
    Job.updateMany = async () => assert.fail("duplicate slug must not change job references");

    await assert.rejects(
      invoke(companyController.updateCompany, {
        params: { id: "company-id" },
        body: { name: "Acme Global" },
        user: { _id: "recruiter-a" },
      }),
      (error) => error.statusCode === 409
    );
    assert.equal(company.slug, "acme-inc");
  });

  await t.test("maps a duplicate-key rename race to conflict before updating jobs", async () => {
    const company = {
      _id: "company-id",
      createdBy: "recruiter-a",
      name: "Acme Inc",
      slug: "acme-inc",
      save: async () => {
        throw duplicateKeyError();
      },
    };
    Company.findById = async () => company;
    Company.findOne = async () => null;
    Job.updateMany = async () => assert.fail("jobs must not be changed when the slug save conflicts");

    await assert.rejects(
      invoke(companyController.updateCompany, {
        params: { id: "company-id" },
        body: { name: "Acme Global" },
        user: { _id: "recruiter-a" },
      }),
      (error) => error.statusCode === 409
    );
    assert.equal(company.slug, "acme-inc");
  });

  await t.test("rejects unsafe website updates before saving", async () => {
    const company = {
      _id: "company-id",
      createdBy: "recruiter-a",
      name: "Acme Inc",
      slug: "acme-inc",
      save: async () => assert.fail("unsafe URL must be rejected before save"),
    };
    Company.findById = async () => company;

    await assert.rejects(
      invoke(companyController.updateCompany, {
        params: { id: "company-id" },
        body: { website: "data:text/html,unsafe" },
        user: { _id: "recruiter-a" },
      }),
      (error) => error.statusCode === 400
    );
  });

  await t.test("preserves the public company identifier compatibility", () => {
    const company = new Company({
      name: "Example Co",
      slug: "example-co",
      createdBy: "64f000000000000000000001",
    });
    const payload = company.toPublicObject(3);
    assert.equal(payload.id, "example-co");
    assert.equal(String(payload._id), String(company._id));
    assert.equal(payload.slug, "example-co");
  });
});
