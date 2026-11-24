import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Archive, Briefcase, CheckCircle2, FileText, RotateCcw, Save, Sparkles, UserX } from "lucide-react";
import { toast } from "../utils/toast";
import { assignCandidateToJob, getCandidateCvReview, saveCandidateCvReview, setUnassignedDecision } from "../api/recruitmentApi";
import CandidateCvUpload from "./CandidateCvUpload";
import Button from "./ui/Button";
import StatusBadge from "./ui/StatusBadge";
import { Loading } from "./ui/Loader";
import { confirmAction } from "../utils/confirm";
import { formatDateTime } from "../utils/userTime.js";

const errorOf = (error, fallback) => error?.response?.data?.message || error?.message || fallback;
const inputClass = "w-full rounded-xl border border-slate-200 px-3 py-2 text-sm";
const FIELDS = [
  ["name", "Full name", "text"], ["email", "Email", "text"], ["phone", "Phone", "text"], ["location", "Address / location", "text"],
  ["yearsOfExperience", "Years of experience (only if the CV states it)", "number"], ["summary", "Professional summary", "area"],
  ["skills", "Skills (comma separated)", "list"], ["technicalSkills", "Technical skills (comma separated)", "list"],
  ["jobTitles", "Previous job titles (comma separated)", "list"], ["experience", "Work experience", "area"],
  ["education", "Education", "area"], ["qualifications", "Qualifications (comma separated)", "list"],
  ["certifications", "Certifications (comma separated)", "list"],
];
const present = (value) => (Array.isArray(value) ? value.length > 0 : value !== null && value !== undefined && String(value).trim() !== "");
const asText = (value, type) => (type === "list" ? (Array.isArray(value) ? value.join(", ") : String(value || "")) : value === null || value === undefined ? "" : String(value));

// Each field starts from what HR saved, otherwise from the CV text, otherwise from AI, and
// says where the value came from so HR checks it before saving.
const initialForm = (review) => Object.fromEntries(FIELDS.map(([key, , type]) => {
  if (present(review.candidate[key])) return [key, { value: asText(review.candidate[key], type), origin: "saved" }];
  if (present(review.extracted?.[key])) return [key, { value: asText(review.extracted[key], type), origin: "cv" }];
  if (present(review.ai.fields?.[key])) return [key, { value: asText(review.ai.fields[key], type), origin: "ai" }];
  return [key, { value: "", origin: "none" }];
}));
const ORIGIN = { saved: ["Saved", "slate"], cv: ["From the CV: check", "amber"], ai: ["AI suggestion: check", "teal"], edited: ["Edited", "slate"] };

