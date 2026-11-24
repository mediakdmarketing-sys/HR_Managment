// One monthly work report: its month, file, dates and status, with whatever actions the viewer
// is given by the parent.
import { useState } from "react";
import { ChevronDown, ChevronUp, Download, FileText } from "lucide-react";
import { toast } from "../utils/toast";
import { dateText, periodLabel, saveBlob } from "../utils/workReports";
import WorkReportStatus from "./WorkReportStatus";

const DETAILS = [
  ["Summary", "summary"],
  ["Tasks Completed", "tasksCompleted"],
  ["Projects Worked On", "projectsWorkedOn"],
  ["Challenges Faced", "challengesFaced"],
  ["Goals for Next Month", "goalsNextMonth"],
];

// `title` names whose report it is where several employees' reports are listed together.
export default function WorkReportCard({ report, loadFile, note = "", title = "", children }) {
  const [expanded, setExpanded] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const submitted = dateText(report.submittedAt);

  const download = async (version, fileName) => {
    setDownloading(true);
    try {
      saveBlob((await loadFile(report.id, version)).data, fileName);
    } catch {
      toast.error("The file could not be downloaded.", { theme: "dark" });
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white" data-testid="work-report">
      <button type="button" onClick={() => setExpanded((value) => !value)} aria-expanded={expanded} className="flex w-full items-center justify-between gap-4 p-4 text-left transition hover:bg-slate-50">
        <div className="flex min-w-0 items-center gap-3">
          <FileText className="shrink-0 text-teal-600" size={18} aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-800">{[title, periodLabel(report.year, report.month)].filter(Boolean).join(" — ")}</p>
            <p className="truncate text-xs text-slate-500">
              {[submitted ? `Submitted ${submitted}` : "Not submitted yet", report.fileName, report.hoursWorked ? `${report.hoursWorked}h worked` : "", note].filter(Boolean).join(" · ")}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <WorkReportStatus status={report.status} />
          {expanded ? <ChevronUp size={16} className="text-slate-400" /> : <ChevronDown size={16} className="text-slate-400" />}
        </div>
      </button>

      {expanded && (
        <div className="space-y-4 border-t border-slate-100 p-4">
          {DETAILS.map(([label, key]) => (report[key] ? (
            <div key={key}>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
              <p className="whitespace-pre-wrap text-sm text-slate-700">{report[key]}</p>
            </div>
          ) : null))}

          {report.hasFile && (
            <button type="button" onClick={() => download(undefined, report.fileName)} disabled={downloading} className="inline-flex items-center gap-1.5 text-sm font-semibold text-teal-700 hover:text-teal-800 disabled:opacity-50">
              <Download size={14} aria-hidden="true" /> Download {report.fileName || "PDF"}
            </button>
          )}

          {report.previousVersions?.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Earlier versions</p>
              <ul className="space-y-1">
                {report.previousVersions.map((version, index) => (
                  <li key={version.replacedAt}>
                    <button type="button" onClick={() => download(index, version.fileName)} disabled={downloading} className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-teal-800 disabled:opacity-50">
                      <Download size={12} aria-hidden="true" /> {version.fileName || "PDF"} (replaced {dateText(version.replacedAt)})
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {report.reviewComments && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
              <p className="mb-1 text-xs font-semibold text-amber-700">Review comments</p>
              <p className="whitespace-pre-wrap text-sm text-amber-800">{report.reviewComments}</p>
              {report.reviewedBy && <p className="mt-1 text-xs text-amber-600">By {report.reviewedBy} · {dateText(report.reviewedAt)}</p>}
            </div>
          )}

          {children}
        </div>
      )}
    </div>
  );
}
