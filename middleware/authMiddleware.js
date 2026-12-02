const jwt = require("jsonwebtoken");
const User = require("../models/User");
const asyncHandler = require("../utils/asyncHandler");

const protect = asyncHandler(async (req, res, next) => {
  const authHeader = req.headers.authorization || "";
  const isBearer = authHeader.startsWith("Bearer ");

  if (!isBearer) {
    const error = new Error("Not authorized, token missing");
    error.statusCode = 401;
    throw error;
  }

  const token = authHeader.split(" ")[1];

  if (!token) {
    const error = new Error("Not authorized, token missing");
    error.statusCode = 401;
    throw error;
  }

  const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
  const user = await User.findById(decoded.id);

  if (!user) {
    const error = new Error("Not authorized, user not found");
    error.statusCode = 401;
    throw error;
  }

  req.user = user;
  next();
});

function authorizeRoles(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      const error = new Error("Forbidden: insufficient role");
      error.statusCode = 403;
      return next(error);
    }
    next();
  };
}

const optionalAuth = asyncHandler(async (req, _res, next) => {
  const authHeader = req.headers.authorization || "";

  if (!authHeader.startsWith("Bearer ") || !authHeader.split(" ")[1]) {
    return next();
  }

  try {
    const token = authHeader.split(" ")[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
    const user = await User.findById(decoded.id);
    if (user) {
      req.user = user;
    }
  } catch (_error) {
    // Public routes still succeed when the token is missing or invalid.
  }

  next();
});

const jobSeekerOnly = authorizeRoles("jobSeeker");
const recruiterOnly = authorizeRoles("recruiter");

module.exports = {
  protect,
  optionalAuth,
  authorizeRoles,
  jobSeekerOnly,
  recruiterOnly,
};
