// HR's control of one employee's private leave link. The link itself is only ever in the employee's email.
import { useEffect, useState } from "react";
import { createLeaveLink, getLeaveLink, regenerateLeaveLink, revokeLeaveLink } from "../api/leavePortalApi";
import { toast } from "../utils/toast";
import { formatDateTime } from "../utils/userTime.js";
import { Loading } from "./ui/Loader";

const STATUS = {
  none: ["No link", "bg-slate-100 text-slate-700"],
  active: ["Active", "bg-emerald-100 text-emerald-800"],
  revoked: ["Revoked", "bg-red-100 text-red-800"],
  disabled: ["Disabled", "bg-amber-100 text-amber-800"],
  unsent: ["Made, not sent", "bg-amber-100 text-amber-800"],
};
const EVENTS = {
  link_created: "Link created", link_regenerated: "Link regenerated", link_revoked: "Link revoked", email_sent: "Link email sent", email_failed: "Email could not be sent",
  code_sent: "Code emailed", code_verified: "Code accepted", code_failed: "Wrong or expired code", request_submitted: "Leave requested", request_approved: "Leave approved", request_rejected: "Leave rejected",
};
const when = (value) => (value ? formatDateTime(value, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }, "en-GB") : "—");

function LeaveLinkSection({ employeeId }) {
  const [link, setLink] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    getLeaveLink(employeeId)
      .then(({ data }) => { if (active) setLink(data.data); })
      .catch((failure) => { if (active) setError(failure.response?.data?.message || "The leave link status could not be loaded."); });
    return () => { active = false; };
  }, [employeeId]);

  const run = async (work) => {
    setBusy(true);
    setError("");
    try {
      const { data } = await work(employeeId);
      setLink(data.data);
      if (data.data.message) (data.data.emailed ? toast.success : data.data.sendFailed ? toast.warn : toast.info)(data.data.message);
      else toast.success("The leave link no longer works.");
    } catch (failure) {
      setError(failure.response?.data?.message || "That did not work. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const [name, colour] = STATUS[link?.status] || STATUS.none;
  const label = link?.status === "disabled" && link.reason ? `${name}: ${link.reason}` : name;
  // A link can be made for anyone; it is only emailed to someone who can use it.
  const cannotSend = link && (!link.eligible ? link.reason : !link.email ? "No company email address" : "");
  return (
    <section className="rounded-3xl bg-white p-6 shadow-sm ring-1 ring-slate-200/70 sm:p-8" data-testid="leave-link" aria-label="Leave link">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-slate-800">Leave link</h2>
        {link && <span className={`rounded-full px-3 py-1 text-xs font-semibold ${colour}`} data-testid="leave-link-status">{label}</span>}
      </div>
      <p className="mt-1 text-sm text-slate-500">A private page where the employee requests leave. They confirm each visit with a code emailed to {link?.email || "their company address"}.</p>
      {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
      {!link && !error && <Loading label="Loading leave link…" />}
      {link && (
        <>
          <p className={`mt-3 text-sm font-semibold ${link.eligible ? "text-emerald-700" : "text-amber-700"}`} data-testid="leave-access">
            Portal access: {link.eligible ? "allowed" : `blocked (${link.reason})`}
          </p>
          <dl className="mt-3 grid gap-2 text-sm text-slate-600 sm:grid-cols-3">
            <div><dt className="font-semibold text-slate-700">Created</dt><dd>{when(link.createdAt)}</dd></div>
            <div><dt className="font-semibold text-slate-700">Last regenerated</dt><dd>{when(link.regeneratedAt)}</dd></div>
            <div><dt className="font-semibold text-slate-700">Revoked</dt><dd>{when(link.revokedAt)}</dd></div>
          </dl>
          <div className="mt-4 flex flex-wrap gap-2">
            {link.status === "none" ? (
              <button type="button" className="action-btn" disabled={busy} onClick={() => run(createLeaveLink)}>Create Leave Link</button>
            ) : (
              <button type="button" className="action-btn disabled:cursor-not-allowed disabled:opacity-50" disabled={busy || Boolean(cannotSend)} onClick={() => run(regenerateLeaveLink)}>Regenerate and Send</button>
            )}
            {["active", "disabled", "unsent"].includes(link.status) && (
              <button type="button" className="action-btn" disabled={busy} onClick={() => run(revokeLeaveLink)}>Revoke Link</button>
            )}
          </div>
          {cannotSend && <p className="mt-2 text-xs text-slate-500">No link can be emailed: {cannotSend}.</p>}
          {link.history?.length > 0 && (
            <details className="mt-4 text-sm text-slate-600">
              <summary className="cursor-pointer font-semibold text-slate-700">Activity</summary>
              <ul className="mt-2 space-y-1">
                {link.history.map((item, index) => <li key={`${item.at}-${index}`}>{when(item.at)} · {EVENTS[item.action] || item.action} · {item.actor}{item.reason ? ` · ${item.reason}` : ""}</li>)}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}

export default LeaveLinkSection;
