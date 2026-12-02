const Job = require("../models/Job");
const Application = require("../models/Application");
const Company = require("../models/Company");
const asyncHandler = require("../utils/asyncHandler");
const { profileCompleteness } = require("../utils/formatters");

const getDashboard = asyncHandler(async (req, res) => {
  const latestJobs = await Job.find()
    .sort({ createdAt: -1 })
    .limit(3)
    .populate("postedBy", "name");

  if (req.user.role === "recruiter") {
    const myJobs = await Job.find({ postedBy: req.user._id }).select("_id");
    const jobIds = myJobs.map((job) => job._id);
    const [applicationsCount, recentApplications] = await Promise.all([
      Application.countDocuments({ job: { $in: jobIds } }),
      Application.find({ job: { $in: jobIds } })
        .sort({ createdAt: -1 })
        .limit(5)
        .populate("job", "title company")
        .populate("applicant", "name email profile"),
    ]);

    return res.status(200).json({
      success: true,
      dashboard: {
        role: "recruiter",
        jobsListed: myJobs.length,
        applicationsCount,
        profileCompleteness: profileCompleteness(req.user),
        latestJobs: latestJobs.map((job) => job.toPublicObject()),
        recentApplications: recentApplications.map((item) => item.toPublicObject()),
      },
    });
  }

  const [applicationsCount, recentApplications] = await Promise.all([
    Application.countDocuments({ applicant: req.user._id }),
    Application.find({ applicant: req.user._id })
      .sort({ createdAt: -1 })
      .limit(5)
      .populate("job", "title company")
      .populate("applicant", "name email profile"),
  ]);

  res.status(200).json({
    success: true,
    dashboard: {
      role: "jobSeeker",
      jobsListed: await Job.countDocuments(),
      applicationsCount,
      profileCompleteness: profileCompleteness(req.user),
      latestJobs: latestJobs.map((job) => job.toPublicObject()),
      recentApplications: recentApplications.map((item) => item.toPublicObject()),
    },
  });
});

const getPublicStats = asyncHandler(async (_req, res) => {
  const [jobs, companies, applications] = await Promise.all([
    Job.countDocuments(),
    Company.countDocuments(),
    Application.countDocuments(),
  ]);

  res.status(200).json({
    success: true,
    stats: { jobs, companies, applications },
  });
});

module.exports = { getDashboard, getPublicStats };
