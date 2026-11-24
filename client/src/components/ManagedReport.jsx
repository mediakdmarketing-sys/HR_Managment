// One report with what management may do with it: review, correct, submit or delete a draft.
import { useState } from "react";
import { CheckCircle, Edit2, Send, Trash2 } from "lucide-react";
import { toast } from "../utils/toast";
import {
  updateWorkReport,
  submitWorkReport,
  reviewWorkReport,
  deleteWorkReport,
  downloadWorkReport,
} from "../api/workReportApi";
import { confirmAction } from "../utils/confirm";
import { EDITABLE_STATUSES, statusLabel } from "../utils/workReports";
import WorkReportCard from "./WorkReportCard";
import WorkReportForm from "./WorkReportForm";

const actionClass = "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition";
const failed = (err, fallback) => toast.error(err.response?.data?.message || fallback, { theme: "dark" });

export default function ManagedReport({ report, onRefresh, title = "", children }) {
  const [reviewing, setReviewing] = useState(false);
  // No decision is pre-selected: one stray click must not approve a report (QA W-1).
  const [reviewStatus, setReviewStatus] = useState("");
  const [reviewComments, setReviewComments] = useState("");
  const [editing, setEditing] = useState(false);
  // An employee's own words are never rewritten. After a correction is requested, HR may still put
  // the corrected PDF on file for them.
  const own = report.source === "employee";
  const editable = EDITABLE_STATUSES.includes(report.status);
  const awaiting = ["Submitted", "Under Review"].includes(report.status);

  const run = async (work, done, fallback) => {
    try {
      await work();
      toast.success(done, { theme: "dark" });
      onRefresh();
    } catch (err) {
      failed(err, fallback);
    }
  };

  const submit = async () => {
    if (!(await confirmAction("It can be reviewed once it is submitted.", { title: "Submit this report for review?", confirmLabel: "Submit" }))) return;
    await run(() => submitWorkReport(report.id), "Report submitted.", "Failed to submit.");
  };
  const remove = async () => {
    if (!(await confirmAction("This cannot be undone.", { title: "Delete this draft report?", confirmLabel: "Delete draft", tone: "danger" }))) return;
    await run(() => deleteWorkReport(report.id), "Report deleted.", "Failed to delete.");
  };
  const needsReason = ["Rejected", "Needs Revision"].includes(reviewStatus);
  const reasonMissing = needsReason && !reviewComments.trim();
  const review = (status) => run(async () => {
    await reviewWorkReport(report.id, { status, reviewComments });
    setReviewing(false);
  }, `Report marked as ${statusLabel(status)}.`, "Review failed.");

  return (
    <WorkReportCard report={report} loadFile={downloadWorkReport} title={title} note={own ? "From the employee" : "Added by HR"}>
      {children}
      <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
        {editable && (
          <>
            <button type="button" onClick={() => setEditing((x) => !x)} className={`${actionClass} bg-slate-100 text-slate-700 hover:bg-slate-200`}>
              <Edit2 size={12} /> {editing ? "Cancel Edit" : own ? "Upload corrected PDF" : "Edit Report"}
            </button>
            <button type="button" onClick={submit} className={`${actionClass} bg-teal-700 text-white hover:bg-teal-800`}>
              <Send size={12} /> Submit for Review
            </button>
            {report.status === "Draft" && (
              <button type="button" onClick={remove} className={`${actionClass} bg-red-50 text-red-600 hover:bg-red-100`}>
                <Trash2 size={12} /> Delete Draft
              </button>
            )}
          </>
        )}
        {awaiting && (
          <button type="button" onClick={() => setReviewing((x) => !x)} className={`${actionClass} bg-blue-50 text-blue-700 hover:bg-blue-100`}>
            <CheckCircle size={12} /> Review / Approve
          </button>
        )}
        {report.status === "Rejected" && (
          <button type="button" onClick={() => review("Needs Revision")} className={`${actionClass} bg-slate-100 text-slate-700 hover:bg-slate-200`}>
            Reopen for correction
          </button>
        )}
      </div>

      {editing && (
        <WorkReportForm
          report={report}
          fileOnly={own}
          saveLabel="Save Changes"
          onCancel={() => setEditing(false)}
          onSave={async (payload) => {
            await updateWorkReport(report.id, payload);
            toast.success("Work report updated.", { theme: "dark" });
            setEditing(false);
            onRefresh();
          }}
        />
      )}

      {reviewing && (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <p className="text-sm font-semibold text-slate-700">Management review</p>
          <select aria-label="Review decision" value={reviewStatus} onChange={(e) => setReviewStatus(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-teal-500">
            <option value="" disabled>Choose a decision…</option>
            <option value="Under Review">Mark as Under Review</option>
            <option value="Approved">Approve</option>
            <option value="Needs Revision">Request corrections</option>
            <option value="Rejected">Reject</option>
          </select>
          <textarea aria-label="Review comments" value={reviewComments} onChange={(e) => setReviewComments(e.target.value)} maxLength={2000} placeholder={needsReason ? "Required: tell the employee why or what to correct..." : "Optional comments for the employee..."} required={needsReason} aria-required={needsReason} className="min-h-20 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-teal-500" />
          <div className="flex gap-2">
            <button type="button" onClick={() => review(reviewStatus)} disabled={!reviewStatus || reasonMissing} className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white transition hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-50">Confirm Review</button>
            {reasonMissing && <p role="status" className="self-center text-xs text-amber-800">Write a reason first.</p>}
            <button type="button" onClick={() => setReviewing(false)} className="rounded-lg bg-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-300">Cancel</button>
          </div>
        </div>
      )}
    </WorkReportCard>
  );
}