const CandidateCvReview = ({ candidateId }) => {
  const [state, setState] = useState({ loaded: false, review: null, error: "" });
  const [form, setForm] = useState({});
  const [busy, setBusy] = useState("");
  const [jobSearch, setJobSearch] = useState("");
  const [jobId, setJobId] = useState("");
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let current = true;
    getCandidateCvReview(candidateId)
      .then((response) => { if (current) { setState({ loaded: true, review: response.data.data, error: "" }); setForm(initialForm(response.data.data)); } })
      .catch((error) => { if (current) setState({ loaded: true, review: null, error: errorOf(error, "The candidate could not be loaded.") }); });
    return () => { current = false; };
  }, [candidateId, refresh]);
  const reload = useCallback(() => setRefresh((count) => count + 1), []);

  const review = state.review;
  const jobs = useMemo(() => (review?.openJobs || []).filter((job) => !jobSearch.trim() || `${job.title} ${job.department || ""}`.toLowerCase().includes(jobSearch.trim().toLowerCase())), [review, jobSearch]);
  const chosenJob = review?.openJobs.find((job) => job.id === jobId) || null;
  const appliedJobIds = new Set((review?.applications || []).map((row) => row.jobId));

  if (!state.loaded) return <Loading variant="page" label="Loading the CV review…" />;
  if (state.error) return <p role="alert" className="text-sm text-red-700">{state.error}</p>;

  const setField = (key) => (event) => setForm((value) => ({ ...value, [key]: { value: event.target.value, origin: "edited" } }));
  const save = async () => {
    setBusy("save");
    try {
      const payload = Object.fromEntries(FIELDS.filter(([key]) => form[key]?.origin !== "none" || form[key]?.value).map(([key, , type]) => [key, type === "number" ? (form[key].value === "" ? null : Number(form[key].value)) : form[key].value]));
      const saved = (await saveCandidateCvReview(candidateId, payload)).data.data;
      setState({ loaded: true, review: saved, error: "" });
      setForm(initialForm(saved));
      toast.success("Candidate details saved", { theme: "dark" });
    } catch (error) {
      toast.error(errorOf(error, "The details could not be saved."), { theme: "dark" });
    } finally { setBusy(""); }
  };
  const assign = async (targetJobId) => {
    const job = review.openJobs.find((item) => item.id === targetJobId);
    if (!job || !(await confirmAction("The CV stays attached and other applications are not changed.", { title: `Create an application for ${review.candidate.name || "this candidate"} for "${job.title}"?`, confirmLabel: "Create application" }))) return;
    setBusy("assign");
    try {
      await assignCandidateToJob(candidateId, targetJobId);
      toast.success(`Assigned to ${job.title}`, { theme: "dark" });
      setJobId("");
      reload();
    } catch (error) {
      toast.error(errorOf(error, "The job could not be assigned."), { theme: "dark" });
    } finally { setBusy(""); }
  };
  const decide = async (action, question) => {
    if (question && !(await confirmAction(question.message, question))) return;
    setBusy(action);
    try {
      setState({ loaded: true, review: (await setUnassignedDecision(candidateId, action)).data.data, error: "" });
      toast.success({ keep_unassigned: "Kept unassigned (reviewed)", archive: "Archived", unarchive: "Restored", reject: "Candidate rejected", reopen: "Rejection undone" }[action]);
    } catch (error) {
      toast.error(errorOf(error, "The change could not be saved."), { theme: "dark" });
    } finally { setBusy(""); }
  };

  const { candidate, cv, ai } = review;
  const archived = Boolean(candidate.intakeReview?.archivedAt);
  return (
    <div className="space-y-5" data-testid="cv-review">
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-slate-800">{candidate.name || "Name not confirmed"}</h2>
            <p className="text-xs text-slate-500">Source: {candidate.source} · Received {candidate.receivedAt ? formatDateTime(candidate.receivedAt) : "—"}{!review.applications.length && candidate.status === "Rejected" ? " · Rejected" : ""}{archived ? " · Archived" : ""}</p>
            <p className="mt-1 text-xs text-slate-500">{review.applications.length ? `Applications: ${review.applications.map((row) => `${row.jobTitle || "Deleted job"} (${row.status})`).join(", ")}` : "No job application yet (unassigned)."}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link to={`/recruitment/candidates/${encodeURIComponent(candidateId)}`} className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">Candidate profile</Link>
            {review.applications.length > 0 && <Link to={`/recruitment/candidates/${encodeURIComponent(candidateId)}#hr-review`} className="rounded-xl border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100">HR Review</Link>}
            {cv?.attachmentId && <Link to={`/recruitment/resumes/${encodeURIComponent(cv.attachmentId)}`} className="inline-flex items-center gap-1 rounded-xl border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100"><FileText size={14} /> Open CV</Link>}
          </div>
        </div>
        <div className="mt-4 rounded-xl bg-slate-50 p-3">
          {cv ? (
            <p className={`text-xs ${cv.extractionMessage ? "text-amber-800" : "text-slate-600"}`} data-testid="cv-extraction">
              {cv.extractionMessage || `Details below were read from the CV text (${review.extractedFound.length} found). Nothing is saved until you click Save.`}
              {cv.count > 1 && ` ${cv.count} CVs are stored; the newest is used.`}
            </p>
          ) : <p className="text-xs text-slate-600">No CV is stored yet. Add one below or enter the details by hand.</p>}
          <div className="mt-3"><CandidateCvUpload candidateId={candidateId} onUploaded={reload} /></div>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" aria-label="Candidate details">
        <h3 className="mb-1 text-base font-bold text-slate-800">Candidate details</h3>
        <p className="mb-3 text-xs text-slate-500">Values marked “check” come from the CV text or AI and are not saved yet. Saved details are never changed automatically.</p>
        <div className="grid gap-3 md:grid-cols-2">
          {FIELDS.map(([key, label, type]) => {
            const origin = ORIGIN[form[key]?.origin];
            return (
              <label key={key} className={`block ${type === "area" ? "md:col-span-2" : ""}`}>
                <span className="mb-1 flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-500">{label}{origin && <StatusBadge tone={origin[1]}>{origin[0]}</StatusBadge>}</span>
                {type === "area"
                  ? <textarea value={form[key]?.value || ""} onChange={setField(key)} rows={3} className={inputClass} />
                  : <input type={type === "number" ? "number" : "text"} min={type === "number" ? 0 : undefined} max={type === "number" ? 60 : undefined} value={form[key]?.value || ""} onChange={setField(key)} className={inputClass} />}
              </label>
            );
          })}
        </div>
        <div className="mt-4 flex justify-end"><Button icon={Save} onClick={save} loading={busy === "save"}>Save details</Button></div>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" aria-label="AI analysis">
        <h3 className="mb-1 flex items-center gap-2 text-base font-bold text-slate-800"><Sparkles size={17} className="text-purple-700" /> AI analysis</h3>
        {!ai.configured && <p className="text-xs text-slate-600">AI analysis is not configured on the server (GEMINI_API_KEY, or GROQ_API_KEY), so there are no AI suggestions. Review the CV and assign a job manually.</p>}
        {ai.configured && !ai.status && <p className="text-xs text-slate-600">This CV has not been analysed yet.</p>}
        {ai.status && ai.status !== "Completed" && <p className="text-xs text-slate-600">Analysis status: {ai.status}{ai.error ? ` · ${ai.error}` : ""}</p>}
        {ai.status === "Completed" && !ai.suggestions.length && <p className="text-xs text-slate-600">The analysis found no matching open job.</p>}
        {ai.suggestions.length > 0 && (
          <ul className="mt-2 space-y-2" data-testid="ai-suggestions">
            {ai.suggestions.map((match) => (
              <li key={match.jobId} className="rounded-xl border border-purple-200 bg-purple-50/40 p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-slate-800">{match.jobTitle}{match.department ? ` · ${match.department}` : ""} <StatusBadge tone="slate">Suggestion</StatusBadge></p>
                  <span className="text-xs font-semibold text-purple-800">{match.matchScore === null ? "No score" : `${match.matchScore}% match`}{match.recommendation ? ` · ${match.recommendation}` : ""}</span>
                </div>
                {match.explanation && <p className="mt-1 text-xs text-slate-600">{match.explanation}</p>}
                {match.matchingSkills.length > 0 && <p className="mt-1 text-xs text-emerald-800">Matching: {match.matchingSkills.join(", ")}</p>}
                {match.missingSkills.length > 0 && <p className="mt-1 text-xs text-amber-800">Missing or preferred: {match.missingSkills.join(", ")}</p>}
                {!appliedJobIds.has(match.jobId) && <div className="mt-2"><Button size="sm" variant="secondary" onClick={() => setJobId(match.jobId)}>Review this job for assignment</Button></div>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" aria-label="Assign to job">
        <h3 className="mb-2 flex items-center gap-2 text-base font-bold text-slate-800"><Briefcase size={17} className="text-teal-700" /> Assign to a job</h3>
        <div className="grid gap-2 sm:grid-cols-2">
          <input type="search" value={jobSearch} onChange={(event) => setJobSearch(event.target.value)} placeholder="Search open jobs" aria-label="Search open jobs" className={inputClass} />
          <select value={jobId} onChange={(event) => setJobId(event.target.value)} aria-label="Open job" className={inputClass}>
            <option value="">Choose an open job</option>
            {jobs.map((job) => <option key={job.id} value={job.id} disabled={appliedJobIds.has(job.id)}>{job.title}{job.department ? ` · ${job.department}` : ""}{appliedJobIds.has(job.id) ? " (already applied)" : ""}</option>)}
          </select>
        </div>
        {!review.openJobs.length && <p className="mt-2 text-xs text-slate-500">There are no open jobs.</p>}
        {chosenJob && (
          <div className="mt-3 grid gap-3 rounded-xl bg-slate-50 p-3 text-xs text-slate-700 md:grid-cols-2" data-testid="assign-preview">
            <div><p className="font-semibold text-slate-800">{chosenJob.title}</p><p className="mt-1 whitespace-pre-wrap">{chosenJob.description || "No description."}</p>{chosenJob.requirements && <p className="mt-1 whitespace-pre-wrap text-slate-500">Requirements: {chosenJob.requirements}</p>}</div>
            <div><p className="font-semibold text-slate-800">Candidate</p><p className="mt-1">{form.summary?.value || "No summary yet."}</p>{form.technicalSkills?.value && <p className="mt-1 text-slate-500">Skills: {form.technicalSkills.value}</p>}</div>
            <div className="md:col-span-2 flex justify-end"><Button icon={CheckCircle2} onClick={() => assign(chosenJob.id)} loading={busy === "assign"}>Create application for {chosenJob.title}</Button></div>
          </div>
        )}
      </section>

      <section className="flex flex-wrap gap-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm" aria-label="Review decision">
        {!review.applications.length && <Button variant="secondary" icon={CheckCircle2} onClick={() => decide("keep_unassigned")} loading={busy === "keep_unassigned"}>Mark reviewed, keep unassigned</Button>}
        {archived
          ? <Button variant="secondary" icon={RotateCcw} onClick={() => decide("unarchive")} loading={busy === "unarchive"}>Restore from archive</Button>
          : <Button variant="secondary" icon={Archive} onClick={() => decide("archive", { title: "Archive this candidate?", message: "They are hidden from the unassigned list until restored. Nothing is deleted.", confirmLabel: "Archive" })} loading={busy === "archive"}>Archive</Button>}
        {/* With an application, HR's decision is that application's status (HR Review). */}
        {!review.applications.length && candidate.status !== "Rejected" && <Button variant="secondary" icon={UserX} onClick={() => decide("reject", { title: "Reject this candidate?", message: "They have no job application. No email is sent.", confirmLabel: "Reject", tone: "danger" })} loading={busy === "reject"}>Reject</Button>}
        {!review.applications.length && candidate.status === "Rejected" && <Button variant="secondary" icon={RotateCcw} onClick={() => decide("reopen")} loading={busy === "reopen"}>Undo rejection</Button>}
      </section>
    </div>
  );
};

export default CandidateCvReview;
