import { useId, useState } from "react";
import { Link } from "react-router-dom";
import { UserPlus } from "lucide-react";
import { createRecruitmentRow, uploadCandidateCv } from "../api/recruitmentApi";
import { CV_ACCEPT, cvFileProblem, readFileAsBase64 } from "../utils/cvUpload";
import Button from "./ui/Button";

const inputClass = "w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm";
const errorOf = (error, fallback) => error?.response?.data?.message || error?.message || fallback;
const EMPTY = { name: "", email: "", phone: "", jobId: "" };

/**
 * Add a candidate, optionally for an open job and with a CV. Saved in order: candidate, then
 * application, then CV. A later step failing never loses an earlier one: the candidate is kept
 * and the message says what still needs doing. Without a job the candidate is listed under
 * Unassigned Candidates.
 */
const AddCandidateForm = ({ jobs = [], onCreated }) => {
  const fileId = useId();
  const [form, setForm] = useState(EMPTY);
  const [file, setFile] = useState(null);
  const [fileError, setFileError] = useState("");
  const [progress, setProgress] = useState(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState(null); // { tone, text, candidateId }
  const openJobs = jobs.filter((job) => (job.status || "Open") === "Open");
  const set = (key) => (event) => setForm((value) => ({ ...value, [key]: event.target.value }));

  const chooseFile = (event) => {
    const chosen = event.target.files?.[0] || null;
    const problem = chosen ? cvFileProblem(chosen) : "";
    setFile(problem ? null : chosen);
    setFileError(problem || "");
  };

  const submit = async (event) => {
    event.preventDefault();
    if (!form.name.trim()) return setOutcome({ tone: "error", text: "Enter the candidate's name." });
    if (form.email && !/^[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]{2,}$/.test(form.email.trim())) {
      return setOutcome({ tone: "error", text: "Enter a valid email address or leave it empty." });
    }
    // Without an email address or a phone number the candidate cannot be contacted (QA B-12). A CV is
    // accepted instead, because contact details are read from it and can be checked afterwards.
    if (!form.email.trim() && !form.phone.trim() && !file) {
      return setOutcome({ tone: "error", text: "Enter an email address or a phone number, or attach a CV, so the candidate can be contacted." });
    }
    setBusy(true);
    setOutcome(null);
    let candidate;
    try {
      candidate = (await createRecruitmentRow("recruitmentCandidates", {
        name: form.name.trim(), email: form.email.trim(), phone: form.phone.trim(), status: "New", source: "Manual",
      })).data.data;
    } catch (error) {
      setBusy(false);
      return setOutcome({ tone: "error", text: `The candidate was not added: ${errorOf(error, "please try again")}` });
    }
    const notes = [];
    let applicationId = null;
    if (form.jobId) {
      try {
        applicationId = (await createRecruitmentRow("recruitmentApplications", { candidateId: candidate.id, jobId: form.jobId, status: "Pending", source: "Manual" })).data.data.id;
      } catch (error) {
        notes.push(`the application was not created (${errorOf(error, "error")}); assign the job from the candidate's page`);
      }
    }
    if (file) {
      try {
        setProgress(0);
        const base64 = await readFileAsBase64(file);
        const result = (await uploadCandidateCv({ fileName: file.name, contentType: file.type || "application/octet-stream", base64, candidateId: candidate.id, applicationId }, setProgress)).data.data;
        if (result.extractionMessage) notes.push(result.extractionMessage);
      } catch (error) {
        notes.push(`the CV was not uploaded (${errorOf(error, "upload failed")}); add it from the candidate's page`);
      } finally { setProgress(null); }
    }
    setBusy(false);
    setForm(EMPTY);
    setFile(null);
    event.target.reset?.();
    const job = openJobs.find((item) => item.id === form.jobId);
    setOutcome({
      tone: notes.length ? "warning" : "success",
      candidateId: candidate.id,
      text: `${candidate.name} was added${applicationId && job ? ` for ${job.title}` : form.jobId ? "" : " without a job (listed under Unassigned Candidates)"}${notes.length ? `, but ${notes.join("; ")}.` : "."}`,
    });
    onCreated?.(candidate);
    return undefined;
  };

  const tone = { error: "bg-red-50 text-red-700", warning: "bg-amber-50 text-amber-800", success: "bg-emerald-50 text-emerald-800" };
  return (
    <form className="space-y-3" onSubmit={submit} aria-label="Add candidate" noValidate>
      <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-500">Name</span>
        <input value={form.name} onChange={set("name")} maxLength={120} className={inputClass} required />
      </label>
      <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-500">Email (optional)</span>
        <input type="email" value={form.email} onChange={set("email")} maxLength={200} className={inputClass} />
      </label>
      <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-500">Phone (optional)</span>
        <input value={form.phone} onChange={set("phone")} maxLength={40} className={inputClass} />
      </label>
      <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-500">Job (optional)</span>
        <select value={form.jobId} onChange={set("jobId")} className={inputClass}>
          <option value="">No job yet (unassigned)</option>
          {openJobs.map((job) => <option key={job.id} value={job.id}>{job.title}</option>)}
        </select>
      </label>
      <div>
        <label htmlFor={fileId} className="mb-1 block text-xs font-semibold text-slate-500">CV (optional: PDF, DOC or DOCX, up to 5 MB)</label>
        <input id={fileId} type="file" accept={CV_ACCEPT} onChange={chooseFile} className="max-w-full text-sm text-slate-700 file:mr-2 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm file:font-semibold" />
        {fileError && <p role="alert" className="mt-1 text-xs text-red-700">{fileError}</p>}
      </div>
      {progress !== null && (
        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-label="CV upload progress" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full bg-teal-600 transition-all" style={{ width: `${progress}%` }} />
        </div>
      )}
      <Button type="submit" icon={UserPlus} loading={busy} disabled={busy || !form.name.trim() || Boolean(fileError)}>Add candidate</Button>
      {outcome && (
        <p role={outcome.tone === "error" ? "alert" : "status"} data-testid="add-candidate-outcome" className={`rounded-lg p-3 text-xs ${tone[outcome.tone]}`}>
          {outcome.text}{" "}
          {outcome.candidateId && <Link to={`/recruitment/candidates/${encodeURIComponent(outcome.candidateId)}`} className="font-semibold underline">Open candidate</Link>}
        </p>
      )}
    </form>
  );
};

export default AddCandidateForm;
