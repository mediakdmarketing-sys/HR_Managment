import { useState } from "react";
import { MessageCircle } from "lucide-react";
import { toast } from "../utils/toast";
import { setCandidateWhatsappConsent } from "../api/recruitmentApi";
import Button from "./ui/Button";
import { confirmAction } from "../utils/confirm";
import { formatDateTime } from "../utils/userTime.js";

const CONSENT_SOURCES =["Application form", "Email reply", "Phone call", "In person", "WhatsApp message", "Other"];
const when = (value) => {
  const date = new Date(value || "");
  return Number.isFinite(date.getTime()) ? formatDateTime(date) : "";
};

// The candidate's WhatsApp consent. No WhatsApp message is ever sent without "granted".
const WhatsappConsent = ({ candidate, onChanged }) => {
  const consent = candidate?.whatsappConsent || null;
  const [source, setSource] = useState("Application form");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const save = async (granted) => {
    if (!granted && !(await confirmAction("No further WhatsApp messages will be sent.", { title: "Record that the candidate withdrew WhatsApp consent?", confirmLabel: "Record withdrawal", tone: "danger" }))) return;
    setBusy(true);
    try {
      await setCandidateWhatsappConsent(candidate.id, { granted, source: granted ? source : undefined, note });
      toast.success(granted ? "WhatsApp consent recorded" : "WhatsApp consent withdrawn", { theme: "dark" });
      setNote("");
      onChanged?.();
    } catch (error) {
      toast.error(error.response?.data?.message || "Consent could not be saved.", { theme: "dark" });
    } finally { setBusy(false); }
  };

  return (
    <div className="space-y-3 text-sm" data-testid="whatsapp-consent">
      <p className="flex flex-wrap items-center gap-2">
        <MessageCircle size={15} className="text-teal-700" />
        <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${consent?.status === "granted" ? "chip-green" : consent?.status === "withdrawn" ? "chip-rose" : "chip-slate"}`}>
          {consent?.status === "granted" ? "Consent given" : consent?.status === "withdrawn" ? "Consent withdrawn" : "No consent recorded"}
        </span>
        {consent?.status === "granted" && <span className="text-xs text-slate-500">{when(consent.grantedAt)} · {consent.source}</span>}
        {consent?.status === "withdrawn" && <span className="text-xs text-slate-500">Withdrawn {when(consent.withdrawnAt)}</span>}
      </p>
      {consent?.status !== "granted" && (
        <p className="alert alert-info text-xs">WhatsApp messages are not sent to this candidate until consent is recorded here.</p>
      )}
      {consent?.status !== "granted" ? (
        <div className="flex flex-wrap items-end gap-2">
          <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-500">How consent was given</span>
            <select value={source} onChange={(event) => setSource(event.target.value)} className="rounded-xl border border-slate-200 px-2 py-1.5 text-sm">
              {CONSENT_SOURCES.map((value) => <option key={value}>{value}</option>)}
            </select>
          </label>
          <label className="block min-w-40 flex-1"><span className="mb-1 block text-xs font-semibold text-slate-500">Note (optional)</span>
            <input value={note} onChange={(event) => setNote(event.target.value)} maxLength={300} className="w-full rounded-xl border border-slate-200 px-2 py-1.5 text-sm" />
          </label>
          <Button size="sm" onClick={() => save(true)} loading={busy}>Record consent</Button>
        </div>
      ) : (
        <Button size="sm" variant="danger" onClick={() => save(false)} loading={busy}>Withdraw consent</Button>
      )}
      <p className="text-[11px] text-slate-500">Only record consent the candidate actually gave. A candidate replying STOP on WhatsApp withdraws it automatically.</p>
    </div>
  );
};

export default WhatsappConsent;
