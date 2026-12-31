import { formatDuration } from "../../utils/duration";
import { OFFICIAL_TIME_ZONE, timeZoneLabel } from "../../utils/officialTime";
import { workbuddyState } from "../../utils/workbuddyState";

export function WorkbuddyTag({ record }) {
  const state = workbuddyState(record);
  if (!state) return null;
  const tone = state === "HR adjusted" ? "bg-amber-50 text-amber-800 ring-amber-200" : "bg-teal-50 text-teal-800 ring-teal-200";
  return <span data-testid="workbuddy-tag" className={`ml-2 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${tone}`}>{state}</span>;
}

const time = (instant) => (instant ? new Date(instant).toLocaleTimeString("en-US", { timeZone: OFFICIAL_TIME_ZONE, hour: "numeric", minute: "2-digit" }) : "not yet");

// What WorkBuddy last sent for the day, unchanged, beside the values HRMS uses.
export default function WorkbuddyOriginal({ record }) {
  const sent = record?.workbuddy;
  if (!sent) return null;
  return (
    <section data-testid="workbuddy-original" className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700">
      <h3 className="font-semibold text-slate-800">Sent by WorkBuddy<WorkbuddyTag record={record} /></h3>
      <p className="mt-1">
        Clock In {time(sent.clockIn)} · Clock Out {time(sent.clockOut)} ({timeZoneLabel(OFFICIAL_TIME_ZONE)}) · Worked {formatDuration(sent.workedSeconds)} · Break {formatDuration(sent.breakSeconds)}
        {sent.overtimeSeconds > 0 && ` · Overtime ${formatDuration(sent.overtimeSeconds)} (${sent.overtimeStatus}, not paid automatically)`}
      </p>
      {workbuddyState(record) === "HR adjusted" && <p className="mt-1 font-medium text-amber-800">The values above are HR's. A later send from WorkBuddy does not change them.</p>}
    </section>
  );
}
