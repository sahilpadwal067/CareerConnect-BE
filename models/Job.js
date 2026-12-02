const mongoose = require("mongoose");
const { formatPostedAt } = require("../utils/formatters");

const JOB_TYPES = ["Full-time", "Part-time", "Contract"];
const JOB_CATEGORIES = [
  "it-software",
  "marketing",
  "design",
  "finance",
  "customer-support",
];

const jobSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, "Job title is required"],
      trim: true,
      maxlength: [120, "Job title cannot exceed 120 characters"],
    },
    company: {
      type: String,
      required: [true, "Company name is required"],
      trim: true,
    },
    companyId: {
      type: String,
      trim: true,
      lowercase: true,
      default: "",
    },
    companyRef: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      default: null,
    },
    location: {
      type: String,
      required: [true, "Location is required"],
      trim: true,
    },
    type: {
      type: String,
      enum: JOB_TYPES,
      default: "Full-time",
    },
    category: {
      type: String,
      enum: JOB_CATEGORIES,
      default: "it-software",
    },
    salary: { type: String, trim: true, default: "" },
    experience: { type: String, trim: true, default: "" },
    remote: { type: Boolean, default: false },
    tags: { type: [String], default: [] },
    description: {
      type: String,
      required: [true, "Description is required"],
      trim: true,
    },
    requirements: { type: [String], default: [] },
    postedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
  },
  { timestamps: true }
);

jobSchema.index({ title: "text", company: "text", tags: "text" });
jobSchema.index({ companyId: 1, category: 1, type: 1, remote: 1 });

jobSchema.methods.toPublicObject = function toPublicObject(options = {}) {
  const postedBy = this.postedBy && this.postedBy.name
    ? { id: this.postedBy._id, name: this.postedBy.name }
    : this.postedBy;

  return {
    id: String(this._id),
    title: this.title,
    company: this.company,
    companyId: this.companyId || "",
    location: this.location,
    type: this.type,
    category: this.category,
    salary: this.salary,
    postedAt: formatPostedAt(this.createdAt),
    createdAt: this.createdAt,
    experience: this.experience,
    remote: this.remote,
    tags: this.tags,
    description: this.description,
    requirements: this.requirements,
    postedBy,
    applicationsCount: Number(options.applicationsCount) || 0,
  };
};

const Job = mongoose.model("Job", jobSchema);

module.exports = Job;
module.exports.JOB_TYPES = JOB_TYPES;
module.exports.JOB_CATEGORIES = JOB_CATEGORIES;
