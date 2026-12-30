// Every employee's leave link in one place, and the first roll-out that makes one for each of them.
// Making a link and being allowed to use the leave page are separate, so both are shown.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { createAllLeaveLinks, listLeaveLinks } from "../api/leavePortalApi";
import { confirmAction } from "../utils/confirm";
import { toast } from "../utils/toast";
import { usePagination } from "../utils/usePagination";
import Button from "./ui/Button";
import { Loading } from "./ui/Loader";
import Pagination from "./ui/Pagination";

const STATUS = {
  none: ["No link", "bg-slate-100 text-slate-700"],
  active: ["Sent", "bg-emerald-100 text-emerald-800"],
  unsent: ["Made, not sent", "bg-amber-100 text-amber-800"],
  disabled: ["Disabled", "bg-amber-100 text-amber-800"],
  revoked: ["Revoked", "bg-red-100 text-red-800"],
};
const OUTCOME = { sent: "Emailed", made: "Made, not emailed", skipped: "Skipped", failed: "Failed" };

export default function LeaveLinksPanel() {
  const [rows, setRows] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const pages = usePagination(rows || [], { storageKey: "leave.links" });

  useEffect(() => {
    let active = true;
    listLeaveLinks()
      .then(({ data }) => { if (active) { setRows(data.data); setError(""); } })
      .catch((failure) => { if (active) setError(failure.response?.data?.message || "The leave links could not be loaded."); });
    return () => { active = false; };
  }, [version]);

  const generate = async () => {
    const without = rows.filter((row) => row.status === "none" || row.status === "unsent").length;
    const agreed = await confirmAction(
      `A link is made for every employee record that has none, including inactive and archived ones. It is emailed straight away to each person who is allowed to use the leave page. ${without} record(s) have no sent link.`,
      { title: "Generate leave links?", confirmLabel: "Generate and send" },
    );
    if (!agreed) return;
    setBusy(true);
    setError("");
    try {
      const { data } = await createAllLeaveLinks();
      setResult(data.data);
      (data.data.failed ? toast.warn : toast.success)(`Leave links: ${data.data.sent} emailed, ${data.data.made} made only, ${data.data.failed} failed.`);
    } catch (failure) {
      setError(failure.response?.data?.message || "The links could not be generated. Refresh to see which were made, then try again.");
    } finally {
      setBusy(false);
      setVersion((current) => current + 1);
    }
  };

  const outcomes = new Map((result?.rows || []).map((row) => [row.employeeId, row]));

  return (
    <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/70 sm:p-6" data-testid="leave-links">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-800">Leave links</h2>
          <p className="mt-1 text-sm text-slate-500">A link alone gives no access: status and last working date are checked on every visit.</p>
        </div>
        <Button onClick={generate} loading={busy} disabled={!rows?.length}>Generate links for all employees</Button>
      </div>

      {error && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-red-50 p-3 text-sm text-red-700" role="alert">
          <span>{error}</span>
          <button type="button" className="font-semibold underline" onClick={() => setVersion((current) => current + 1)}>Retry</button>
        </div>
      )}
      {result && (
        <p className="mt-4 rounded-xl bg-slate-50 p-3 text-sm text-slate-700" role="status" data-testid="leave-links-summary">
          Last run, {result.total} record(s): {result.sent} emailed, {result.made} made but not emailed, {result.skipped} skipped, {result.failed} failed.
        </p>
      )}
      {!rows && !error && <p className="mt-4 text-sm text-slate-500" role="status"><Loading label="Loading leave links..." /></p>}
      {rows && !rows.length && <p className="mt-4 text-sm text-slate-500">There are no employee records yet.</p>}
      {Boolean(rows?.length) && (
        <>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-3">Employee</th>
                  <th className="px-3 py-3">Portal access</th>
                  <th className="px-3 py-3">Link</th>
                  {result && <th className="px-3 py-3">Last run</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pages.pageItems.map((row) => {
                  const [label, colour] = STATUS[row.status] || STATUS.none;
                  const outcome = outcomes.get(row.employeeId);
                  return (
                    <tr key={row.employeeId} data-testid="leave-link-row">
                      <td className="px-3 py-3">
                        <Link className="font-semibold text-slate-800 hover:text-teal-700 hover:underline" to={`/employees/${encodeURIComponent(row.employeeId)}`}>{row.name || row.employeeId}</Link>
                        <span className="block break-all text-xs text-slate-500">{row.employeeId}{row.email ? ` · ${row.email}` : " · no email"}</span>
                      </td>
                      <td className="px-3 py-3">
                        <span className={row.eligible ? "font-semibold text-emerald-700" : "font-semibold text-amber-700"}>{row.eligible ? "Allowed" : `Blocked: ${row.reason}`}</span>
                      </td>
                      <td className="px-3 py-3"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${colour}`}>{label}</span></td>
                      {result && (
                        <td className="px-3 py-3 text-slate-600">
                          {outcome ? <><span className={`font-semibold ${outcome.outcome === "failed" ? "text-red-700" : "text-slate-700"}`}>{OUTCOME[outcome.outcome]}</span><span className="block text-xs text-slate-500">{outcome.message}</span></> : "—"}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination pagination={pages} noun="employees" className="!px-0" />
        </>
      )}
    </section>
  );
}
