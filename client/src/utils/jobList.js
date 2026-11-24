// Jobs page: status, search and sort rules (pure, unit-tested).
export const jobStatusOf = (job) => (job?.status === "Closed" ? "Closed" : "Open");

export const JOB_SORTS = {
  newest: "Newest first",
  title: "Title A–Z",
  applicants: "Most applications",
};

export const filterJobs = (jobs, { query = "", status = "all" } = {}) => {
  const needle = String(query).trim().toLowerCase();
  return jobs.filter((job) => {
    if (status !== "all" && jobStatusOf(job) !== status) return false;
    if (!needle) return true;
    return [job.title, job.department, job.location, job.employmentType, job.description]
      .some((value) => String(value || "").toLowerCase().includes(needle));
  });
};

export const sortJobs = (jobs, sort = "newest", countFor = () => 0) => {
  const byDate = (a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || ""));
  const byTitle = (a, b) => String(a.title || "").localeCompare(String(b.title || ""));
  const compare = {
    newest: (a, b) => byDate(a, b) || byTitle(a, b),
    title: byTitle,
    applicants: (a, b) => countFor(b) - countFor(a) || byTitle(a, b),
  }[sort] || byTitle;
  return [...jobs].sort(compare);
};
