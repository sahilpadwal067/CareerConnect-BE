const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const test = require("node:test");
const express = require("express");
const jwt = require("jsonwebtoken");
const { PDFDocument } = require("pdf-lib");
const CFB = require("cfb");
const JSZip = require("jszip");

const User = require("../models/User");
const Application = require("../models/Application");
const Job = require("../models/Job");
const { protect } = require("../middleware/authMiddleware");
const profileRoutes = require("../routes/profileRoutes");
const { getResume } = require("../controllers/profileController");
const { applyToJob } = require("../controllers/applicationController");
const { errorHandler } = require("../middleware/errorMiddleware");
const { jobSeekerOnly } = require("../middleware/authMiddleware");
const {
  UPLOADS_DIR,
  assertStoredResumeIsValid,
} = require("../config/multer");

const MIME_TYPES = {
  ".pdf": "application/pdf",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

process.env.JWT_SECRET = "resume-test-secret";

async function validPdf() {
  const document = await PDFDocument.create();
  document.addPage();
  return Buffer.from(await document.save());
}

function validDoc() {
  const wordDocument = Buffer.alloc(208);
  wordDocument.writeUInt16LE(0xa5ec, 0);
  wordDocument.writeUInt16LE(0x00c1, 2);
  wordDocument.writeUInt16LE(14, 32);
  const cslwOffset = 34 + 14 * 2;
  wordDocument.writeUInt16LE(0x16, cslwOffset);
  const fcLcbCountOffset = cslwOffset + 2 + 0x16 * 4;
  wordDocument.writeUInt16LE(6, fcLcbCountOffset);

  const compound = CFB.utils.cfb_new();
  CFB.utils.cfb_add(compound, "WordDocument", wordDocument);
  return Buffer.from(CFB.write(compound, { type: "buffer" }));
}

async function validDocx() {
  const zip = new JSZip();
  zip.file(
    "[Content_Types].xml",
    '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
  );
  zip.file(
    "_rels/.rels",
    '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
  );
  zip.file(
    "word/document.xml",
    '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p/></w:body></w:document>'
  );
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

function createUser(id, role, resumeUrl = "") {
  const user = {
    _id: id,
    role,
    name: id,
    email: `${id}@example.test`,
    profile: { resumeUrl },
    failSave: false,
    async save() {
      if (this.failSave) throw new Error("simulated database failure");
      return this;
    },
    toSafeObject() {
      return { id: this._id, role: this.role, profile: { ...this.profile } };
    },
  };
  return user;
}

test("resume validation and protected routes", async (t) => {
  const original = {
    findById: User.findById,
    exists: User.exists,
    applicationExists: Application.exists,
    applicationFind: Application.find,
    jobExists: Job.exists,
    jobFindById: Job.findById,
    applicationFindOne: Application.findOne,
    applicationCreate: Application.create,
  };
  const beforeFiles = new Set(fs.readdirSync(UPLOADS_DIR));
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "careerconnect-resume-"));
  const fixtures = {
    ".pdf": await validPdf(),
    ".doc": validDoc(),
    ".docx": await validDocx(),
  };
  const files = new Map();
  const users = {
    seeker: createUser("seeker", "jobSeeker"),
    recruiter: createUser("recruiter", "recruiter"),
    other: createUser("other", "jobSeeker"),
  };
  let applicationRefs = new Set();
  const applicationOwners = new Map();
  let recruiterJobs = new Set();
  let createdApplication;
  let server;

  t.after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    User.findById = original.findById;
    User.exists = original.exists;
    Application.exists = original.applicationExists;
    Application.find = original.applicationFind;
    Job.exists = original.jobExists;
    Job.findById = original.jobFindById;
    Application.findOne = original.applicationFindOne;
    Application.create = original.applicationCreate;
    for (const name of fs.readdirSync(UPLOADS_DIR)) {
      if (!beforeFiles.has(name)) await fs.promises.unlink(path.join(UPLOADS_DIR, name)).catch(() => {});
    }
    await fs.promises.rm(tempDir, { recursive: true, force: true });
  });

  User.findById = async (id) => users[String(id)] || null;
  User.exists = async (query) =>
    Object.values(users).some((user) => user.profile.resumeUrl === query["profile.resumeUrl"])
      ? { _id: "referenced" }
      : null;
  Application.exists = async (query) =>
    applicationRefs.has(query.resumeUrl) &&
    (query.applicant === undefined || applicationOwners.get(query.resumeUrl) === String(query.applicant))
      ? { _id: "application" }
      : null;
  Application.find = () => ({
    select: async () =>
      [...applicationRefs].includes(files.get("targetUrl")) ? [{ job: "owned-job" }] : [],
  });
  Job.exists = async () => (recruiterJobs.has("recruiter") ? { _id: "owned-job" } : null);
  Job.findById = async () => ({ _id: "job-1" });
  Application.findOne = async () => null;
  Application.create = async (data) => {
    createdApplication = data;
    return {
      async populate() {},
      toPublicObject: () => ({ id: "application-1", resumeUrl: data.resumeUrl }),
    };
  };

  for (const [ext, bytes] of Object.entries(fixtures)) {
    const filePath = path.join(tempDir, `valid${ext}`);
    await fs.promises.writeFile(filePath, bytes);
    await assert.doesNotReject(assertStoredResumeIsValid(filePath, `valid${ext}`), `valid ${ext} fixture should pass`);
    const malformedPath = path.join(tempDir, `malformed${ext}`);
    await fs.promises.writeFile(malformedPath, Buffer.from("not a valid document"));
    await assert.rejects(assertStoredResumeIsValid(malformedPath, `malformed${ext}`));
  }

  const fakePdfPath = path.join(tempDir, "fake.pdf");
  await fs.promises.writeFile(fakePdfPath, Buffer.from("%PDF-1.7\nnot a document\n%%EOF"));
  await assert.rejects(assertStoredResumeIsValid(fakePdfPath, "fake.pdf"));
  const fakeDocxPath = path.join(tempDir, "fake.docx");
  await fs.promises.writeFile(fakeDocxPath, Buffer.from("PK\x03\x04word/[Content_Types].xml"));
  await assert.rejects(assertStoredResumeIsValid(fakeDocxPath, "fake.docx"));

  const app = express();
  app.use(express.json());
  app.get("/uploads/:filename", protect, getResume);
  app.use("/api/profile", profileRoutes);
  app.post("/test/applications", protect, jobSeekerOnly, applyToJob);
  app.use((error, req, res, next) => errorHandler(error, req, res, next));
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const tokenFor = (id) => jwt.sign({ id }, process.env.JWT_SECRET);
  const request = (url, id, options = {}) =>
    fetch(`${baseUrl}${url}`, {
      ...options,
      headers: { ...(options.headers || {}), ...(id ? { Authorization: `Bearer ${tokenFor(id)}` } : {}) },
    });

  await t.test("resume-free profile save remains optional", async () => {
    const response = await request("/api/profile", "seeker", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "seeker" }),
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).user.profile.resumeUrl, "");
  });

  await t.test("an applicant can apply without a resume", async () => {
    const response = await request("/test/applications", "seeker", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jobId: "job-1" }),
    });
    assert.equal(response.status, 201);
    assert.equal(createdApplication.resumeUrl, "");
    assert.equal((await response.json()).application.resumeUrl, "");
  });

  await t.test("uploads valid documents and rejects extension/content mismatch", async () => {
    for (const [ext, bytes] of Object.entries(fixtures)) {
      const form = new FormData();
      form.append("resume", new Blob([bytes], { type: MIME_TYPES[ext] }), `resume${ext}`);
      const response = await request("/api/profile/resume", "seeker", { method: "POST", body: form });
      assert.equal(response.status, 200, `${ext} upload should succeed`);
      const data = await response.json();
      assert.match(data.resumeUrl, /^\/uploads\//);
      files.set(`uploaded${ext}`, data.resumeUrl);
      files.set("targetUrl", data.resumeUrl);
    }

    const form = new FormData();
    form.append("resume", new Blob([fixtures[".pdf"]], { type: MIME_TYPES[".pdf"] }), "actually-pdf.docx");
    const response = await request("/api/profile/resume", "seeker", { method: "POST", body: form });
    assert.equal(response.status, 400);
  });

  await t.test("failed profile save removes the unreferenced new file", async () => {
    const user = users.seeker;
    const previous = user.profile.resumeUrl;
    const before = new Set(fs.readdirSync(UPLOADS_DIR));
    user.failSave = true;
    const form = new FormData();
    form.append("resume", new Blob([fixtures[".pdf"]], { type: MIME_TYPES[".pdf"] }), "save-fails.pdf");
    const response = await request("/api/profile/resume", "seeker", { method: "POST", body: form });
    user.failSave = false;
    assert.equal(response.status, 500);
    assert.equal(user.profile.resumeUrl, previous);
    assert.deepEqual(fs.readdirSync(UPLOADS_DIR), [...before]);
  });

  await t.test("retrieval requires authentication and enforces owner/recruiter access", async () => {
    const storedUrl = files.get("targetUrl");
    const filename = storedUrl.slice("/uploads/".length);

    assert.equal((await request(storedUrl)).status, 401);
    assert.equal((await request(storedUrl, "seeker")).status, 200);
    assert.equal((await request(storedUrl, "other")).status, 403);

    users.seeker.profile.resumeUrl = "";
    applicationRefs.add(storedUrl);
    applicationOwners.set(storedUrl, "seeker");
    recruiterJobs = new Set(["recruiter"]);
    assert.equal((await request(`/uploads/${filename}`, "recruiter")).status, 200);
    recruiterJobs.clear();
    assert.equal((await request(`/uploads/${filename}`, "recruiter")).status, 403);
    users.seeker.profile.resumeUrl = storedUrl;
    applicationRefs.delete(storedUrl);
    applicationOwners.delete(storedUrl);
  });

  await t.test("replacement preserves files referenced by applications", async () => {
    const oldBytes = fixtures[".pdf"];
    const oldName = "resume-test-old.pdf";
    const oldUrl = `/uploads/${oldName}`;
    await fs.promises.writeFile(path.join(UPLOADS_DIR, oldName), oldBytes);
    users.seeker.profile.resumeUrl = oldUrl;
    applicationRefs.add(oldUrl);
    applicationOwners.set(oldUrl, "seeker");
    const form = new FormData();
    form.append("resume", new Blob([fixtures[".pdf"]], { type: MIME_TYPES[".pdf"] }), "replacement.pdf");
    const response = await request("/api/profile/resume", "seeker", { method: "POST", body: form });
    assert.equal(response.status, 200);
    assert.equal(fs.existsSync(path.join(UPLOADS_DIR, oldName)), true);
    applicationRefs.delete(oldUrl);
    applicationOwners.delete(oldUrl);

    const unreferencedName = "resume-test-unreferenced.pdf";
    const unreferencedUrl = `/uploads/${unreferencedName}`;
    await fs.promises.writeFile(path.join(UPLOADS_DIR, unreferencedName), oldBytes);
    users.seeker.profile.resumeUrl = unreferencedUrl;
    const nextForm = new FormData();
    nextForm.append("resume", new Blob([fixtures[".pdf"]], { type: MIME_TYPES[".pdf"] }), "next-replacement.pdf");
    const nextResponse = await request("/api/profile/resume", "seeker", { method: "POST", body: nextForm });
    assert.equal(nextResponse.status, 200);
    assert.equal(fs.existsSync(path.join(UPLOADS_DIR, unreferencedName)), false);
  });
});
