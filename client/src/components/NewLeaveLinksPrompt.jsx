// Tells HR when employees have no leave link yet, and creates and emails the links only when HR agrees.
// A small card in the corner that never blocks the page; a failed check is silently skipped.
import { useCallback, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { Mail, X } from "lucide-react";
import { createAllLeaveLinks, listLeaveLinks } from "../api/leavePortalApi";
import { confirmAction } from "../utils/confirm";
import { toast } from "../utils/toast";
import Button from "./ui/Button";

const LATER = "leaveLinks.later";
const NAMES_SHOWN = 8;
// Allowed to use the leave page, with an address, and never sent a link. Revoked links stay off.
const waiting = (row) => row.eligible && row.email && (row.status === "none" || row.status === "unsent");
const putOff = () => new Set(JSON.parse(sessionStorage.getItem(LATER) || "[]"));

export default function NewLeaveLinksPrompt() {
  const { pathname } = useLocation();
  const [people, setPeople] = useState([]);
  const [busy, setBusy] = useState(false);

  const check = useCallback(() => {
    listLeaveLinks()
      .then(({ data }) => {
        const found = (data.data || []).filter(waiting);
        const later = putOff();
        // "Later" lasts until someone new is waiting.
        setPeople(found.some((row) => !later.has(row.employeeId)) ? found : []);
      })
      .catch(() => {});
  }, []);

  // Checked on opening, on returning to the dashboard or employee pages, and after an add or import.
  const area = pathname === "/dashboard" || pathname.startsWith("/employees") ? pathname : "";
  useEffect(() => { check(); }, [check, area]);
  useEffect(() => {
    window.addEventListener("employees:changed", check);
    return () => window.removeEventListener("employees:changed", check);
  }, [check]);

  if (!people.length) return null;
  const count = people.length;
  const noun = count === 1 ? "employee has" : "employees have";

  const later = () => {
    sessionStorage.setItem(LATER, JSON.stringify(people.map((row) => row.employeeId)));
    setPeople([]);
  };

  const send = async () => {
    const names = people.slice(0, NAMES_SHOWN).map((row) => row.name || row.email).join(", ");
    const more = count > NAMES_SHOWN ? ` and ${count - NAMES_SHOWN} more` : "";
    const agreed = await confirmAction(
      `A leave link will be emailed now to: ${names}${more}.`,
      { title: `Email ${count} leave ${count === 1 ? "link" : "links"}?`, confirmLabel: "Create and send" },
    );
    if (!agreed) return;
    setBusy(true);
    try {
      const { sent, failed } = (await createAllLeaveLinks()).data.data;
      (failed ? toast.warn : toast.success)(`Leave links: ${sent} emailed, ${failed} failed.`);
      // Anything that failed stays on the Leave page to retry; the card does not nag again now.
      later();
    } catch (failure) {
      toast.error(failure.response?.data?.message || "The leave links could not be sent. Try again.");
      check();
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside role="status" className="fixed right-4 top-24 z-40 w-[min(22rem,calc(100vw-2rem))] rounded-2xl border border-teal-200 bg-white p-4 shadow-xl" data-testid="new-leave-links">
      <div className="flex items-start gap-3">
        <Mail className="mt-0.5 shrink-0 text-teal-600" size={18} aria-hidden="true" />
        <div className="min-w-0 flex-1 space-y-3">
          <p className="text-sm text-slate-700">{count} {noun} no leave link yet. Create the {count === 1 ? "link and email it" : "links and email them"}?</p>
          <div className="flex gap-2">
            <Button onClick={send} loading={busy}>Create and send</Button>
            <button type="button" onClick={later} disabled={busy} className="rounded-lg px-3 text-sm font-semibold text-slate-500 hover:text-slate-700">Later</button>
          </div>
        </div>
        <button type="button" onClick={later} disabled={busy} aria-label="Dismiss" className="rounded-lg p-1 text-slate-400 hover:text-slate-700">
          <X size={16} />
        </button>
      </div>
    </aside>
  );
}
