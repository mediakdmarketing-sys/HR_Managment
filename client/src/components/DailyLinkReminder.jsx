// Once a day (Sri Lanka date), reminds HR to prepare the interview call links. A small card in the
// corner: it never blocks the page, and a failed check is silently skipped.
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Link2, X } from "lucide-react";
import { getDailyLinkReminder, markDailyLinkReminder } from "../api/recruitmentApi";

// The server marks the reminder per Sri Lanka date, so this follows it rather than the user's zone.
const colomboDate = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo" }).format(new Date());
const SETTINGS = "/settings/interview-scheduling";

export default function DailyLinkReminder() {
  const { pathname } = useLocation();
  const [reminder, setReminder] = useState(null);
  const checked = useRef("");

  // Asked again only when the date changes, so moving between pages costs nothing.
  useEffect(() => {
    const today = colomboDate();
    if (checked.current === today) return;
    checked.current = today;
    getDailyLinkReminder()
      .then(async (response) => {
        const data = response.data?.data;
        if (!data?.show) return;
        if ((await markDailyLinkReminder()).data?.data?.first) setReminder(data);
      })
      .catch(() => {});
  }, [pathname]);

  if (!reminder) return null;
  const counts = Object.entries(reminder.counts || {});
  const none = counts.every(([, count]) => !count);
  return (
    <aside role="status" className="fixed bottom-4 right-4 z-40 w-[min(22rem,calc(100vw-2rem))] rounded-2xl border border-amber-200 bg-white p-4 shadow-xl" data-testid="daily-link-reminder">
      <div className="flex items-start gap-3">
        <Link2 className="mt-0.5 shrink-0 text-amber-600" size={18} aria-hidden="true" />
        <div className="min-w-0 flex-1 space-y-2">
          <p className="text-sm text-slate-700">Please check your Interview Scheduling Settings and add or verify today&apos;s Zoom and WhatsApp interview call links before starting automatic interview scheduling.</p>
          <p className="text-xs font-semibold text-slate-600">
            {none ? "No links are saved yet. Add them before scheduling." : counts.map(([platform, count]) => `${platform}: ${count || "none"}`).join(" · ")}
          </p>
          {!none && !reminder.ready && <p className="text-xs text-amber-700">There is no link for automatic bookings ({reminder.autoPlatform}).</p>}
          <Link to={SETTINGS} onClick={() => setReminder(null)} className="inline-block text-sm font-semibold text-teal-700 hover:underline">Open Interview Scheduling Settings</Link>
        </div>
        <button type="button" onClick={() => setReminder(null)} aria-label="Dismiss reminder" className="rounded-lg p-1 text-slate-400 hover:text-slate-700">
          <X size={16} />
        </button>
      </div>
    </aside>
  );
}
