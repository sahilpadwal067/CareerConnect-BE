function notFound(req, res, next) {
  const error = new Error(`Not found — ${req.originalUrl}`);
  error.statusCode = 404;
  next(error);
}

function isClientErrorStatus(statusCode) {
  return Number.isInteger(statusCode) && statusCode >= 400 && statusCode < 600;
}

function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    return next(err);
  }

  let statusCode;
  let message;

  if (err.name === "MulterError") {
    statusCode = 400;
    message =
      err.code === "LIMIT_FILE_SIZE"
        ? "File is too large. Maximum size is 5MB"
        : "File upload failed";
  } else if (err.name === "CastError") {
    statusCode = 400;
    message = "Invalid ID";
  } else if (err.name === "ValidationError") {
    statusCode = 400;
    const details = Object.values(err.errors || {})
      .map((item) => item.message)
      .filter(Boolean);
    message = details.length > 0 ? details.join(", ") : "Validation failed";
  } else if (Number(err.code) === 11000) {
    statusCode = 409;
    const field = Object.keys(err.keyValue || {})[0] || "field";
    message = `${field} is already in use`;
  } else if (err.name === "JsonWebTokenError") {
    statusCode = 401;
    message = "Invalid token";
  } else if (err.name === "TokenExpiredError") {
    statusCode = 401;
    message = "Token expired";
  } else if (isClientErrorStatus(err.statusCode)) {
    statusCode = err.statusCode;
    message = err.message || "Server error";
  } else if (isClientErrorStatus(res.statusCode)) {
    statusCode = res.statusCode;
    message = err.message || "Server error";
  } else {
    statusCode = 500;
    message = err.message || "Server error";
  }

  if (statusCode >= 500 && process.env.NODE_ENV === "production") {
    message = "Server error";
  }

  res.status(statusCode).json({
    success: false,
    message,
  });
}

module.exports = { notFound, errorHandler };
