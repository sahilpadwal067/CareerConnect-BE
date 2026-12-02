const Application = require("../models/Application");
const Job = require("../models/Job");
const asyncHandler = require("../utils/asyncHandler");
const httpError = require("../utils/httpError");

const JOB_POPULATE = "title company companyId location type";
const APPLICANT_POPULATE = "name email profile";

const applyToJob = asyncHandler(async (req, res) => {
  const job = await Job.findById(req.body.jobId);

  if (!job) {
    throw httpError("Job not found", 404);
  }

  const existing = await Application.findOne({
    job: job._id,
    applicant: req.user._id,
  });

  if (existing) {
    throw httpError("You have already applied to this job", 409);
  }

  const application = await Application.create({
    job: job._id,
    applicant: req.user._id,
    coverLetter: (req.body.coverLetter || "").trim(),
    resumeUrl: req.user.profile?.resumeUrl || "",
  });

  await application.populate([
    { path: "job", select: JOB_POPULATE },
    { path: "applicant", select: APPLICANT_POPULATE },
  ]);

  res.status(201).json({
    success: true,
    message: "Application submitted",
    application: application.toPublicObject(),
  });
});

const getMyApplications = asyncHandler(async (req, res) => {
  const applications = await Application.find({ applicant: req.user._id })
    .sort({ createdAt: -1 })
    .populate("job", JOB_POPULATE)
    .populate("applicant", APPLICANT_POPULATE);

  res.status(200).json({
    success: true,
    count: applications.length,
    applications: applications.map((item) => item.toPublicObject()),
  });
});

const getJobApplications = asyncHandler(async (req, res) => {
  const job = await Job.findById(req.params.jobId);

  if (!job) {
    throw httpError("Job not found", 404);
  }

  if (String(job.postedBy) !== String(req.user._id)) {
    throw httpError("You can only view applications for jobs you posted", 403);
  }

  const applications = await Application.find({ job: job._id })
    .sort({ createdAt: -1 })
    .populate("job", JOB_POPULATE)
    .populate("applicant", APPLICANT_POPULATE);

  res.status(200).json({
    success: true,
    count: applications.length,
    applications: applications.map((item) => item.toPublicObject()),
  });
});

const getRecruiterApplications = asyncHandler(async (req, res) => {
  const jobs = await Job.find({ postedBy: req.user._id }).select("_id");
  const jobIds = jobs.map((job) => job._id);

  const applications = await Application.find({ job: { $in: jobIds } })
    .sort({ createdAt: -1 })
    .populate("job", JOB_POPULATE)
    .populate("applicant", APPLICANT_POPULATE);

  res.status(200).json({
    success: true,
    count: applications.length,
    applications: applications.map((item) => item.toPublicObject()),
  });
});

const updateApplicationStatus = asyncHandler(async (req, res) => {
  const application = await Application.findById(req.params.id).populate("job");

  if (!application) {
    throw httpError("Application not found", 404);
  }

  if (!application.job) {
    throw httpError("Job not found", 404);
  }

  if (String(application.job.postedBy) !== String(req.user._id)) {
    throw httpError("You can only update applications for jobs you posted", 403);
  }

  application.status = req.body.status;
  await application.save();
  await application.populate([
    { path: "job", select: JOB_POPULATE },
    { path: "applicant", select: APPLICANT_POPULATE },
  ]);

  res.status(200).json({
    success: true,
    message: "Application status updated",
    application: application.toPublicObject(),
  });
});

module.exports = {
  applyToJob,
  getMyApplications,
  getJobApplications,
  getRecruiterApplications,
  updateApplicationStatus,
};
