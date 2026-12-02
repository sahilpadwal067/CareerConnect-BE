const fs = require("fs");
const path = require("path");
const Application = require("../models/Application");
const Job = require("../models/Job");
const User = require("../models/User");
const asyncHandler = require("../utils/asyncHandler");
const httpError = require("../utils/httpError");
const { parseSkills } = require("../utils/formatters");
const {
  assertStoredResumeIsValid,
  contentTypeForFilename,
  resolveResumePath,
} = require("../config/multer");

function storedResumePath(resumeUrl) {
  if (typeof resumeUrl !== "string" || !resumeUrl.startsWith("/uploads/")) {
    return null;
  }
  return resolveResumePath(resumeUrl.slice("/uploads/".length));
}

async function deleteResumeIfUnreferenced(resumeUrl) {
  const filePath = storedResumePath(resumeUrl);
  if (!filePath) return;

  try {
    const [profileReference, applicationReference] = await Promise.all([
      User.exists({ "profile.resumeUrl": resumeUrl }),
      Application.exists({ resumeUrl }),
    ]);
    if (!profileReference && !applicationReference) {
      await fs.promises.unlink(filePath).catch(() => {});
    }
  } catch (_error) {
    // Keep the file if reference checks fail; a later cleanup can safely retry.
  }
}

async function userCanAccessResume(user, storedUrl) {
  if (user.profile?.resumeUrl === storedUrl) {
    return true;
  }

  const ownsApplicationFile = await Application.exists({
    applicant: user._id,
    resumeUrl: storedUrl,
  });
  if (ownsApplicationFile) {
    return true;
  }

  if (user.role !== "recruiter") {
    return false;
  }

  const applications = await Application.find({ resumeUrl: storedUrl }).select("job");
  if (applications.length === 0) {
    return false;
  }

  return Boolean(
    await Job.exists({
      _id: { $in: applications.map((item) => item.job) },
      postedBy: user._id,
    })
  );
}

const getProfile = asyncHandler(async (req, res) => {
  res.status(200).json({
    success: true,
    user: req.user.toSafeObject(),
  });
});

const updateProfile = asyncHandler(async (req, res) => {
  const user = req.user;

  if (req.body.name !== undefined) {
    const name = String(req.body.name).trim();
    if (name.length < 2) {
      const error = new Error("Name must be at least 2 characters");
      error.statusCode = 400;
      throw error;
    }
    user.name = name;
  }

  const profileFields = ["headline", "location", "about", "phone", "company", "website"];
  profileFields.forEach((field) => {
    const sourceKey = field === "headline" && req.body.title !== undefined ? "title" : field;
    if (req.body[sourceKey] !== undefined) {
      user.profile[field] = String(req.body[sourceKey]).trim();
    }
  });

  if (req.body.skills !== undefined) {
    user.profile.skills = parseSkills(req.body.skills);
  }

  await user.save();

  res.status(200).json({
    success: true,
    message: "Profile saved",
    user: user.toSafeObject(),
  });
});

const uploadResume = asyncHandler(async (req, res) => {
  if (!req.file) {
    const error = new Error("Resume file is required");
    error.statusCode = 400;
    throw error;
  }

  try {
    await assertStoredResumeIsValid(req.file.path, req.file.filename);
  } catch (error) {
    await fs.promises.unlink(req.file.path).catch(() => {});
    throw error;
  }

  const resumeUrl = `/uploads/${req.file.filename}`;
  const previousResumeUrl = req.user.profile.resumeUrl || "";
  req.user.profile.resumeUrl = resumeUrl;
  try {
    await req.user.save();
  } catch (error) {
    req.user.profile.resumeUrl = previousResumeUrl;
    await deleteResumeIfUnreferenced(resumeUrl);
    throw error;
  }

  if (previousResumeUrl && previousResumeUrl !== resumeUrl) {
    await deleteResumeIfUnreferenced(previousResumeUrl);
  }

  res.status(200).json({
    success: true,
    message: "Resume uploaded",
    resumeUrl,
    fileName: req.file.originalname,
    user: req.user.toSafeObject(),
  });
});

const getResume = asyncHandler(async (req, res) => {
  const filename = req.params.filename;
  const filePath = resolveResumePath(filename);

  if (!filePath) {
    throw httpError("File not found", 404);
  }

  const storedUrl = `/uploads/${path.basename(filename)}`;
  const allowed = await userCanAccessResume(req.user, storedUrl);
  if (!allowed) {
    throw httpError("You are not allowed to access this file", 403);
  }

  try {
    await fs.promises.access(filePath, fs.constants.R_OK);
  } catch (_error) {
    throw httpError("File not found", 404);
  }

  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Content-Type", contentTypeForFilename(filename));
  res.sendFile(filePath);
});

module.exports = {
  getProfile,
  updateProfile,
  uploadResume,
  getResume,
};
