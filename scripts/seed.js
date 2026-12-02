require("dotenv").config();

const mongoose = require("mongoose");
const User = require("../models/User");
const Company = require("../models/Company");
const Job = require("../models/Job");
const Application = require("../models/Application");
const { slugify } = require("../utils/formatters");

const companies = [
  {
    name: "Nimbus Labs",
    industry: "SaaS",
    location: "Mumbai",
    employees: "120–200",
    about: "Cloud productivity tools for growing product teams.",
  },
  {
    name: "PixelForge",
    industry: "Design",
    location: "Bengaluru",
    employees: "40–80",
    about: "A product studio helping startups ship better interfaces.",
  },
  {
    name: "GrowthHive",
    industry: "Marketing",
    location: "Pune",
    employees: "25–50",
    about: "Performance marketing for D2C and B2B brands.",
  },
  {
    name: "Northstar Capital",
    industry: "Finance",
    location: "Hyderabad",
    employees: "200–400",
    about: "Investment research and corporate finance advisory.",
  },
  {
    name: "Helio Support",
    industry: "Customer Experience",
    location: "Remote",
    employees: "80–150",
    about: "Outsourced success teams for SaaS companies.",
  },
];

const jobs = [
  {
    title: "Frontend Developer",
    company: "Nimbus Labs",
    location: "Mumbai",
    type: "Full-time",
    category: "it-software",
    salary: "₹12–18 LPA",
    experience: "2–4 years",
    remote: true,
    tags: ["React", "TypeScript", "CSS"],
    description:
      "Build polished product interfaces for a growing SaaS platform. You will own feature UI, collaborate with design, and keep performance high.",
    requirements: [
      "2+ years of React experience",
      "Strong CSS and responsive layout skills",
      "Comfortable with Git and code reviews",
    ],
  },
  {
    title: "Product Designer",
    company: "PixelForge",
    location: "Bengaluru",
    type: "Full-time",
    category: "design",
    salary: "₹10–16 LPA",
    experience: "3–5 years",
    remote: false,
    tags: ["Figma", "UX", "Prototyping"],
    description:
      "Shape end-to-end product experiences from research to high-fidelity design. You will run workshops and ship design systems.",
    requirements: [
      "Portfolio of shipped product work",
      "Figma fluency",
      "Ability to partner with engineers",
    ],
  },
  {
    title: "Digital Marketing Specialist",
    company: "GrowthHive",
    location: "Pune",
    type: "Contract",
    category: "marketing",
    salary: "₹8–12 LPA",
    experience: "1–3 years",
    remote: true,
    tags: ["SEO", "Paid Ads", "Analytics"],
    description:
      "Plan and run acquisition campaigns across search and social. You will own reporting and weekly experiments.",
    requirements: [
      "Hands-on Google Ads or Meta Ads experience",
      "Clear written communication",
      "Basic SQL or spreadsheet analysis",
    ],
  },
  {
    title: "Financial Analyst",
    company: "Northstar Capital",
    location: "Hyderabad",
    type: "Full-time",
    category: "finance",
    salary: "₹9–14 LPA",
    experience: "2–5 years",
    remote: false,
    tags: ["Excel", "Forecasting", "FP&A"],
    description:
      "Support monthly close, forecasts, and board reporting. You will partner with business leads on budget planning.",
    requirements: [
      "Strong Excel modeling",
      "Comfort with financial statements",
      "Attention to detail",
    ],
  },
  {
    title: "Customer Success Associate",
    company: "Helio Support",
    location: "Remote",
    type: "Part-time",
    category: "customer-support",
    salary: "₹4–7 LPA",
    experience: "0–2 years",
    remote: true,
    tags: ["Zendesk", "Onboarding", "CRM"],
    description:
      "Help customers adopt the product, resolve tickets, and surface product feedback to the team.",
    requirements: [
      "Clear spoken English",
      "Empathy under pressure",
      "Willingness to learn SaaS tools",
    ],
  },
  {
    title: "Backend Engineer",
    company: "Nimbus Labs",
    location: "Delhi NCR",
    type: "Full-time",
    category: "it-software",
    salary: "₹16–24 LPA",
    experience: "3–6 years",
    remote: true,
    tags: ["Node.js", "MongoDB", "APIs"],
    description:
      "Design APIs and data models that power job matching. You will improve reliability, auth, and search performance.",
    requirements: [
      "Experience building REST APIs",
      "Database design fundamentals",
      "Testing mindset",
    ],
  },
];

async function seed() {
  await mongoose.connect(process.env.MONGODB_URI);

  let recruiter = await User.findOne({ email: "recruiter@careerconnect.test" });
  if (!recruiter) {
    recruiter = await User.create({
      name: "Asha Recruiter",
      email: "recruiter@careerconnect.test",
      password: "secret123",
      role: "recruiter",
      profile: { company: "Nimbus Labs", location: "Mumbai", headline: "Talent partner" },
    });
  }

  let seededSeeker = await User.findOne({ email: "seeker@careerconnect.test" });
  if (!seededSeeker) {
    seededSeeker = await User.create({
      name: "Sahil Padwal",
      email: "seeker@careerconnect.test",
      password: "secret123",
      role: "jobSeeker",
      profile: {
        headline: "Software Engineer",
        location: "Mumbai",
        about: "Full-stack engineer interested in product work and clean UI.",
        skills: ["React", "Node.js", "CSS"],
      },
    });
  }

  await Application.deleteMany({});
  await Job.deleteMany({});
  await Company.deleteMany({});

  const companyDocs = await Company.insertMany(
    companies.map((company) => ({
      ...company,
      slug: slugify(company.name),
      createdBy: recruiter._id,
    }))
  );

  const companyByName = Object.fromEntries(companyDocs.map((item) => [item.name, item]));

  const jobDocs = await Job.insertMany(
    jobs.map((job) => {
      const company = companyByName[job.company];
      return {
        ...job,
        companyId: company.slug,
        companyRef: company._id,
        postedBy: recruiter._id,
      };
    })
  );

  await Application.insertMany([
    { job: jobDocs[0]._id, applicant: seededSeeker._id, status: "In Review" },
    { job: jobDocs[1]._id, applicant: seededSeeker._id, status: "Interview" },
    { job: jobDocs[3]._id, applicant: seededSeeker._id, status: "Rejected" },
  ]);

  console.log("Seed complete.");
  console.log("Recruiter: recruiter@careerconnect.test / secret123");
  console.log("Job seeker: seeker@careerconnect.test / secret123");
  console.log(`${companyDocs.length} companies, ${jobDocs.length} jobs`);

  await mongoose.disconnect();
}

seed().catch((error) => {
  console.error(error);
  process.exit(1);
});
