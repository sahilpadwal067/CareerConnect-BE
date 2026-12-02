const express = require("express");
const { registerUser, loginUser, getMe } = require("../controllers/authController");
const { validateRegister, validateLogin } = require("../middleware/validateAuth");
const { protect } = require("../middleware/authMiddleware");
const { loginRateLimiter, registerRateLimiter } = require("../middleware/authRateLimiters");

const router = express.Router();

router.post("/register", registerRateLimiter, validateRegister, registerUser);
router.post("/login", loginRateLimiter, validateLogin, loginUser);
router.get("/me", protect, getMe);

module.exports = router;
