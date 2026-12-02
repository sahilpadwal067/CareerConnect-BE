const mongoose = require("mongoose");
const { formatAppliedOn } = require("../utils/formatters");

const APPLICATION_STATUSES = [
  "Applied",
  "In Review",
  "Interview",
  "Rejected",
  "Hired",
];

const applicationSchema = new mongoose.Schema(
  {
    job: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Job",
      required: true,
    },
    applicant: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    coverLetter: { type: String, trim: true, default: "" },
    resumeUrl: { type: String, trim: true, default: "" },
    status: {
      type: String,
      enum: APPLICATION_STATUSES,
      default: "In Review",
    },
  },
  { timestamps: true }
);

applicationSchema.index({ job: 1, applicant: 1 }, { unique: true });
applicationSchema.index({ applicant: 1, createdAt: -1 });
applicationSchema.index({ job: 1, createdAt: -1 });

applicationSchema.methods.toPublicObject = function toPublicObject() {
  const job = this.job && this.job.title ? this.job : null;
  const applicant = this.applicant && this.applicant.name ? this.applicant : null;

  return {
    id: String(this._id),
    jobId: job ? String(job._id) : String(this.job),
    title: job ? job.title : "",
    company: job ? job.company : "",
    appliedOn: formatAppliedOn(this.createdAt),
    status: this.status,
    coverLetter: this.coverLetter,
    resumeUrl: this.resumeUrl,
    applicant: applicant
      ? {
          id: applicant._id,
          name: applicant.name,
          email: applicant.email,
          profile: applicant.profile,
        }
      : this.applicant,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

const Application = mongoose.model("Application", applicationSchema);

module.exports = Application;
module.exports.APPLICATION_STATUSES = APPLICATION_STATUSES;
