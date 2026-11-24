// The two office clocks. Selecting one makes it this user's time zone for the whole HRMS.
import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { saveUserZone } from "../utils/saveUserZone";
import { DISPLAY_TIME_ZONES, useUserZone } from "../utils/userTime";

const PLACES = { "Asia/Colombo": "Sri Lanka", "America/New_York": "New York" };

const formatters = new Map();
const format = (zone, key, options, now) => {
  const id = `${zone}|${key}`;
  if (!formatters.has(id)) formatters.set(id, new Intl.DateTimeFormat("en-US", { timeZone: zone, ...options }));
  return formatters.get(id).formatToParts(now);
};
const text = (parts) => parts.map((part) => part.value).join("");
const zonePart = (zone, style, now) => format(zone, style, { timeZoneName: style }, now).find((part) => part.type === "timeZoneName")?.value || "";

// "UTC-04:00", and the local abbreviation (EDT or EST; Sri Lanka Standard Time has none in browsers).
const offsetOf = (zone, now) => zonePart(zone, "longOffset", now).replace("GMT", "UTC");
const abbreviationOf = (zone, now) => (zone === "Asia/Colombo" ? "SLST" : zonePart(zone, "short", now));

const useNow = () => {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
};

export default function DashboardClocks() {
  const selected = useUserZone();
  const now = useNow();
  return (
    <section aria-label="Office clocks" data-testid="office-clocks">
      <div role="radiogroup" aria-label="Show the HRMS in" className="grid gap-3 sm:grid-cols-2">
        {DISPLAY_TIME_ZONES.map(({ id }) => {
          const active = id === selected;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => saveUserZone(id)}
              data-testid={`clock-${id}`}
              className={`flex items-center justify-between gap-3 rounded-2xl border-2 bg-white px-5 py-4 text-left shadow-sm transition ${active ? "border-teal-600" : "border-transparent ring-1 ring-slate-200/70 hover:border-teal-200"}`}
            >
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-800">
                  {PLACES[id]}
                  {active && <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-700"><Check size={11} aria-hidden="true" /> Your time zone</span>}
                </span>
                <span className="mt-1 block text-xs text-slate-500" data-testid="clock-date">{text(format(id, "date", { weekday: "short", day: "numeric", month: "short", year: "numeric" }, now))}</span>
                <span className="block break-words text-xs text-slate-500">{id} · <span className="whitespace-nowrap">{abbreviationOf(id, now)} · {offsetOf(id, now)}</span></span>
              </span>
              <span className="shrink-0 text-xl font-bold tabular-nums text-slate-800 sm:text-2xl" data-testid="clock-time">{text(format(id, "time", { hour: "numeric", minute: "2-digit", second: "2-digit" }, now))}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
