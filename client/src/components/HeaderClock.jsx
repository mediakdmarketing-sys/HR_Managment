// The clock at the top of every page: the time in the zone this user chose. Pressing it says what the
// clock is for and lets the user switch between the two office zones.
import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Clock3 } from "lucide-react";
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

export default function HeaderClock() {
  const selected = useUserZone();
  const now = useNow();
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const trigger = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const outside = (event) => { if (!root.current?.contains(event.target)) setOpen(false); };
    const escape = (event) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  if (!selected) return null;
  const short = text(format(selected, "short-time", { hour: "numeric", minute: "2-digit" }, now));

  return (
    <div ref={root}>
      <button
        ref={trigger}
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-label={`${PLACES[selected]} time ${short}. About this clock`}
        title="The time the HRMS is showing you. Press to learn more or change it."
        data-testid="header-clock"
        className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-left shadow-sm transition hover:border-teal-200 hover:bg-teal-50"
      >
        <Clock3 size={18} aria-hidden="true" className="shrink-0 text-teal-700" />
        <span className="leading-tight">
          <span className="block text-sm font-bold tabular-nums text-slate-800">{short}</span>
          <span className="block text-[11px] font-medium text-slate-500">{PLACES[selected]} time</span>
        </span>
        <ChevronDown size={14} aria-hidden="true" className="shrink-0 text-slate-400" />
      </button>
      {open && (
        <section aria-label="Office clocks" data-testid="office-clocks" className="absolute right-6 top-full w-80 max-w-[calc(100%-3rem)] rounded-2xl border border-slate-200 bg-white p-4 shadow-xl">
          <h2 className="text-sm font-bold text-slate-800">Which time should the HRMS show you?</h2>
          <p className="mt-1 text-xs text-slate-500">Dates and times on your screens follow the clock you choose here.</p>
          <div role="radiogroup" aria-label="Show the HRMS in" className="mt-3 grid gap-2">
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
                  className={`flex items-center justify-between gap-3 rounded-xl border-2 px-3 py-2.5 text-left transition ${active ? "border-teal-600" : "border-slate-200 hover:border-teal-200"}`}
                >
                  <span className="min-w-0">
                    <span className="flex items-center gap-1 text-sm font-bold text-slate-800">
                      {PLACES[id]}
                      {active && <Check size={14} aria-hidden="true" className="text-teal-700" />}
                    </span>
                    <span className="block text-xs text-slate-500" data-testid="clock-date">{text(format(id, "date", { weekday: "short", day: "numeric", month: "short", year: "numeric" }, now))}</span>
                    <span className="block whitespace-nowrap text-[11px] text-slate-500">{abbreviationOf(id, now)} · {offsetOf(id, now)}</span>
                  </span>
                  <span className="shrink-0 text-base font-bold tabular-nums text-slate-800" data-testid="clock-time">{text(format(id, "time", { hour: "numeric", minute: "2-digit", second: "2-digit" }, now))}</span>
                </button>
              );
            })}
          </div>
          <p className="mt-3 rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-600">This changes only what you see. Attendance, leave and pay always follow New York working days, and nobody else&apos;s screen changes.</p>
        </section>
      )}
    </div>
  );
}
