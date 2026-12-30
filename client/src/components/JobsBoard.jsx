// Jobs page: statistics, search / status filter / sorting, scannable job rows with
// edit, close/reopen and delete. All saves go through the callbacks the page passes in
// (the same recruitmentJobs create / update / delete calls the page always used).
import { formatDate as formatStamp } from "../utils/userTime.js";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { BriefcaseBusiness, Building2, CalendarDays, Lock, LockOpen, MapPin, Pencil, Plus, Users } from "lucide-react";
import { DeleteLabel } from "./ui/Art";
import { statusChip } from "../utils/statusStyles";
import { toast } from "../utils/toast";
import { getDepartments } from "../api/departmentApi";
import Button from "./ui/Button";
import Modal from "./ui/Modal";
import StatusBadge from "./ui/StatusBadge";
import { EmptyState, FilterChips, PageIntro, SearchBox, SelectBox, StatCard, StatGrid } from "./ui/Kit";
import Pagination from "./ui/Pagination";
import { usePagination } from "../utils/usePagination";
import { useSessionState } from "../utils/useSessionState";
import { JOB_SORTS, filterJobs, jobStatusOf, sortJobs } from "../utils/jobList";

const field = "w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100";

const formatDate = (value) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? formatStamp(value, { day: "numeric", month: "short", year: "numeric" }) : "";
};

const BLANK = { title: "", description: "", requirements: "", status: "Open", department: "" };

// The departments HR keeps in Settings > Departments, read each time a job form opens so a department
// added a moment ago is already there.
const useDepartmentNames = () => {
  const [state, setState] = useState({ names: [], failed: false });
  useEffect(() => {
    let active = true;
    getDepartments()
      .then((response) => { if (active) setState({ names: response.data.data.departments.map((item) => item.name), failed: false }); })
      .catch(() => { if (active) setState({ names: [], failed: true }); });
    return () => { active = false; };
  }, []);
  return state;
};

