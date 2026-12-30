import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowDownLeft, ArrowUpRight, History } from "lucide-react";
import { getCandidateCommunications } from "../api/recruitmentApi";
import StatusBadge from "./ui/StatusBadge";
import { Loading } from "./ui/Loader";
import { formatDateTime } from "../utils/userTime.js";

const errorOf = (error, fallback) => error?.response?.data?.message || error?.message || fallback;
const CHANNELS = { email: "Email", sms: "SMS (earlier)", whatsapp: "WhatsApp" };
const when = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : formatDateTime(date, { dateStyle: "medium", timeStyle: "short" });
};

// Everything sent to or received from this candidate (PDF §12), newest first. Statuses are
// the recorded ones: "Sent" means the provider accepted the message, not that it was read.
const CandidateCommunications = ({ candidateId }) => {
  const [state, setState] = useState({ loaded: false, items: [], error: "" });
  useEffect(() => {
    let current = true;
    getCandidateCommunications(candidateId)
      .then((response) => { if (current) setState({ loaded: true, items: response.data.data || [], error: "" }); })
      .catch((error) => { if (current) setState({ loaded: true, items: [], error: errorOf(error, "Communication history could not be loaded.") }); });
    return () => { current = false; };
  }, [candidateId]);

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" aria-label="Communication history">
      <h2 className="mb-3 flex items-center gap-2 text-base font-bold text-slate-800"><History size={17} className="text-teal-700" /> Communication history</h2>
      {!state.loaded && <Loading label="Loading messages…" />}
      {state.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
      {state.loaded && !state.error && !state.items.length && <p className="text-sm text-slate-500">No emails or messages with this candidate yet.</p>}
      <ul className="divide-y divide-slate-100">
        {state.items.map((item, index) => {
          const Icon = item.direction === "in" ? ArrowDownLeft : ArrowUpRight;
          const href = item.link ? `/recruitment/conversations/${item.link.kind === "received" ? "mail-inbox" : "mail-sent"}` : null;
          return (
            <li key={`${item.at}-${index}`} className="flex flex-wrap items-start gap-3 py-2 text-sm" data-testid="communication-item">
              <Icon size={15} className={`mt-0.5 shrink-0 ${item.direction === "in" ? "text-sky-600" : "text-teal-700"}`} aria-label={item.direction === "in" ? "Received" : "Sent"} />
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-slate-800">{item.type} <span className="text-xs font-normal text-slate-500">· {CHANNELS[item.channel] || item.channel}</span></p>
                {item.subject && (href ? <Link to={href} className="block truncate text-xs text-teal-700 hover:underline">{item.subject}</Link> : <p className="truncate text-xs text-slate-600">{item.subject}</p>)}
                {item.reason && <p className="text-xs text-amber-800">{item.reason}</p>}
              </div>
              <div className="flex flex-col items-end gap-1">
                <StatusBadge status={item.status} />
                <span className="text-[11px] text-slate-500">{when(item.at)}</span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
};

export default CandidateCommunications;
