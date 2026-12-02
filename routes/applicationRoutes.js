const express = require("express");
const {
  applyToJob,
  getMyApplications,
  getJobApplications,
  getRecruiterApplications,
  updateApplicationStatus,
} = require("../controllers/applicationController");
const { protect, jobSeekerOnly, recruiterOnly } = require("../middleware/authMiddleware");
const { validateApply, validateApplicationStatus } = require("../middleware/validateApplication");

const router = express.Router();

router.post("/", protect, jobSeekerOnly, validateApply, applyToJob);
router.get("/me", protect, jobSeekerOnly, getMyApplications);
router.get("/recruiter", protect, recruiterOnly, getRecruiterApplications);
router.get("/job/:jobId", protect, recruiterOnly, getJobApplications);
router.patch("/:id/status", protect, recruiterOnly, validateApplicationStatus, updateApplicationStatus);

module.exports = router;
