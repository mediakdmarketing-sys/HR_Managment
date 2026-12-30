import { useEffect, useRef, useState } from "react";
import { MessageSquare, StickyNote } from "lucide-react";
import { createRecruitmentRow } from "../api/recruitmentApi";
import { chatTime, describeChatEntry, orderChat } from "../utils/candidateChat";
import Button from "./ui/Button";
import StatusBadge from "./ui/StatusBadge";
import { formatDateTime } from "../utils/userTime.js";

const errorOf = (error, fallback) => error?.response?.data?.message || error?.message || fallback;
const TONES = { Sent: "amber", Delivered: "green", Failed: "red", Received: "teal" };
const when = (value) => {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? formatDateTime(date, { dateStyle: "medium", timeStyle: "short" }) : "";
};

/**
 * Candidate notes: internal HR notes about a candidate. They are never sent to the candidate.
 * (Text messaging by SMS was removed; messages from before that are kept and shown as history.)
 */
const CandidateChat = ({ candidate, messages = [], onChanged }) => {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState({ tone: "", text: "" });
  const endRef = useRef(null);
  const ordered = orderChat(messages);
  useEffect(() => { endRef.current?.scrollIntoView?.({ block: "nearest" }); }, [ordered.length]);

  const saveNote = async () => {
    // Pressing Enter again while a note is saving must not save it twice.
    if (busy) return;
    setBusy("note");
    try {
      await createRecruitmentRow("recruitmentMessages", { candidateId: candidate.id, message: draft.trim(), sender: "HR", type: "note", isRead: true });
      setDraft("");
      setNotice({ tone: "", text: "" });
      onChanged?.();
    } catch (error) {
      setNotice({ tone: "error", text: errorOf(error, "The note could not be saved.") });
    } finally { setBusy(""); }
  };

  const tone = { error: "bg-red-50 text-red-700", success: "bg-emerald-50 text-emerald-800" }[notice.tone] || "";
  return (
    <div className="space-y-3" data-testid="candidate-chat">
      <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
        Internal notes are only visible to HR and are never sent to the candidate.
      </div>
      <div className="max-h-[60vh] space-y-3 overflow-y-auto pr-1">
        {ordered.map((message) => {
          const entry = describeChatEntry(message);
          const styles = entry.kind === "note"
            ? "ml-auto border border-dashed border-amber-300 bg-amber-50 text-slate-800"
            : "bg-white text-slate-800 ring-1 ring-slate-200";
          return (
            <div key={message.id} className={`max-w-[85%] rounded-2xl p-3 text-sm ${styles}`} data-testid="chat-entry" data-kind={entry.kind}>
              <p className="mb-1 flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-slate-600">
                {entry.kind === "note" ? <StickyNote size={12} aria-hidden="true" /> : <MessageSquare size={12} aria-hidden="true" />}
                {entry.label}
                {entry.status && <StatusBadge tone={TONES[entry.status] || "slate"}>{entry.status}</StatusBadge>}
              </p>
              <p className="whitespace-pre-wrap break-words">{message.message || message.content || ""}</p>
              <p className="mt-1 text-[11px] text-slate-500">{when(chatTime(message))}</p>
            </div>
          );
        })}
        {!ordered.length && <p className="text-sm text-slate-500">No notes yet.</p>}
        <div ref={endRef} />
      </div>
      {notice.text && <p role={notice.tone === "error" ? "alert" : "status"} className={`rounded-lg p-3 text-xs ${tone}`}>{notice.text}</p>}
      <form onSubmit={(event) => { event.preventDefault(); if (draft.trim()) saveNote(); }} className="flex flex-wrap gap-2">
        <label className="min-w-0 flex-1"><span className="sr-only">Internal note</span>
          <textarea value={draft} onChange={(event) => setDraft(event.target.value)} rows={2} maxLength={1000} placeholder="Write an internal note about this candidate…" className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
        </label>
        <div className="flex flex-col gap-2">
          <Button type="submit" variant="secondary" icon={StickyNote} disabled={!draft.trim() || Boolean(busy)} loading={busy === "note"}>Save internal note</Button>
        </div>
      </form>
    </div>
  );
};

export default CandidateChat;
