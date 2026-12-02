const express = require("express");
const { getDashboard, getPublicStats } = require("../controllers/dashboardController");
const { protect } = require("../middleware/authMiddleware");

const router = express.Router();

router.get("/stats", getPublicStats);
router.get("/dashboard", protect, getDashboard);

module.exports = router;
