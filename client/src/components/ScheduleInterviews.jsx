// Interview scheduling: the automatic dashboard first; scheduling a chosen time by hand is
// still available. Both create the same interview records.
import { useState } from "react";
import { Link } from "react-router-dom";
import { Settings2 } from "lucide-react";
import InterviewScheduler from "./InterviewScheduler";
import AutoInterviewScheduler from "./AutoInterviewScheduler";
import { getRole } from "../utils/auth";

const WAYS = [["auto", "Automatic scheduling"], ["manual", "Choose a time"]];

export default function ScheduleInterviews({ onScheduled }) {
  const [way, setWay] = useState("auto");
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="How to schedule" className="inline-flex flex-wrap rounded-xl bg-slate-100 p-1">
          {WAYS.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={way === id} onClick={() => setWay(id)}
              className={`rounded-lg px-3 py-1.5 text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 ${way === id ? "bg-white text-teal-800 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}>
              {label}
            </button>
          ))}
        </div>
        {getRole() === "HR" && (
          <Link to="/settings/interview-scheduling" data-testid="scheduling-settings-button"
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-transparent bg-teal-700 px-3.5 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-teal-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 focus-visible:ring-offset-1">
            <Settings2 size={15} aria-hidden="true" />Interview Scheduling Settings
          </Link>
        )}
      </div>
      {way === "manual" ? <InterviewScheduler onScheduled={onScheduled} /> : <AutoInterviewScheduler onScheduled={onScheduled} />}
    </div>
  );
}
