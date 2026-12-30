// The employee's own leave page, opened from the private link in their company email. It shows their
// name, their own requests and one form; nothing about pay or other people.
import { useEffect, useState } from "react";
import { CalendarDays } from "lucide-react";
import { getMyLeave, requestLeaveCode, sendMyLeave, verifyLeaveCode } from "../api/leavePortalApi";
import { Loading } from "../components/ui/Loader";

const SESSION_KEY = "leaveSession";
const tokenFromLink = () => new URLSearchParams(window.location.hash.slice(1)).get("t") || "";
const field = "mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-normal text-slate-700 outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100";
const primary = "w-full rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50";
const day = (value) => new Date(`${value}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const nextDay = (value) => new Date(Date.parse(`${value}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
const EMPTY = { type: "Personal Leave", startDate: "", endDate: "", reason: "" };
const messageOf = (failure, fallback) => failure.response?.data?.message || fallback;

export default function LeaveRequest() {
  const [token] = useState(tokenFromLink);
  const [session, setSession] = useState(() => sessionStorage.getItem(SESSION_KEY) || "");
  const [view, setView] = useState(null);
  const [sent, setSent] = useState("");
  const [code, setCode] = useState("");
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  const endSession = (message) => {
    sessionStorage.removeItem(SESSION_KEY);
    setSession("");
    setView(null);
    setSent("");
    setCode("");
    setError(message);
  };
  const refused = (failure, fallback) => (failure.response?.data?.code === "SESSION_ENDED" ? endSession(failure.response.data.message) : setError(messageOf(failure, fallback)));

  useEffect(() => {
    if (!session) return undefined;
    let active = true;
    getMyLeave(session)
      .then(({ data }) => { if (active) setView(data.data); })
      .catch((failure) => { if (active) refused(failure, "Your leave could not be loaded. Please try again."); });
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
    const { data } = await requestLeaveCode(token);
    setSent(data.data.message);
  }, "The code could not be requested. Check your connection and try again.");
  const verify = (event) => {
    event.preventDefault();
    run(async () => {
      const { data } = await verifyLeaveCode(token, code.trim());
      sessionStorage.setItem(SESSION_KEY, data.data.session);
      setSession(data.data.session);
    }, "The code could not be checked.");
  };
  const submit = (event) => {
    event.preventDefault();
    setDone("");
    run(async () => {
      const { data } = await sendMyLeave(session, form);
      setDone(`Request ${data.data.leaveNumber} was sent. It is waiting for approval.`);
      setForm(EMPTY);
      setView((await getMyLeave(session)).data.data);
    }, "Your request could not be sent.");
  };
  const change = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  return (
    <div className="app-bg flex min-h-screen items-start justify-center bg-slate-100 p-4 sm:p-6">
      <main className="w-full max-w-lg rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl sm:p-8" data-testid="leave-request">
        <div className="flex items-center gap-2">
          <CalendarDays className="shrink-0 text-teal-600" size={22} aria-hidden="true" />
          <h1 className="text-2xl font-bold text-slate-800">My leave</h1>
        </div>
        {error && <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800" role="alert">{error}</p>}

        {!session && !token && <p className="mt-6 text-sm text-slate-600">Open this page from the link in your company email. If you have no link, ask HR for one.</p>}
        {!session && token && (
          <div className="mt-6 space-y-4">
            <p className="text-sm text-slate-600">To check it is you, a one-time code is emailed to your company address.</p>
            {sent && <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-600" role="status">{sent}</p>}
            <button type="button" className={primary} disabled={busy} onClick={askForCode}>{sent ? "Send a new code" : "Email me a code"}</button>
            {sent && (
              <form onSubmit={verify} className="space-y-3">
                <label className="block text-sm font-semibold text-slate-700">6-digit code
                  <input className={field} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(event) => setCode(event.target.value)} />
                </label>
                <button type="submit" className={primary} disabled={busy || !/^\d{6}$/.test(code.trim())}>Continue</button>
              </form>
            )}
          </div>
        )}

        {session && !view && !error && <Loading variant="rows" label="Loading your leave…" />}
        {session && view && (
          <>
            <p className="mt-2 text-sm font-semibold text-slate-700">{view.name}</p>
            <ul className="mt-3 space-y-1 rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
              {view.types.map((type) => <li key={type.id}><strong>{type.name}:</strong> {type.description}</li>)}
            </ul>
            {done && <p className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800" role="status">{done}</p>}
            <form onSubmit={submit} className="mt-4 space-y-3">
              <h2 className="text-lg font-bold text-slate-800">Request leave</h2>
              <label className="block text-sm font-semibold text-slate-700">Type of leave
                <select className={field} value={form.type} onChange={change("type")}>
                  {view.types.map((type) => <option key={type.id} value={type.name}>{type.name}</option>)}
                </select>
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-sm font-semibold text-slate-700">First day
                  <input type="date" className={field} required min={nextDay(view.today)} max={view.lastWorkingDate || undefined} value={form.startDate} onChange={change("startDate")} />
                </label>
                <label className="block text-sm font-semibold text-slate-700">Last day
                  <input type="date" className={field} required min={form.startDate || nextDay(view.today)} max={view.lastWorkingDate || undefined} value={form.endDate} onChange={change("endDate")} />
                </label>
              </div>
              {view.lastWorkingDate && (
                <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-800" data-testid="last-working-date">
                  Your last working date is {day(view.lastWorkingDate)}. {view.lastWorkingDate <= view.today ? "No further leave can be requested." : "Leave cannot be requested after it."}
                </p>
              )}
              <label className="block text-sm font-semibold text-slate-700">Reason
                <textarea className={`${field} min-h-20`} required maxLength={2000} value={form.reason} onChange={change("reason")} />
              </label>
              <button type="submit" className={primary} disabled={busy || Boolean(view.lastWorkingDate && view.lastWorkingDate <= view.today)}>{busy ? "Sending…" : "Send request"}</button>
            </form>
            <h2 className="mt-6 text-lg font-bold text-slate-800">My requests</h2>
            {!view.requests.length && <p className="mt-2 text-sm text-slate-500">You have no leave requests yet.</p>}
            <ul className="mt-2 divide-y divide-slate-100">
              {view.requests.map((item) => (
                <li key={`${item.leaveNumber}-${item.startDate}`} className="flex items-start justify-between gap-3 py-2 text-sm" data-testid="my-leave">
                  <span className="text-slate-700">
                    <span className="block font-semibold">{item.type}</span>
                    {day(item.startDate)}{item.endDate !== item.startDate ? ` to ${day(item.endDate)}` : ""} · {item.days} day(s){item.leaveNumber ? ` · ${item.leaveNumber}` : ""}
                  </span>
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${item.status === "Approved" ? "bg-emerald-100 text-emerald-800" : item.status === "Rejected" ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-800"}`}>{item.status}</span>
                </li>
              ))}
            </ul>
            <button type="button" className="mt-4 text-sm font-semibold text-slate-500 underline" onClick={() => endSession("You have left your leave page.")}>Sign out</button>
          </>
        )}
      </main>
    </div>
  );
}
