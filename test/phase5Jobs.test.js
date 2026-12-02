const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const Job = require("../models/Job");
const { buildJobFilter, experienceRangeMatches, getJobs } = require("../controllers/jobController");

const EXPERIENCE_RECORDS = [
  "0–2 years",
  "1–3 years",
  "2–4 years",
  "2–5 years",
  "3–5 years",
  "3–6 years",
  "5+ years",
  "Internship",
];

const EXPECTED_MATCHES = {
  "0-1": ["0–2 years", "1–3 years"],
  "1-3": ["0–2 years", "1–3 years", "2–4 years", "2–5 years", "3–5 years", "3–6 years"],
  "3-5": ["1–3 years", "2–4 years", "2–5 years", "3–5 years", "3–6 years", "5+ years"],
  "5+": ["2–5 years", "3–5 years", "3–6 years", "5+ years"],
  Internship: ["Internship"],
};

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

test("Phase 5 experience filtering and dashboard copy", async (t) => {
  const originalFind = Job.find;
  const originalCountDocuments = Job.countDocuments;

  t.after(() => {
    Job.find = originalFind;
    Job.countDocuments = originalCountDocuments;
  });

  await t.test("matches every supported experience selection against stored ranges", () => {
    for (const [selected, expected] of Object.entries(EXPECTED_MATCHES)) {
      const matches = EXPERIENCE_RECORDS.filter((record) =>
        experienceRangeMatches(record, selected)
      );
      assert.deepEqual(matches, expected, selected);
      assert.ok(buildJobFilter({ experience: selected }).$expr || selected === "Internship");
    }
  });

  await t.test("keeps search and other filters alongside experience criteria", () => {
    const filter = buildJobFilter({
      q: "backend+engineer",
      location: "New York",
      type: "Full-time",
      category: "it-software",
      experience: "3-5",
      remote: "true",
      company: "Acme",
    });

    assert.equal(filter.$or[0].title.test("Backend+Engineer"), true);
    assert.equal(filter.location.test("New York"), true);
    assert.equal(filter.type, "Full-time");
    assert.equal(filter.category, "it-software");
    assert.equal(filter.remote, true);
    assert.equal(filter.companyId, "acme");
    assert.ok(filter.$expr);
  });

  await t.test("preserves backend sorting and pagination for experience-filtered searches", async () => {
    let capturedFilter;
    let capturedSort;
    let capturedSkip;
    let capturedLimit;
    Job.find = (filter) => {
      capturedFilter = filter;
      const query = {
        sort(value) {
          capturedSort = value;
          return this;
        },
        skip(value) {
          capturedSkip = value;
          return this;
        },
        limit(value) {
          capturedLimit = value;
          return this;
        },
        populate: async () => [{ toPublicObject: () => ({ id: "job-7" }) }],
      };
      return query;
    };
    Job.countDocuments = async (filter) => {
      assert.equal(filter, capturedFilter);
      return 13;
    };

    const response = await invoke(getJobs, {
      query: { q: "engineer", experience: "1-3", page: "2", limit: "6" },
    });

    assert.equal(response.status, 200);
    assert.deepEqual(capturedSort, { createdAt: -1, _id: -1 });
    assert.equal(capturedSkip, 6);
    assert.equal(capturedLimit, 6);
    assert.ok(capturedFilter.$expr);
    assert.equal(response.body.total, 13);
    assert.equal(response.body.pages, 3);
    assert.equal(response.body.page, 2);
    assert.deepEqual(response.body.jobs, [{ id: "job-7" }]);
  });

  await t.test("recruiter dashboard copy no longer asks recruiters to add a resume", () => {
    const dashboardPath = path.resolve(__dirname, "../../Frontend/Project1/src/pages/Dashboard/Dashboard.jsx");
    const source = fs.readFileSync(dashboardPath, "utf8");
    assert.match(source, /isRecruiter\s*\?\s*"Review your job listings and applicants"/);
    assert.match(source, /:\s*"Add a resume next"/);
  });
});
