const mongoose = require("mongoose");
const { slugify } = require("../utils/formatters");

const companySchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Company name is required"],
      trim: true,
      maxlength: [120, "Company name cannot exceed 120 characters"],
    },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    industry: { type: String, trim: true, default: "" },
    location: { type: String, trim: true, default: "" },
    employees: { type: String, trim: true, default: "" },
    about: { type: String, trim: true, default: "" },
    website: { type: String, trim: true, default: "" },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
  },
  { timestamps: true }
);

companySchema.pre("validate", function setSlug(next) {
  if (!this.slug && this.name) {
    this.slug = slugify(this.name);
  }
  next();
});

companySchema.methods.toPublicObject = function toPublicObject(openRoles = 0) {
  return {
    id: this.slug,
    _id: this._id,
    name: this.name,
    slug: this.slug,
    industry: this.industry,
    location: this.location,
    employees: this.employees,
    openRoles,
    about: this.about,
    website: this.website,
  };
};

const Company = mongoose.model("Company", companySchema);

module.exports = Company;
