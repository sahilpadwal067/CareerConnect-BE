const { JOB_TYPES, JOB_CATEGORIES } = require("../models/Job");

function validateCreateJob(req, res, next) {
  const { title, company, location, description, type, category } = req.body;
  const errors = [];

  if (!title || typeof title !== "string" || title.trim().length < 2) {
    errors.push("Title is required");
  }
  if (!company || typeof company !== "string" || company.trim().length < 2) {
    errors.push("Company is required");
  }
  if (!location || typeof location !== "string" || location.trim().length < 2) {
    errors.push("Location is required");
  }
  if (!description || typeof description !== "string" || description.trim().length < 10) {
    errors.push("Description must be at least 10 characters");
  }
  if (type && !JOB_TYPES.includes(type)) {
    errors.push(`Type must be one of: ${JOB_TYPES.join(", ")}`);
  }
  if (category && !JOB_CATEGORIES.includes(category)) {
    errors.push(`Category must be one of: ${JOB_CATEGORIES.join(", ")}`);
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

module.exports = { validateCreateJob };
