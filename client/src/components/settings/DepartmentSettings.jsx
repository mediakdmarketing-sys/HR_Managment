// Settings > Departments: the one place HR keeps the list of departments. The job form, the
// employee forms and the filters all read this same list from the server, so adding or renaming a
// department here shows everywhere straight away. The server checks every change again.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Building2, ChevronDown, ChevronRight, Pencil, Plus } from "lucide-react";
import { DeleteLabel } from "../ui/Art";
import {
  changeJobDepartment, createDepartment, deleteDepartment, getDepartments, reassignDepartmentJobs, renameDepartment,
} from "../../api/departmentApi";
import { departmentNameProblem } from "../../utils/departments";
import { confirmAction } from "../../utils/confirm";
import { toast } from "../../utils/toast";
import Button from "../ui/Button";
import Modal from "../ui/Modal";
import { Loading } from "../ui/Loader";
import { Group } from "./SettingsParts";

const field = "w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100";
const messageOf = (error, fallback) => error.response?.data?.message || fallback;
const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

// One small form for adding a department or renaming one.
const NameDialog = ({ department, onSubmit, onClose }) => {
  const [name, setName] = useState(department?.name || "");
  const [problem, setProblem] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const editing = Boolean(department);

  const submit = async (event) => {
    event.preventDefault();
    if (saving) return;
    setError("");
    const found = departmentNameProblem(name);
    if (found) { setProblem(found); return; }
    setSaving(true);
    try {
      const done = await onSubmit(name);
      if (done === false) setSaving(false);
      else onClose();
    } catch (failure) {
      setError(messageOf(failure, "The department could not be saved."));
      setSaving(false);
    }
  };

  return (
    <Modal
      title={editing ? `Rename ${department.name}` : "Add department"}
      description={editing ? "The new name replaces the old one on every job and employee in this department." : "It becomes available straight away when you create or edit a job or an employee."}
      busy={saving}
      onClose={onClose}
      footer={<>
        <Button variant="secondary" data-dismiss onClick={onClose} disabled={saving}>Cancel</Button>
        <Button type="submit" form="department-form" loading={saving}>{editing ? "Save name" : "Add department"}</Button>
      </>}
    >
      <form id="department-form" onSubmit={submit} noValidate className="space-y-3">
        {error && <p role="alert" className="alert alert-error">{error}</p>}
        <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-600">Department name *</span>
          <input
            value={name} onChange={(event) => { setProblem(""); setName(event.target.value); }} aria-label="Department name" data-autofocus
            aria-invalid={Boolean(problem) || undefined} placeholder="Quality Assurance" maxLength={80} className={field}
          />
          {problem && <span role="alert" className="mt-1 block text-xs text-red-700">{problem}</span>}
        </label>
      </form>
    </Modal>
  );
};

