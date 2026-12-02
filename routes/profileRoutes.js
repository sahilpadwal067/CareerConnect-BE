const express = require("express");
const { getProfile, updateProfile, uploadResume } = require("../controllers/profileController");
const { protect, jobSeekerOnly } = require("../middleware/authMiddleware");
const upload = require("../config/multer");

const router = express.Router();

router.get("/", protect, getProfile);
router.put("/", protect, updateProfile);
router.post("/resume", protect, jobSeekerOnly, upload.single("resume"), uploadResume);

module.exports = router;
