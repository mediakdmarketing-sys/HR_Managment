// A candidate's status is the status of their applications: one chip for each, named by job when
// there is more than one. Read only; HR changes it in HR Review or the Applications table.
import { statusChip } from "../utils/statusStyles";
import { NO_APPLICATION, statusOf } from "../utils/applicationStatus";

export default function ApplicationStatusChips({ candidate, applications = [], jobs = [] }) {
  const chip = (key, status, title) => (
    <span key={key} data-testid="candidate-status" className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold ${statusChip(status)}`}>
      {title ? <span className="max-w-40 truncate font-medium">{title}:</span> : null}{status}
    </span>
  );
  if (!applications.length) return chip("none", candidate?.status === "Rejected" ? "Rejected" : NO_APPLICATION, candidate?.status === "Rejected" ? NO_APPLICATION : "");
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {applications.map((application) => chip(application.id, statusOf(application), applications.length > 1 ? jobs.find((job) => job.id === application.jobId)?.title || "Job" : ""))}
    </span>
  );
}
