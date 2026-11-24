// HR: private upload links for one employee. A new link is shown once, to copy or email; older
// ones are listed by month and can be turned off.
import { useCallback, useEffect, useState } from "react";
import { Copy } from "lucide-react";
import { toast } from "../utils/toast";
import { confirmAction } from "../utils/confirm";
import { createUploadLink, getUploadLinks, revokeUploadLink } from "../api/workReportApi";
import { dateText, MONTHS, periodLabel } from "../utils/workReports";
import { userNow } from "../utils/userTime.js";
import { Loading } from "./ui/Loader";

const fieldClass = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-teal-500";
const STATE = { active: "bg-emerald-100 text-emerald-700", expired: "bg-slate-100 text-slate-500", revoked: "bg-slate-100 text-slate-500", blocked: "bg-amber-100 text-amber-800" };
const STATE_LABEL = { active: "Active", expired: "Expired", revoked: "Turned off", blocked: "Blocked after refused files" };
const failed = (error, fallback) => toast.error(error.response?.data?.message || fallback, { theme: "dark" });

export default function ReportUploadLinks({ employeeId }) {
  // Reports are usually asked for the month that has just ended.
  const [form, setForm] = useState(() => {
    const last = new Date(userNow().getFullYear(), userNow().getMonth() - 1, 1);
    return { month: last.getMonth() + 1, year: last.getFullYear(), days: 14, sendEmail: false };
  });
  const [links, setLinks] = useState([]);
  const [made, setMade] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [working, setWorking] = useState(false);
  const thisYear = userNow().getFullYear();
  const set = (key) => (event) => setForm((value) => ({ ...value, [key]: event.target.type === "checkbox" ? event.target.checked : Number(event.target.value) }));

  const load = useCallback(() => getUploadLinks(employeeId)
    .then(({ data }) => setLinks(Array.isArray(data?.data) ? data.data : []))
    .catch((error) => failed(error, "The upload links could not be loaded.")).finally(() => setLoaded(true)), [employeeId]);
  useEffect(() => { load(); }, [load]);

  const create = async (event) => {
    event.preventDefault();
    const existing = links.find((link) => link.state === "active" && link.month === form.month && link.year === form.year);
    if (existing && !(await confirmAction("The link made before for this month will stop working.", { title: "Make a new link?", confirmLabel: "Make new link" }))) return;
    setWorking(true);
    try {
      const { data } = await createUploadLink({ employeeId, ...form });
      setMade(data.data);
      await load();
    } catch (error) {
      failed(error, "The upload link could not be made.");
    } finally {
      setWorking(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(made.link);
      toast.success("Link copied.", { theme: "dark" });
    } catch {
      toast.error("Select the link and copy it.", { theme: "dark" });
    }
  };

  const turnOff = async (link) => {
    if (!(await confirmAction("The employee will no longer be able to use it.", { title: "Turn off this upload link?", confirmLabel: "Turn off", tone: "danger" }))) return;
    try {
      await revokeUploadLink(link.id);
      if (made?.id === link.id) setMade(null);
      await load();
    } catch (error) {
      failed(error, "The upload link could not be turned off.");
    }
  };

  return (
    <div className="space-y-4 rounded-2xl border border-teal-200 bg-teal-50/40 p-5" data-testid="upload-links">
      <div>
        <p className="text-sm font-semibold text-slate-800">Private upload link</p>
        <p className="mt-1 text-xs text-slate-500">The employee uploads one PDF for one month. No HRMS account is needed.</p>
      </div>
      <form onSubmit={create} className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <label className="block text-xs font-semibold text-slate-500">Report month
          <select value={form.month} onChange={set("month")} className={`mt-1 ${fieldClass}`}>
            {MONTHS.map((name, index) => <option key={name} value={index + 1}>{name}</option>)}
          </select>
        </label>
        <label className="block text-xs font-semibold text-slate-500">Report year
          <select value={form.year} onChange={set("year")} className={`mt-1 ${fieldClass}`}>
            {[thisYear, thisYear - 1].map((year) => <option key={year} value={year}>{year}</option>)}
          </select>
        </label>
        <label className="block text-xs font-semibold text-slate-500">Link lasts
          <select value={form.days} onChange={set("days")} className={`mt-1 ${fieldClass}`}>
            {[3, 7, 14, 30, 60].map((days) => <option key={days} value={days}>{days} days</option>)}
          </select>
        </label>
        <button type="submit" disabled={working} className="self-end rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-teal-800 disabled:opacity-50">
          {working ? "Making..." : "Make link"}
        </button>
        <label className="col-span-full flex items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" checked={form.sendEmail} onChange={set("sendEmail")} /> Email the link to the employee
        </label>
      </form>

      {made && (
        <div className="space-y-2 rounded-xl border border-emerald-200 bg-white p-3" role="status">
          <p className="text-sm font-semibold text-slate-800">{periodLabel(made.year, made.month)}: {made.message}</p>
          <div className="flex gap-2">
            <input readOnly aria-label="Upload link" value={made.link} onFocus={(event) => event.target.select()} className={`min-w-0 ${fieldClass}`} />
            <button type="button" onClick={copy} className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-teal-700 px-3 py-2 text-xs font-semibold text-teal-700 hover:bg-teal-50">
              <Copy size={12} aria-hidden="true" /> Copy
            </button>
          </div>
        </div>
      )}

      {!loaded && <Loading label="Loading upload links…" />}

      {links.length > 0 && (
        <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
          {links.map((link) => (
            <li key={link.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm" data-testid="upload-link">
              <div>
                <span className="font-semibold text-slate-800">{periodLabel(link.year, link.month)}</span>
                <span className="ml-2 text-xs text-slate-500">
                  {link.submittedAt ? `Report received ${dateText(link.submittedAt)}` : `Until ${dateText(link.expiresAt)}`}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATE[link.state]}`}>{STATE_LABEL[link.state]}</span>
                {link.state === "active" && (
                  <button type="button" onClick={() => turnOff(link)} className="rounded-lg bg-red-50 px-3 py-1 text-xs font-semibold text-red-600 hover:bg-red-100">Turn off</button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
