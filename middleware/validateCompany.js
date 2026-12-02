function isValidCompanyWebsite(value) {
  if (value === undefined || value === null || (typeof value === "string" && value.trim() === "")) {
    return true;
  }
  if (typeof value !== "string") {
    return false;
  }

  try {
    const website = new URL(value.trim());
    return (website.protocol === "http:" || website.protocol === "https:") && Boolean(website.hostname);
  } catch (_error) {
    return false;
  }
}

function validateCompany(req, res, next) {
  const { name } = req.body;

  if (!name || typeof name !== "string" || name.trim().length < 2) {
    return res.status(400).json({
      success: false,
      message: "Validation failed",
      errors: ["Company name is required"],
    });
  }

  if (!isValidCompanyWebsite(req.body.website)) {
    return res.status(400).json({
      success: false,
      message: "Validation failed",
      errors: ["Website must be a valid HTTP or HTTPS URL"],
    });
  }

  next();
}

module.exports = { validateCompany, isValidCompanyWebsite };
