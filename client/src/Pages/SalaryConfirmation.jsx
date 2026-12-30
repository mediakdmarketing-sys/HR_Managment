// The employee's own salary statement, opened from the private link in their company email. They see only
// their statement, and confirm it or report an issue. Answering changes no payroll or attendance.
import { useEffect, useState } from "react";
import { ReceiptText } from "lucide-react";
import { answerStatement, getMyStatement, requestSalaryCode, verifySalaryCode } from "../api/salaryConfirmationApi";
import SalaryStatement from "../components/payroll/SalaryStatement";
import { Loading } from "../components/ui/Loader";

const SESSION_KEY = "salarySession";
const tokenFromLink = () => new URLSearchParams(window.location.hash.slice(1)).get("t") || "";
const field = "mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-normal text-slate-700 outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100";
const primary = "rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50";
const secondary = "rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50";

export default function SalaryConfirmation() {
  const [token] = useState(tokenFromLink);
  const [session, setSession] = useState(() => sessionStorage.getItem(SESSION_KEY) || "");
  const [view, setView] = useState(null);
  const [sent, setSent] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [disputing, setDisputing] = useState(false);
  const [comment, setComment] = useState("");

  const endSession = (message) => {
    sessionStorage.removeItem(SESSION_KEY);
    setSession("");
    setView(null);
    setSent("");
    setCode("");
    setError(message);
  };
  const refused = (failure, fallback) => (failure.response?.data?.code === "SESSION_ENDED" ? endSession(failure.response.data.message) : setError(failure.response?.data?.message || fallback));

  useEffect(() => {
    if (!session) return undefined;
    let active = true;
    getMyStatement(session)
      .then(({ data }) => { if (active) setView(data.data); })
      .catch((failure) => { if (active) refused(failure, "Your statement could not be loaded. Please try again."); });
    return () => { active = false; };
    // Loaded once for each session.
  }, [session]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (work, fallback) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (failure) {
      refused(failure, fallback);
    } finally {
      setBusy(false);
    }
  };
  const askForCode = () => run(async () => {
    const { data } = await requestSalaryCode(token);
    setSent(data.data.message);
  }, "The code could not be requested. Check your connection and try again.");
  const verify = (event) => {
    event.preventDefault();
    run(async () => {
      const { data } = await verifySalaryCode(token, code.trim());
      sessionStorage.setItem(SESSION_KEY, data.data.session);
      setSession(data.data.session);
    }, "The code could not be checked.");
  };
  const answer = (decision) => run(async () => {
    await answerStatement(session, { decision, comment });
    setDisputing(false);
    setView((await getMyStatement(session)).data.data);
  }, "Your answer could not be sent.");

  return (
    <div className="app-bg flex min-h-screen items-start justify-center bg-slate-100 p-3 sm:p-6">
      <main className={`w-full rounded-3xl border border-slate-200 bg-white p-5 shadow-2xl sm:p-8 ${view ? "max-w-4xl" : "max-w-lg"}`} data-testid="salary-confirmation">
        <div className="flex items-center gap-2">
          <ReceiptText className="shrink-0 text-teal-600" size={22} aria-hidden="true" />
          <h1 className="text-2xl font-bold text-slate-800">My salary statement</h1>
        </div>
        {error && <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800" role="alert">{error}</p>}

        {!session && !token && <p className="mt-6 text-sm text-slate-600">Open this page from the link in your company email. If you have no link, ask HR for one.</p>}
        {!session && token && (
          <div className="mt-6 space-y-4">
            <p className="text-sm text-slate-600">To check it is you, a one-time code is emailed to your company address.</p>
            {sent && <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-600" role="status">{sent}</p>}
            <button type="button" className={`${primary} w-full`} disabled={busy} onClick={askForCode}>{sent ? "Send a new code" : "Email me a code"}</button>
            {sent && (
              <form onSubmit={verify} className="space-y-3">
                <label className="block text-sm font-semibold text-slate-700">6-digit code
                  <input className={field} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(event) => setCode(event.target.value)} />
                </label>
                <button type="submit" className={`${primary} w-full`} disabled={busy || !/^\d{6}$/.test(code.trim())}>Continue</button>
              </form>
            )}
          </div>
        )}

        {session && !view && !error && <Loading variant="rows" label="Loading your statement…" />}
        {session && view && (
          <div className="mt-5 space-y-5">
            <SalaryStatement statement={view.statement} />
            {view.response && (
              <p className={`rounded-xl p-3 text-sm ${view.response.decision === "dispute" ? "bg-amber-50 text-amber-900" : "bg-emerald-50 text-emerald-800"}`} role="status">
                {view.response.decision === "dispute" ? `You reported an issue. HR will look into it. Your note: ${view.response.comment}` : "You confirmed that these details are correct."}
              </p>
            )}
            {view.resolution && <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-700"><strong>HR&apos;s reply:</strong> {view.resolution.note}</p>}
            {view.outdated && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">HR has changed this payroll since the statement was sent. A new statement will follow.</p>}
            {view.canRespond && (
              <div className="rounded-xl border border-slate-200 p-4">
                <p className="text-sm text-slate-600">Check the days and figures above, then choose one.</p>
                {disputing ? (
                  <form className="mt-3 space-y-3" onSubmit={(event) => { event.preventDefault(); answer("dispute"); }}>
                    <label className="block text-sm font-semibold text-slate-700">What is wrong?
                      <textarea className={`${field} min-h-24`} autoFocus required minLength={5} maxLength={2000} value={comment} onChange={(event) => setComment(event.target.value)} placeholder="For example: the date, and what it should be" />
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <button type="submit" className={primary} disabled={busy || comment.trim().length < 5}>Send issue to HR</button>
                      <button type="button" className={secondary} disabled={busy} onClick={() => setDisputing(false)}>Back</button>
                    </div>
                  </form>
                ) : (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" className={primary} disabled={busy} onClick={() => answer("confirm")}>Confirm – details are correct</button>
                    <button type="button" className={secondary} disabled={busy} onClick={() => setDisputing(true)}>Report an issue / Dispute</button>
                  </div>
                )}
              </div>
            )}
            <button type="button" className="text-sm font-semibold text-slate-500 underline" onClick={() => endSession("You have left your salary statement.")}>Sign out</button>
          </div>
        )}
      </main>
    </div>
  );
}
