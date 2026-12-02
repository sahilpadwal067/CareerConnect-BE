const express = require("express");
const {
  getJobs,
  getJobById,
  getMyJobs,
  createJob,
  updateJob,
  deleteJob,
} = require("../controllers/jobController");
const { protect, optionalAuth, recruiterOnly, jobSeekerOnly } = require("../middleware/authMiddleware");
const { validateCreateJob } = require("../middleware/validateJob");
const { applyToJob } = require("../controllers/applicationController");
const { validateApply } = require("../middleware/validateApplication");

const router = express.Router();

router.get("/", getJobs);
router.get("/mine", protect, recruiterOnly, getMyJobs);
router.get("/:id", optionalAuth, getJobById);
router.post("/:id/apply", protect, jobSeekerOnly, validateApply, applyToJob);
router.post("/", protect, recruiterOnly, validateCreateJob, createJob);
router.put("/:id", protect, recruiterOnly, validateCreateJob, updateJob);
router.delete("/:id", protect, recruiterOnly, deleteJob);

module.exports = router;
