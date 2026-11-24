// The approved department for each of the 18 job positions (HR approval of 2026-12-23).
// Jobs are matched by title ignoring capitals, spacing and punctuation, so "Web Development Team
// Leader" and "Web Development -Team Leader" are the same job. Only the department is ever set:
// titles, descriptions, status and applications are left as they are.
import { departmentKey } from "../utils/departments.js";

export const JOB_DEPARTMENT_PLAN = Object.freeze([
  ["SEO Executive", "SEO"],
  ["Customer Service & Sales Executive", "CSR"],
  ["Customer Service & Sales Team Lead", "CSR"],
  ["Social Media Coordinator", "Social Media"],
  ["Developer & Automation Specialist", "GHL CRM"],
  ["Full-Stack Web Developer", "Web Development"],
  ["Frontend Web Developer", "Web Development"],
  ["WordPress Web Developer", "Web Development"],
  ["WordPress Web Developer - Lead", "Web Development"],
  ["Web Development Team Leader", "Web Development"],
  ["Associate Software Engineer", "Web Development"],
  ["Senior Software Engineer", "Web Development"],
  ["UI/UX & Web Designer", "Web Development"],
  ["Digital Marketing Manager / Team Lead", "Marketing"],
  ["HR Executive", "Human Resources"],
  ["Data Entry & Reporting Executive", "Admin"],
  ["Junior Software Developer", "Web Development"],
  ["Junior Web Developer – TEST", "Web Development"],
]);

/** What would be set: matched jobs, jobs not found, and live jobs the plan does not mention. */
export const matchJobsToPlan = (jobs, plan = JOB_DEPARTMENT_PLAN) => {
  const byTitle = new Map(jobs.map((job) => [departmentKey(job.title), job]));
  const matched = [];
  const missing = [];
  for (const [title, department] of plan) {
    const job = byTitle.get(departmentKey(title));
    if (job) matched.push({ job, department });
    else missing.push(title);
  }
  const planned = new Set(plan.map(([title]) => departmentKey(title)));
  return { matched, missing, extra: jobs.filter((job) => !planned.has(departmentKey(job.title))) };
};
