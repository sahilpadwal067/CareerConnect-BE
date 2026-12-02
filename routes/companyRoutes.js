const express = require("express");
const {
  getCompanies,
  getCompany,
  createCompany,
  updateCompany,
} = require("../controllers/companyController");
const { protect, recruiterOnly } = require("../middleware/authMiddleware");
const { validateCompany } = require("../middleware/validateCompany");

const router = express.Router();

router.get("/", getCompanies);
router.get("/:idOrSlug", getCompany);
router.post("/", protect, recruiterOnly, validateCompany, createCompany);
router.put("/:id", protect, recruiterOnly, updateCompany);

module.exports = router;
