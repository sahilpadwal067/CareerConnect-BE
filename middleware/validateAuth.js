const { ROLES } = require("../models/User");

const EMAIL_REGEX = /^\S+@\S+\.\S+$/;

function normalizeRole(role) {
  if (role === "seeker" || role === "job-seeker" || role === "job_seeker") {
    return "jobSeeker";
  }
  return role;
}

function validateRegister(req, res, next) {
  req.body.role = normalizeRole(req.body.role);
  const { name, email, password, role } = req.body;
  const errors = [];

  if (!name || typeof name !== "string" || name.trim().length < 2) {
    errors.push("Name is required and must be at least 2 characters");
  }

  if (!email || typeof email !== "string" || !EMAIL_REGEX.test(email.trim())) {
    errors.push("A valid email is required");
  }

  if (!password || typeof password !== "string" || password.length < 6) {
    errors.push("Password is required and must be at least 6 characters");
  }

  if (!role || !ROLES.includes(role)) {
    errors.push("Role must be jobSeeker or recruiter");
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

function validateLogin(req, res, next) {
  const { email, password } = req.body;
  const errors = [];

  if (!email || typeof email !== "string" || !EMAIL_REGEX.test(email.trim())) {
    errors.push("A valid email is required");
  }

  if (!password || typeof password !== "string" || password.length === 0) {
    errors.push("Password is required");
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

module.exports = { validateRegister, validateLogin };