// One popup form for creating and editing a job. onSubmit resolves false when HR backs out of a
// confirmation, and throws with the reason when saving fails.
const JobFormModal = ({ job, onSubmit, onClose }) => {
  const editing = Boolean(job);
  const [draft, setDraft] = useState(() => (job ? { title: job.title || "", description: job.description || "", requirements: job.requirements || "", status: jobStatusOf(job), department: job.department || "" } : BLANK));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [titleError, setTitleError] = useState("");
  const departments = useDepartmentNames();
  const set = (key) => (event) => setDraft((value) => ({ ...value, [key]: event.target.value }));

  const submit = async (event) => {
    event.preventDefault();
    if (saving) return;
    setError("");
    if (!draft.title.trim()) { setTitleError("Enter a job title."); return; }
    setSaving(true);
    try {
      const done = await onSubmit(draft);
      if (done === false) setSaving(false);
      else onClose();
    } catch (failure) {
      setError(failure.response?.data?.message || failure.message || "The job could not be saved.");
      setSaving(false);
    }
  };

  return (
    <Modal
      title={editing ? `Edit ${job.title}` : "Add job"}
      description={editing ? "Change the details or close the position." : "New jobs are open for applications."}
      size="lg"
      busy={saving}
      onClose={onClose}
      footer={<>
        <Button variant="secondary" data-dismiss onClick={onClose} disabled={saving}>Cancel</Button>
        <Button type="submit" form="job-form" loading={saving}>{editing ? "Save" : "Create job"}</Button>
      </>}
    >
      <form id="job-form" onSubmit={submit} noValidate className="space-y-4">
        {error && <p role="alert" className="alert alert-error">{error}</p>}
        <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-600">Job title *</span>
          <input value={draft.title} onChange={(event) => { setTitleError(""); set("title")(event); }} aria-label="Job title" aria-invalid={Boolean(titleError) || undefined} placeholder="Senior Software Engineer" className={field} />
          {titleError && <span role="alert" className="mt-1 block text-xs text-red-700">{titleError}</span>}
        </label>
        <label className="block sm:w-72"><span className="mb-1 block text-xs font-semibold text-slate-600">Department</span>
          <select value={draft.department} onChange={set("department")} aria-label="Job department" className={field}>
            {!draft.department && <option value="">Choose a department</option>}
            {draft.department && !departments.names.includes(draft.department) && <option value={draft.department}>{draft.department}</option>}
            {departments.names.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
          {departments.failed && <span className="mt-1 block text-xs text-amber-700">The department list could not be loaded. Saving keeps the current department.</span>}
        </label>
        <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-600">Description</span>
          <textarea value={draft.description} onChange={set("description")} aria-label="Job description" rows={4} placeholder="What the person will do" className={field} />
        </label>
        <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-600">Requirements</span>
          <textarea value={draft.requirements} onChange={set("requirements")} aria-label="Job requirements" rows={3} placeholder="Skills and experience needed" className={field} />
        </label>
        {editing && (
          <label className="block sm:w-48"><span className="mb-1 block text-xs font-semibold text-slate-600">Status</span>
            <select value={draft.status} onChange={set("status")} aria-label="Job status" className={field}>
              <option value="Open">Open</option>
              <option value="Closed">Closed</option>
            </select>
          </label>
        )}
      </form>
    </Modal>
  );
};

export default function JobsBoard({
  jobs = [], applications = [], applicantCount, busy = false, search, onSearch,
  onCreate, onSave, onDelete,
}) {
  const [creating, setCreating] = useState(false);
  const [status, setStatus] = useSessionState("jobs.status", "all");
  const [sort, setSort] = useSessionState("jobs.sort", "newest");
  const [editing, setEditing] = useState(null);

  const countFor = applicantCount;
  const toggleOpen = async (job) => {
    try {
      await onSave(job, { title: job.title || "", description: job.description || "", requirements: job.requirements || "", status: jobStatusOf(job) === "Open" ? "Closed" : "Open" });
    } catch (error) {
      toast.error(error.response?.data?.message || "The job could not be updated.");
    }
  };

  const open = jobs.filter((job) => jobStatusOf(job) === "Open").length;
  const visible = useMemo(
    () => sortJobs(filterJobs(jobs, { query: search, status }), sort, countFor),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [jobs, search, status, sort, applications],
  );
  const pagination = usePagination(visible, { resetKey: JSON.stringify([search.trim(), status, sort]), storageKey: "jobs" });
  const filtered = Boolean(search.trim()) || status !== "all";
  const clear = () => { onSearch(""); setStatus("all"); };

  return (
    <div className="space-y-5">
      <PageIntro
        title="Job openings"
        description="Create and manage roles, see who has applied, and open or close positions."
        actions={<Button icon={Plus} onClick={() => setCreating(true)}>Add job</Button>}
      />

      <StatGrid label="Job statistics">
        <StatCard label="Total jobs" value={jobs.length} />
        <StatCard label="Open" value={open} tone="green" hint="Accepting applications" />
        <StatCard label="Closed" value={jobs.length - open} tone="slate" />
        <StatCard label="Applications" value={applications.length} tone="teal" hint="Across all jobs" />
      </StatGrid>

      {creating && <JobFormModal onSubmit={onCreate} onClose={() => setCreating(false)} />}
      {editing && <JobFormModal key={editing.id} job={editing} onSubmit={(draft) => onSave(editing, draft)} onClose={() => setEditing(null)} />}

      <section className="rounded-2xl bg-white shadow-sm ring-1 ring-slate-200/70" aria-label="Jobs">
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 p-4">
          <SearchBox value={search} onChange={onSearch} placeholder="Search jobs" />
          <FilterChips
            label="Filter by status"
            value={status}
            onChange={setStatus}
            options={[
              { id: "all", label: "All", count: jobs.length },
              { id: "Open", label: "Open", count: open },
              { id: "Closed", label: "Closed", count: jobs.length - open },
            ]}
          />
          <div className="ml-auto">
            <SelectBox label="Sort" value={sort} onChange={setSort}>
              {Object.entries(JOB_SORTS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </SelectBox>
          </div>
        </div>

        {!visible.length ? (
          jobs.length ? (
            <EmptyState icon={BriefcaseBusiness} title="No jobs match" onClear={filtered ? clear : undefined}>No jobs match the search.</EmptyState>
          ) : (
            <EmptyState icon={BriefcaseBusiness} title="No jobs yet">Use “Add job” to create the first opening.</EmptyState>
          )
        ) : (
          <ul className="grid gap-4 p-4 lg:grid-cols-2">
            {pagination.pageItems.map((job) => {
              const isOpen = jobStatusOf(job) === "Open";
              const count = countFor(job);
              const mine = applications.filter((application) => application.jobId === job.id);
              const stage = (name) => mine.filter((application) => application.status === name).length;
              const meta = [
                [Building2, job.department], [MapPin, job.location], [BriefcaseBusiness, job.employmentType], [CalendarDays, formatDate(job.createdAt) && `Posted ${formatDate(job.createdAt)}`],
              ].filter(([, text]) => text);
              const stages = [["Shortlisted", stage("Shortlisted")], ["Interview", stage("Interview")], ["Hired", stage("Hired")]].filter(([, n]) => n > 0);
              return (
                <li key={job.id} className="min-w-0">
                  <div className={`hover-card row-in flex h-full flex-col rounded-xl border border-slate-200 border-t-4 bg-white p-4 ${isOpen ? "border-t-emerald-400" : "border-t-slate-300"}`}>
                    <>
                        <div className="flex items-start justify-between gap-3">
                          <Link to={`/recruitment/jobs/${encodeURIComponent(job.id)}`} className="min-w-0 break-words text-base font-semibold leading-snug text-slate-800 hover:text-teal-700">{job.title}</Link>
                          <StatusBadge tone={isOpen ? "green" : "slate"}>{jobStatusOf(job)}</StatusBadge>
                        </div>
                        {meta.length > 0 && (
                          <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                            {meta.map(([Icon, text]) => <span key={text} className="inline-flex items-center gap-1"><Icon size={12} aria-hidden="true" />{text}</span>)}
                          </p>
                        )}
                        <p className={`mt-2 line-clamp-2 text-sm ${job.description ? "text-slate-600" : "text-slate-500"}`}>{job.description || "No description yet."}</p>

                        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                          <Link to={`/recruitment/applications?job=${encodeURIComponent(job.id)}`} className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-800 hover:text-teal-700" title="Applicants for this job">
                            <Users size={15} className="text-slate-500" aria-hidden="true" />{count} {count === 1 ? "application" : "applications"}
                          </Link>
                          {stages.map(([name, n]) => <span key={name} className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${statusChip(name)}`}>{n} {name.toLowerCase()}</span>)}
                        </div>

                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <Button size="sm" variant="secondary" icon={Pencil} onClick={() => setEditing(job)}>
                            Edit
                          </Button>
                          <Button size="sm" variant="secondary" icon={isOpen ? Lock : LockOpen} disabled={busy}
                            onClick={() => toggleOpen(job)}>
                            {isOpen ? "Close job" : "Reopen"}
                          </Button>
                          <Button size="sm" variant="delete" className="ml-auto" onClick={() => onDelete(job)} aria-label={`Delete ${job.title}`}><DeleteLabel text="Delete" /></Button>
                        </div>
                    </>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <Pagination pagination={pagination} noun="jobs" className="border-t border-slate-100" />
      </section>
    </div>
  );
}
