const { APPLICATION_STATUSES } = require("../models/Application");

function validateApply(req, res, next) {
  const jobId = req.body.jobId || req.params.id;
  const errors = [];

  if (!jobId || typeof jobId !== "string") {
    errors.push("jobId is required");
  } else {
    req.body.jobId = jobId;
  }

  const rawCoverLetter = req.body.coverLetter;
  if (rawCoverLetter !== undefined && typeof rawCoverLetter !== "string") {
    errors.push("coverLetter must be a string");
  } else {
    const coverLetter = typeof rawCoverLetter === "string" ? rawCoverLetter : "";
    if (coverLetter.length > 5000) {
      errors.push("Cover letter must be 5000 characters or fewer");
    }
    req.body.coverLetter = coverLetter;
  }

  if (errors.length > 0) {
    return res.status(400).json({
      success: false,
      message: "Validation failed",
      errors,
    });
  }

  next();
}

function validateApplicationStatus(req, res, next) {
  const { status } = req.body;

  if (!status || !APPLICATION_STATUSES.includes(status)) {
    return res.status(400).json({
      success: false,
      message: "Validation failed",
      errors: [`Status must be one of: ${APPLICATION_STATUSES.join(", ")}`],
    });
  }

  next();
}

module.exports = { validateApply, validateApplicationStatus };