const JobRow = ({ job, departments, canManage, busy, onMove }) => {
  // The options carry each department's id; a job holds the name, so find the matching option.
  const current = departments.find((item) => item.name.toLowerCase() === String(job.department || "").trim().toLowerCase());
  return (
  <li className="flex flex-wrap items-center gap-2 px-4 py-2 text-sm" data-testid={`department-job-${job.id}`}>
    <span className="min-w-0 flex-1">
      <span className="font-medium text-slate-800">{job.title}</span>
      <span className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-semibold ${job.status === "Closed" ? "chip-slate" : "chip-green"}`}>{job.status}</span>
    </span>
    {canManage && (
      <select
        aria-label={`Department for ${job.title}`} value={current ? current.id : (job.department || "")} disabled={busy} className={`${field} sm:w-56`}
        onChange={(event) => onMove(job, event.target.value)}
      >
        {!job.department && <option value="">Choose a department</option>}
        {job.department && !current && <option value={job.department}>{job.department} (not listed)</option>}
        {departments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    )}
  </li>
  );
};

export default function DepartmentSettings() {
  const [state, setState] = useState({ loading: true, error: "", data: null });
  const [dialog, setDialog] = useState(null); // { kind: "add" } or { kind: "rename", department }
  const [open, setOpen] = useState({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState(null); // a delete that was refused, with the jobs to move

  const load = useCallback(async () => {
    try {
      const response = await getDepartments();
      setState({ loading: false, error: "", data: response.data.data });
    } catch (error) {
      setState((current) => ({ ...current, loading: false, error: messageOf(error, "The departments could not be loaded.") }));
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const data = state.data;
  const departments = data?.departments || [];
  // Only HR accounts allowed to change settings can save; the server refuses everyone else.
  const canManage = data?.canManage !== false;

  const run = async (work, fallback) => {
    setBusy(true);
    setNotice("");
    try {
      const result = await work();
      const message = result?.data?.data?.message;
      if (message) { setNotice(message); toast.success(message); }
      await load();
      return true;
    } catch (error) {
      const message = messageOf(error, fallback);
      toast.error(message);
      setNotice("");
      return error;
    } finally {
      setBusy(false);
    }
  };

  const add = async (name) => {
    const result = await createDepartment(name);
    setNotice(result.data.data.message);
    toast.success(result.data.data.message);
    await load();
  };

  const rename = (department) => async (name) => {
    const cleaned = name.trim().replace(/\s+/g, " ");
    if (cleaned === department.name) return true;
    const effects = [department.jobCount && plural(department.jobCount, "job"), department.employeeCount && plural(department.employeeCount, "employee")].filter(Boolean);
    const confirmed = await confirmAction(
      effects.length ? `${effects.join(" and ")} will show "${cleaned}" instead of "${department.name}". Nothing else changes.` : "No job or employee uses this department yet.",
      { title: `Rename "${department.name}" to "${cleaned}"?`, confirmLabel: "Rename" },
    );
    if (!confirmed) return false;
    const result = await renameDepartment(department.id, cleaned);
    setNotice(result.data.data.message);
    toast.success(result.data.data.message);
    await load();
    return true;
  };

  const remove = async (department) => {
    if (!(await confirmAction("This removes the department from the list. It cannot be undone, but you can add it again.", { title: `Delete "${department.name}"?`, confirmLabel: "Delete department", tone: "danger" }))) return;
    setBusy(true);
    setNotice("");
    setProblem(null);
    try {
      const result = await deleteDepartment(department.id);
      setNotice(result.data.data.message);
      toast.success(result.data.data.message);
      await load();
    } catch (error) {
      const details = error.response?.data?.details;
      if (error.response?.data?.code === "DEPARTMENT_IN_USE") {
        setProblem({ department, message: error.response.data.message, jobs: details?.jobs || [] });
        setOpen((current) => ({ ...current, [department.id]: true }));
      } else toast.error(messageOf(error, "The department could not be deleted."));
    } finally {
      setBusy(false);
    }
  };

  const moveJob = async (job, departmentId) => {
    if (!departmentId) return;
    const target = departments.find((item) => item.id === departmentId);
    if (!target || target.name === job.department) return;
    const confirmed = await confirmAction(`"${job.title}" will belong to ${target.name}${job.department ? ` instead of ${job.department}` : ""}. Its applications and questionnaires are not changed.`, { title: `Move "${job.title}" to ${target.name}?`, confirmLabel: "Move job" });
    if (confirmed) await run(() => changeJobDepartment(job.id, departmentId), "The job could not be moved.");
    else await load();
  };

  const moveAll = async (department, targetId) => {
    const target = departments.find((item) => item.id === targetId);
    if (!target) return;
    const confirmed = await confirmAction(`All ${plural(department.jobCount, "job")} in ${department.name} will move to ${target.name}. Applications and questionnaires are not changed.`, { title: `Move ${plural(department.jobCount, "job")} to ${target.name}?`, confirmLabel: "Move jobs" });
    if (!confirmed) return;
    if (await run(() => reassignDepartmentJobs(department.id, targetId), "The jobs could not be moved.") === true) setProblem(null);
  };

  const allJobs = useMemo(() => data?.jobs || [], [data]);

  if (state.loading) return <Loading variant="centre" label="Loading departments…" />;
  if (state.error && !data) {
    return <div role="alert" className="alert alert-error flex flex-wrap items-center justify-between gap-2"><span>{state.error}</span><Button size="sm" variant="secondary" onClick={() => { setState({ loading: true, error: "", data: null }); load(); }}>Try again</Button></div>;
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-600" data-testid="department-summary">
          {plural(departments.length, "department")} · {plural(data.totalJobs, "job")}{data.unassignedJobs.length ? ` (${data.unassignedJobs.length} without a department)` : ""}
        </p>
        {canManage ? <Button icon={Plus} onClick={() => setDialog({ kind: "add" })} disabled={busy}>Add department</Button>
          : <p className="text-xs text-slate-500">Your account can view departments but not change them.</p>}
      </div>

      {notice && <p role="status" data-testid="department-notice" className="alert alert-success">{notice}</p>}

      {problem && (
        <div role="alert" data-testid="department-blocked" className="alert alert-error space-y-2">
          <p>{problem.message}</p>
          <label className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-semibold">Move all {problem.jobs.length} job{problem.jobs.length === 1 ? "" : "s"} to</span>
            <select aria-label="Move all jobs to" defaultValue="" className={`${field} sm:w-56`} onChange={(event) => event.target.value && moveAll(departments.find((item) => item.id === problem.department.id) || problem.department, event.target.value)}>
              <option value="">Choose a department</option>
              {departments.filter((item) => item.id !== problem.department.id).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
        </div>
      )}

      <Group title="Departments">
        {departments.map((department) => {
          const expanded = Boolean(open[department.id]);
          return (
            <div key={department.id} data-testid={`department-${department.id}`}>
              <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                <button
                  type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-expanded={expanded}
                  aria-label={`${expanded ? "Hide" : "Show"} jobs in ${department.name}`} onClick={() => setOpen((current) => ({ ...current, [department.id]: !expanded }))}
                >
                  <span className="grid h-10 w-10 shrink-0 place-content-center rounded-xl bg-teal-50 text-teal-700"><Building2 size={18} aria-hidden="true" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-slate-800" data-testid="department-name">{department.name}</span>
                    <span className="mt-0.5 block text-xs text-slate-500">
                      <span data-testid="department-job-count">{plural(department.jobCount, "job")}</span>
                      {department.openJobCount !== department.jobCount ? ` (${department.openJobCount} open)` : ""} · {plural(department.employeeCount, "employee")}
                    </span>
                  </span>
                  {expanded ? <ChevronDown size={18} aria-hidden="true" className="shrink-0 text-slate-400" /> : <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-slate-400" />}
                </button>
                {canManage && (
                  <div className="flex shrink-0 items-center gap-2">
                    <Button size="sm" variant="secondary" icon={Pencil} onClick={() => setDialog({ kind: "rename", department })} disabled={busy} aria-label={`Edit ${department.name}`}>Edit</Button>
                    <Button size="sm" variant="delete" onClick={() => remove(department)} disabled={busy} aria-label={`Delete ${department.name}`}><DeleteLabel text="Delete" /></Button>
                  </div>
                )}
              </div>
              {expanded && (
                <ul className="divide-y divide-slate-100 border-t border-slate-100 bg-slate-50/60" aria-label={`Jobs in ${department.name}`}>
                  {department.jobs.length
                    ? department.jobs.map((job) => <JobRow key={job.id} job={job} departments={departments} canManage={canManage} busy={busy} onMove={moveJob} />)
                    : <li className="px-4 py-3 text-sm text-slate-500">No jobs in this department yet.</li>}
                </ul>
              )}
            </div>
          );
        })}
        {!departments.length && <p className="px-4 py-6 text-sm text-slate-500">There are no departments yet. Add the first one.</p>}
      </Group>

      {data.unassignedJobs.length > 0 && (
        <Group title="Jobs without a department">
          <ul className="divide-y divide-slate-100" aria-label="Jobs without a department">
            {data.unassignedJobs.map((job) => <JobRow key={job.id} job={job} departments={departments} canManage={canManage} busy={busy} onMove={moveJob} />)}
          </ul>
        </Group>
      )}

      {data.unlisted.length > 0 && (
        <Group title="In use but not on the list">
          <ul className="divide-y divide-slate-100">
            {data.unlisted.map((item) => (
              <li key={item.name} className="px-4 py-3 text-sm text-slate-700">
                <span className="font-semibold">{item.name}</span>
                <span className="ml-2 text-xs text-slate-500">{plural(item.jobCount, "job")} · {plural(item.employeeCount, "employee")} · older data, kept as it is. Add it to the list to manage it here.</span>
              </li>
            ))}
          </ul>
        </Group>
      )}

      <p className="text-xs text-slate-500" data-testid="department-job-total">{allJobs.length ? `All ${plural(allJobs.length, "job")} are shown above.` : "There are no jobs yet."}</p>

      {dialog?.kind === "add" && <NameDialog onSubmit={add} onClose={() => setDialog(null)} />}
      {dialog?.kind === "rename" && <NameDialog department={dialog.department} onSubmit={rename(dialog.department)} onClose={() => setDialog(null)} />}
    </>
  );
}
