// The page behind an employee's private upload link: no HRMS account. It shows who and which month
// the link is for, takes one PDF and confirms it arrived.
import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { CheckCircle, FileText } from "lucide-react";
import { checkUploadLink, sendReport } from "../api/reportUploadApi";
import { dateText, periodLabel, readFileAsDataUrl, reportFileProblem } from "../utils/workReports";
import { Loading } from "../components/ui/Loader";

const DEAD_LINK = "This upload link is not valid or has expired. Please ask HR for a new one.";

// The token follows "#t=", a part of the address that browsers never send to a server.
const tokenFrom = (hash) => new URLSearchParams(hash.replace(/^#/, "")).get("t") || "";

export default function ReportUpload() {
  const token = tokenFrom(useLocation().hash);
  // The answer for one token; while the token differs, it is loading.
  const [result, setResult] = useState({ token: null, link: null, error: "" });
  const [file, setFile] = useState(null);
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState("");
  const [sending, setSending] = useState(false);
  const [receipt, setReceipt] = useState(null);

  useEffect(() => {
    if (!token) return undefined;
    let current = true;
    checkUploadLink(token)
      .then(({ data }) => current && setResult({ token, link: data.data, error: "" }))
      .catch((error) => current && setResult({ token, link: null, error: error.response?.data?.message || "The link could not be checked. Please try again." }));
    return () => { current = false; };
  }, [token]);

  const loading = Boolean(token) && result.token !== token;
  const link = token && !loading ? result.link : null;
  const error = token ? (loading ? "" : result.error) : DEAD_LINK;

  const choose = (event) => {
    const chosen = event.target.files?.[0] || null;
    const issue = chosen ? reportFileProblem(chosen) : "";
    setProblem(issue);
    setFile(issue ? null : chosen);
    if (issue) event.target.value = "";
  };

  const send = async (event) => {
    event.preventDefault();
    const issue = reportFileProblem(file);
    if (issue) return setProblem(issue);
    setSending(true);
    setProblem("");
    try {
      const { data } = await sendReport({ token, fileName: file.name, fileType: file.type, fileBase64: await readFileAsDataUrl(file), note });
      setReceipt(data.data);
    } catch (failure) {
      setProblem(failure.response?.data?.message || "Your report could not be sent. Check your connection and try again.");
    } finally {
      setSending(false);
    }
    return undefined;
  };

  const wanted = link && ["open", "correction"].includes(link.state);
  const period = link ? periodLabel(link.year, link.month) : "";

  return (
    <div className="app-bg flex min-h-screen items-center justify-center bg-slate-100 p-4 sm:p-6">
      <main className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl sm:p-8" data-testid="report-upload">
        <div className="flex items-center gap-2">
          <FileText className="shrink-0 text-teal-600" size={22} aria-hidden="true" />
          <h1 className="text-2xl font-bold text-slate-800">Monthly Work Report</h1>
        </div>

        {loading && <Loading variant="rows" label="Checking your link..." />}
        {error && <p className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800" role="alert">{error}</p>}

        {receipt ? (
          <div className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50 p-4" role="status">
            <p className="flex items-center gap-2 text-sm font-semibold text-emerald-800"><CheckCircle size={16} aria-hidden="true" /> Your report was received</p>
            <p className="mt-2 text-sm text-emerald-800">{receipt.employeeName}, {periodLabel(receipt.year, receipt.month)}</p>
            <p className="break-all text-sm text-emerald-700">{receipt.fileName} · {new Date(receipt.submittedAt).toLocaleString()}</p>
          </div>
        ) : link && (
          <>
            <p className="mt-4 text-sm text-slate-600"><strong className="text-slate-800">{link.employeeName}</strong> · report for <strong className="text-slate-800">{period}</strong></p>

            {link.state === "correction" && (
              <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
                <p className="font-semibold">A correction was requested</p>
                {link.reviewComments && <p className="mt-1 whitespace-pre-wrap">{link.reviewComments}</p>}
              </div>
            )}
            {link.state === "submitted" && (
              <p className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800" role="status">
                Your report for this month has already been submitted{dateText(link.submittedAt) ? ` (${dateText(link.submittedAt)})` : ""}. There is nothing more to do.
              </p>
            )}
            {link.state === "on_file" && (
              <p className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600" role="status">
                HR already has a report on file for this month. Please contact HR if it needs to change.
              </p>
            )}

            {wanted && (
              <form onSubmit={send} className="mt-5 space-y-4">
                <label className="block text-xs font-semibold text-slate-500">Your report (PDF, up to 5 MB)
                  <input type="file" accept="application/pdf,.pdf" onChange={choose} className="mt-1 block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-200 file:px-3 file:py-2 file:text-xs file:font-semibold" />
                </label>
                <label className="block text-xs font-semibold text-slate-500">Note for HR (optional)
                  <textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={5000} className="mt-1 min-h-20 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-teal-500" />
                </label>
                {problem && <p className="text-sm text-red-600" role="alert">{problem}</p>}
                <button type="submit" disabled={sending} className="w-full rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-800 disabled:opacity-50">
                  {sending ? "Sending..." : "Submit report"}
                </button>
                <p className="text-xs text-slate-500">This link is private and works until {dateText(link.expiresAt)}. Please do not forward it.</p>
              </form>
            )}
          </>
        )}
      </main>
    </div>
  );
}
