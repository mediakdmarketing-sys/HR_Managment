import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  Forward,
  Link2,
  PenSquare,
  UserPlus,
  Download,
  Eye,
  Inbox,
  Mail,
  MailOpen,
  Paperclip,
  RefreshCw,
  Reply,
  RotateCcw,
  Search,
  Send,
  Trash2,
} from "lucide-react";
import { toast } from "../utils/toast";
import Button from "./ui/Button";
import StatusBadge from "./ui/StatusBadge";
import Pagination from "./ui/Pagination";
import { usePagination } from "../utils/usePagination";
import { useSessionState } from "../utils/useSessionState";
import {
  composeMail,
  forwardMail,
  getEmailSyncStatus,
  getMailConversation,
  getRecruitmentRows,
  linkMailToCandidate,
  linkMailToJob,
  getRecruitmentAttachmentUrl,
  listMailbox,
  moveMailToTrash,
  replyToMail,
  restoreMail,
  setMailRead,
  triggerEmailSync,
  triggerMailboxSync,
} from "../api/recruitmentApi";
import { getMailboxes } from "../api/mailboxApi";
import {
  canReply,
  emptyMessage,
  filtersForBox,
  formatFileSize,
  formatMailDate,
  formatMailDateTime,
  MAIL_BOXES,
  mailBadge,
  mailCounterparty,
  mailFromLine,
  mailToLine,
  replyRecipient,
  replySubject,
  summariseMailboxCheck,
  conversationMessages,
} from "../utils/mailbox";
import MailboxSyncStatus from "./MailboxSyncStatus";
import { confirmAction } from "../utils/confirm";
import { Loading } from "./ui/Loader";

const BADGE_TONES = {
  red: "bg-red-50 text-red-700 ring-red-200",
  amber: "bg-amber-50 text-amber-800 ring-amber-200",
  green: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  teal: "bg-teal-50 text-teal-700 ring-teal-200",
  slate: "bg-slate-100 text-slate-700 ring-slate-300",
};

const errorMessage = (error, fallback) => error?.response?.data?.message || error?.message || fallback;
const SOURCE_OPTIONS = ["Indeed", "LinkedIn", "Direct Email", "Website", "Other/Unknown"];

const Badge = ({ badge }) => badge ? (
  <span className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${BADGE_TONES[badge.tone]}`}>
    {badge.label}
  </span>
) : null;

const AttachmentList = ({ attachments, onOpen }) => {
  if (!attachments?.length) return null;
  return (
    <div className="mt-4 border-t border-slate-200 pt-3">
      <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-600">
        <Paperclip size={14} /> {attachments.length} attachment{attachments.length === 1 ? "" : "s"}
      </p>
      <ul className="grid gap-2 sm:grid-cols-2">
        {attachments.map((attachment, index) => (
          <li key={`${attachment.fileName}-${index}`} className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-slate-800" title={attachment.fileName}>{attachment.fileName}</p>
              <p className="text-xs text-slate-500">
                {formatFileSize(attachment.size)}
                {!attachment.stored && ` · ${attachment.note || "Not stored"}`}
              </p>
            </div>
            {attachment.stored && (
              <div className="flex shrink-0 gap-1">
                {attachment.fileName.toLowerCase().endsWith(".pdf") && (
                  <button type="button" onClick={() => onOpen(attachment, "preview")} title="Preview" aria-label={`Preview ${attachment.fileName}`} className="rounded-lg p-1.5 text-teal-700 hover:bg-teal-50">
                    <Eye size={16} />
                  </button>
                )}
                <button type="button" onClick={() => onOpen(attachment, "download")} title="Download" aria-label={`Download ${attachment.fileName}`} className="rounded-lg p-1.5 text-teal-700 hover:bg-teal-50">
                  <Download size={16} />
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
};

// A short label in a list row: long job or candidate names are cut with "…" (full text on hover
// and in the opened email).
const RowChip = ({ tone, children, title }) => (
  <span title={title} className={`inline-block max-w-[min(17rem,100%)] truncate rounded-md px-1.5 py-0.5 text-[11px] font-medium ${tone}`}>{children}</span>
);

// One message of a conversation. Incoming (received) and outgoing (sent) messages differ in
// colour and label; the newest is marked "Latest". Collapsed messages show a one-line summary.
const ThreadMessage = ({ item, open, onToggle, subject, onOpenAttachment }) => {
  const { mail, latest, selected, incoming } = item;
  const tone = incoming ? "border-l-sky-400" : "border-l-teal-500";
  const header = (
    <header className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0 space-y-0.5 text-sm">
        <p className="flex flex-wrap items-center gap-2">
          <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${incoming ? "bg-sky-50 text-sky-800" : "bg-teal-50 text-teal-800"}`}>{incoming ? "Received" : "Sent"}</span>
          {latest && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-900" data-testid="latest-message">Latest</span>}
        </p>
        <p className="truncate font-semibold text-slate-800"><span className="font-normal text-slate-500">From: </span>{mailFromLine(mail)}</p>
        <p className="truncate text-slate-700"><span className="text-slate-500">To: </span>{mailToLine(mail)}</p>
        {mail.subject && mail.subject !== subject && <p className="truncate text-slate-700"><span className="text-slate-500">Subject: </span>{mail.subject}</p>}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <time className="text-xs text-slate-500" dateTime={mail.date || undefined}>{formatMailDateTime(mail.date)}</time>
        <Badge badge={mailBadge(mail)} />
      </div>
    </header>
  );
  if (!open) {
    return (
      <article data-testid="thread-message" data-collapsed="true" className={`rounded-2xl border border-l-4 border-slate-200 ${tone} bg-white shadow-sm`}>
        <button type="button" onClick={onToggle} aria-expanded="false" className="w-full p-4 text-left hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500">
          {header}
          <p className="mt-2 truncate text-xs text-slate-500">{String(mail.body || "").replace(/\s+/g, " ").slice(0, 160) || "(No message text)"}{mail.attachments?.length ? ` · ${mail.attachments.length} attachment${mail.attachments.length === 1 ? "" : "s"}` : ""}</p>
        </button>
      </article>
    );
  }
  return (
    <article
      data-testid="thread-message"
      data-latest={latest ? "true" : undefined}
      className={`rounded-2xl border border-l-4 bg-white p-4 shadow-sm ${tone} ${latest || selected ? "border-teal-300 ring-1 ring-teal-200" : "border-slate-200"}`}
    >
      {header}
      {!latest && <button type="button" onClick={onToggle} aria-expanded="true" className="mt-1 text-xs font-semibold text-slate-500 hover:underline">Collapse</button>}
    {mail.simulated && (
      <p className="mt-3 rounded-lg bg-slate-100 px-3 py-2 text-xs font-medium text-slate-700">
        Simulated: this message was recorded for testing and was not delivered to anyone.
      </p>
    )}
    {mail.status === "Failed" && (
      <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
        Delivery failed: {mail.error || "the email provider rejected this message."}
      </p>
    )}
    {mail.kind === "received" && mail.processingNote && (
      <p className={`mt-3 break-words rounded-lg px-3 py-2 text-xs ${["Failed", "Needs Review"].includes(mail.processingStatus) ? "bg-amber-50 text-amber-800" : "bg-slate-100 text-slate-700"}`}>{mail.processingNote}</p>
    )}
    {mail.recipients?.length > 0 && (
      <ul className="mt-3 space-y-1 text-xs">
        {mail.recipients.map((recipient, index) => (
          <li key={`${recipient.email}-${index}`} className="flex justify-between gap-3 rounded-lg bg-slate-50 px-3 py-1.5">
            <span className="truncate text-slate-700">{recipient.email}</span>
            <span className={recipient.status === "Failed" ? "text-red-700" : "text-slate-600"}>{recipient.status}</span>
          </li>
        ))}
      </ul>
    )}
    <div className="mt-4 whitespace-pre-wrap break-words text-sm leading-6 text-slate-700">{mail.body || "(No message text)"}</div>
    <AttachmentList attachments={mail.attachments} onOpen={onOpenAttachment} />
  </article>
  );
};

// Inbox / Sent / Trash for the recruitment mailbox. `initialBox` comes from the route; the
// page remounts this component (key) when the route changes.
const RecruitmentMailInbox = ({ initialBox = "inbox" }) => {
  const [box, setBox] = useState(initialBox);
  // Search, filter and order are kept for this tab, so they are still there after visiting a
  // candidate and coming Back.
  const [searchInput, setSearchInput] = useSessionState(`mail.${initialBox}.search`, "");
  const [search, setSearch] = useState(searchInput.trim());
  const [filter, setFilter] = useSessionState(`mail.${initialBox}.filter`, "all");
  const [mailboxId, setMailboxId] = useSessionState(`mail.${initialBox}.mailbox`, "all");
  const [source, setSource] = useSessionState(`mail.${initialBox}.source`, "all");
  const [sort, setSort] = useSessionState(`mail.${initialBox}.sort`, "newest");
  const [refreshCount, setRefreshCount] = useState(0);
  // The list for the query in `key`; while `key` differs from the current query, it is loading.
  const [result, setResult] = useState({ key: null, items: [], error: "" });
  const [selected, setSelected] = useState(null); // { kind, id }
  const [conversation, setConversation] = useState(null);
  const [opening, setOpening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [replyBody, setReplyBody] = useState("");
  const [simulateOnly, setSimulateOnly] = useState(false);
  const [confirmTrash, setConfirmTrash] = useState(false);
  const [compose, setCompose] = useState(null); // { candidateId, to, subject, body, simulate }
  const [forward, setForward] = useState(null); // { to, note, simulate }
  const [expanded, setExpanded] = useState({}); // message key -> open (overrides the default)
  const [candidates, setCandidates] = useState(null);
  const [linkCandidateId, setLinkCandidateId] = useState("");
  const listScroll = useRef(0);
  const showLatest = useRef(false);
  const [openJobs, setOpenJobs] = useState(null);
  const [linkJobId, setLinkJobId] = useState("");
  const [boxes, setBoxes] = useState([]);
  const [syncStatus, setSyncStatus] = useState(null);

  const mailboxLabel = (id) => boxes.find((box) => box.id === id)?.label || id;

  useEffect(() => {
    getMailboxes()
      .then((response) => setBoxes(response.data?.data || []))
      .catch(() => setBoxes([]));
  }, []);

  const loadSyncStatus = useCallback(() => {
    getEmailSyncStatus()
      .then((response) => setSyncStatus(response.data?.data || null))
      .catch(() => setSyncStatus(null));
  }, []);
  useEffect(() => { loadSyncStatus(); }, [loadSyncStatus]);

  const startLinking = async () => {
    if (openJobs) return;
    try {
      const response = await getRecruitmentRows("recruitmentJobs");
      setOpenJobs((response.data.data || []).filter((job) => job.status === "Open"));
    } catch (error) {
      toast.error(errorMessage(error, "Jobs could not be loaded."), { theme: "dark" });
    }
  };

  const linkToJob = async () => {
    if (!message || !linkJobId) return;
    setBusy(true);
    try {
      const response = await linkMailToJob(message.id, linkJobId);
      const result = response.data.data;
      toast.success(result.applicationCreated
        ? "Application created and linked to the job."
        : "Linked to the candidate's existing application for this job.", { theme: "dark" });
      setLinkJobId("");
      await openMail(message);
      await load();
    } catch (error) {
      toast.error(errorMessage(error, "The email could not be linked."), { theme: "dark" });
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const queryKey = JSON.stringify({ box, search, filter, sort, mailboxId, source, refreshCount });
  useEffect(() => {
    let current = true;
    listMailbox({ box, search, filter, sort, mailboxId: mailboxId === "all" ? "" : mailboxId, source: source === "all" ? "" : source })
      .then((response) => {
        if (current) setResult({ key: queryKey, items: response.data.data || [], error: "" });
      })
      .catch((error) => {
        if (current) setResult({ key: queryKey, items: [], error: errorMessage(error, "Could not load emails.") });
      });
    return () => { current = false; };
  }, [queryKey, box, search, filter, sort, mailboxId, source]);

  const loading = result.key !== queryKey;
  const items = result.items;
  const pagination = usePagination(items, { resetKey: JSON.stringify([box, search, filter, sort, mailboxId, source]), storageKey: "mail" });
  const [lastOpened, setLastOpened] = useState("");
  const loadError = loading ? "" : result.error;
  const load = useCallback(() => setRefreshCount((count) => count + 1), []);

  const changeBox = (next) => {
    setBox(next);
    setFilter("all");
    setSelected(null);
    setConversation(null);
    setComposerOpen(false);
  };

  const updateItem = (kind, id, changes) =>
    setResult((current) => ({
      ...current,
      items: current.items.map((item) => (item.kind === kind && item.id === id ? { ...item, ...changes } : item)),
    }));

  const openMail = async (item) => {
    if (!selected) listScroll.current = contentScroller()?.scrollTop || 0;
    setSelected({ kind: item.kind, id: item.id });
    setLastOpened(`${item.kind}-${item.id}`);
    setForward(null);
    setComposerOpen(false);
    setReplyBody("");
    setOpening(true);
    try {
      const response = await getMailConversation(item.kind, item.id);
      setExpanded({});
      setConversation(response.data.data);
      showLatest.current = true;
      if (item.kind === "received" && !item.isRead && !item.deletedAt) {
        // Opening an email marks it read, like any mail client.
        updateItem(item.kind, item.id, { isRead: true });
        setMailRead(item.kind, item.id, true).catch(() => updateItem(item.kind, item.id, { isRead: false }));
      }
    } catch (error) {
      setConversation(null);
      toast.error(errorMessage(error, "Could not open this email."), { theme: "dark" });
    } finally {
      setOpening(false);
    }
  };

  const message = conversation?.message;

  // Show the newest message first thing (older ones are collapsed above it). Done after the
  // conversation is on screen: scrolling earlier can find nothing to scroll to.
  useEffect(() => {
    if (!showLatest.current || !conversation) return;
    showLatest.current = false;
    document.querySelector('[data-latest="true"]')?.scrollIntoView?.({ block: "start", behavior: "smooth" });
  }, [conversation]);

  const toggleRead = async () => {
    if (!message) return;
    const next = !(items.find((item) => item.kind === message.kind && item.id === message.id)?.isRead ?? message.isRead);
    setBusy(true);
    try {
      await setMailRead(message.kind, message.id, next);
      updateItem(message.kind, message.id, { isRead: next });
      setConversation((current) => current && { ...current, message: { ...current.message, isRead: next } });
      toast.success(next ? "Marked as read" : "Marked as unread", { theme: "dark" });
    } catch (error) {
      toast.error(errorMessage(error, "Could not update this email."), { theme: "dark" });
    } finally {
      setBusy(false);
    }
  };

  const trashOrRestore = async () => {
    if (!message) return;
    setBusy(true);
    try {
      if (message.deletedAt) {
        await restoreMail(message.kind, message.id);
        toast.success("Email restored", { theme: "dark" });
      } else {
        await moveMailToTrash(message.kind, message.id);
        toast.success("Email moved to Trash. You can restore it from Trash.", { theme: "dark" });
      }
      setConfirmTrash(false);
      setSelected(null);
      setConversation(null);
      await load();
    } catch (error) {
      toast.error(errorMessage(error, "Could not update this email."), { theme: "dark" });
    } finally {
      setBusy(false);
    }
  };

  const sendReply = async (event) => {
    event.preventDefault();
    if (!message || !replyBody.trim()) return;
    const recipient = replyRecipient(message);
    if (!simulateOnly && !(await confirmAction("This emails a real person.", { title: `Send this reply to ${recipient}?`, confirmLabel: "Send reply" }))) return;
    setBusy(true);
    try {
      const response = await replyToMail(message.kind, message.id, replyBody.trim(), simulateOnly);
      const result = response.data.data;
      if (result.status === "Simulated") {
        toast.info("Recorded as simulated. Nothing was sent.", { theme: "dark" });
      } else {
        toast.success(`Reply sent to ${recipient}`, { theme: "dark" });
      }
      setComposerOpen(false);
      setReplyBody("");
      await openMail(message);
      await load();
    } catch (error) {
      const failed = error?.response?.status === 502;
      toast.error(failed
        ? "The email provider rejected the reply. It is listed in Sent as Failed."
        : errorMessage(error, "Could not send the reply."), { theme: "dark" });
      if (failed) await load();
    } finally {
      setBusy(false);
    }
  };

  const openAttachment = async (attachment, mode) => {
    // Open the window first so pop-up blockers allow it, then point it at the signed link.
    const opened = window.open("", "_blank");
    if (opened) opened.opener = null;
    try {
      const response = await getRecruitmentAttachmentUrl(attachment.attachmentId, mode);
      if (opened) opened.location.href = response.data.data.url;
      else window.location.assign(response.data.data.url);
    } catch (error) {
      opened?.close();
      toast.error(errorMessage(error, "Could not open the attachment."), { theme: "dark" });
    }
  };

  // Checks the selected mailbox (or every mailbox you may open when "All mailboxes" is selected)
  // and reports what the check really did, including any error, never a bare "done".
  const sync = async () => {
    setSyncing(true);
    try {
      const response = mailboxId === "all" ? await triggerEmailSync() : await triggerMailboxSync(mailboxId);
      const summary = summariseMailboxCheck(response.data?.data || {}, mailboxLabel);
      if (summary.ok) toast.success(summary.text, { theme: "dark" });
      else toast.error(summary.text, { theme: "dark" });
      loadSyncStatus();
      await load();
    } catch (error) {
      toast.error(errorMessage(error, "Mailbox sync failed."), { theme: "dark" });
    } finally {
      setSyncing(false);
    }
  };

  // ---- compose, forward, link to candidate ----
  const loadCandidates = async () => {
    if (candidates) return;
    try {
      const response = await getRecruitmentRows("recruitmentCandidates");
      setCandidates((response.data.data || []).sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""))));
    } catch (error) {
      toast.error(errorMessage(error, "Candidates could not be loaded."), { theme: "dark" });
    }
  };

  const sendCompose = async (event) => {
    event.preventDefault();
    const target = compose.candidateId
      ? candidates?.find((candidate) => candidate.id === compose.candidateId)?.email || "the candidate"
      : compose.to.trim();
    if (!compose.simulate && !(await confirmAction("This emails a real person.", { title: `Send this email to ${target}?`, confirmLabel: "Send email" }))) return;
    setBusy(true);
    try {
      const response = await composeMail({
        ...(compose.candidateId ? { candidateId: compose.candidateId } : { to: compose.to.trim() }),
        subject: compose.subject, body: compose.body, dryRun: compose.simulate,
      });
      toast[response.data.data.status === "Simulated" ? "info" : "success"](
        response.data.data.status === "Simulated" ? "Recorded as simulated. Nothing was sent." : "Email sent", { theme: "dark" });
      setCompose(null);
      if (box === "sent") load();
    } catch (error) {
      toast.error(errorMessage(error, "The email could not be sent."), { theme: "dark" });
    } finally { setBusy(false); }
  };

  const sendForward = async (event) => {
    event.preventDefault();
    if (!message) return;
    if (!forward.simulate && !(await confirmAction("The message is sent to this address.", { title: `Forward this email to ${forward.to.trim()}?`, confirmLabel: "Forward" }))) return;
    setBusy(true);
    try {
      const response = await forwardMail(message.kind, message.id, { to: forward.to.trim(), note: forward.note, dryRun: forward.simulate });
      toast[response.data.data.status === "Simulated" ? "info" : "success"](
        response.data.data.status === "Simulated" ? "Forward recorded as simulated. Nothing was sent." : "Email forwarded", { theme: "dark" });
      setForward(null);
    } catch (error) {
      toast.error(errorMessage(error, "The email could not be forwarded."), { theme: "dark" });
    } finally { setBusy(false); }
  };

  const linkToCandidate = async () => {
    if (!message || !linkCandidateId) return;
    setBusy(true);
    try {
      await linkMailToCandidate(message.id, linkCandidateId);
      toast.success("Email linked to the candidate", { theme: "dark" });
      setLinkCandidateId("");
      await openMail(message);
      load();
    } catch (error) {
      toast.error(errorMessage(error, "The email could not be linked."), { theme: "dark" });
    } finally { setBusy(false); }
  };

  const contentScroller = () => document.querySelector('[data-testid="app-content"]');
  const closeReader = () => {
    setSelected(null);
    setConversation(null);
    setComposerOpen(false);
    setForward(null);
    // Back to the list where it was left (filters and search are kept in state).
    window.requestAnimationFrame(() => {
      const scroller = contentScroller();
      if (scroller) scroller.scrollTop = listScroll.current;
    });
  };

  // The conversation oldest to newest; the newest (and the opened message) start expanded.
  const threadView = conversation ? conversationMessages(conversation.thread, message) : [];
  const isOpen = (item) => expanded[item.key] ?? item.initiallyOpen;
  const allOpen = threadView.length > 0 && threadView.every(isOpen);

  const listItem = selected && items.find((item) => item.kind === selected.kind && item.id === selected.id);
  const isRead = listItem?.isRead ?? message?.isRead;
  const unreadCount = box === "inbox" ? items.filter((item) => !item.isRead).length : 0;

  return (
    <section className="space-y-4" aria-label="Recruitment mail">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div role="tablist" aria-label="Mailbox" className="flex rounded-xl bg-slate-100 p-1">
          {MAIL_BOXES.map((option) => (
            <button
              key={option.id}
              type="button"
              role="tab"
              aria-selected={box === option.id}
              onClick={() => changeBox(option.id)}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 ${
                box === option.id ? "bg-white text-teal-800 shadow-sm" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {option.id === "inbox" ? <Inbox size={15} /> : option.id === "sent" ? <Send size={15} /> : <Trash2 size={15} />}
              {option.label}
              {option.id === "inbox" && box === "inbox" && unreadCount > 0 && (
                <span className="rounded-full bg-teal-700 px-1.5 text-[11px] text-white">{unreadCount}</span>
              )}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button icon={PenSquare} variant="secondary" onClick={() => { setCompose({ candidateId: "", to: "", subject: "", body: "", simulate: false }); loadCandidates(); }}>New email</Button>
          {box === "inbox" && (
            <Button
              icon={RefreshCw}
              onClick={sync}
              loading={syncing}
              title={mailboxId === "all" ? "Check every mailbox you can open" : `Check ${mailboxLabel(mailboxId)}`}
            >
              {syncing ? "Checking…" : "Check mailbox"}
            </Button>
          )}
          <Button variant="secondary" icon={RefreshCw} onClick={load} aria-label="Refresh list">Refresh</Button>
        </div>
      </div>

      {compose && (
        <form onSubmit={sendCompose} className="space-y-3 rounded-2xl border border-teal-200 bg-white p-4 shadow-sm" aria-label="New email">
          <h2 className="text-base font-bold text-slate-800">New email</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-500">To a candidate</span>
              <select value={compose.candidateId} onChange={(event) => setCompose({ ...compose, candidateId: event.target.value })} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm">
                <option value="">— or type an address —</option>
                {(candidates || []).filter((candidate) => candidate.email).map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name || candidate.email} ({candidate.email})</option>)}
              </select>
            </label>
            <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-500">Email address</span>
              <input type="email" value={compose.to} disabled={Boolean(compose.candidateId)} onChange={(event) => setCompose({ ...compose, to: event.target.value })} placeholder="name@example.com" className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm disabled:bg-slate-50" />
            </label>
          </div>
          <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-500">Subject</span>
            <input value={compose.subject} onChange={(event) => setCompose({ ...compose, subject: event.target.value })} maxLength={300} required className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
          </label>
          <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-500">Message</span>
            <textarea value={compose.body} onChange={(event) => setCompose({ ...compose, body: event.target.value })} rows={6} maxLength={20000} required className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm leading-6" />
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-600">
            <input type="checkbox" checked={compose.simulate} onChange={(event) => setCompose({ ...compose, simulate: event.target.checked })} /> Test only: record as simulated, do not send
          </label>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCompose(null)}>Cancel</Button>
            <Button type="submit" icon={Send} loading={busy} disabled={!compose.subject.trim() || !compose.body.trim() || (!compose.candidateId && !compose.to.trim())}>
              {compose.simulate ? "Record test email" : "Send email"}
            </Button>
          </div>
        </form>
      )}

      {!selected && (
        <div className="flex min-h-[420px] flex-col rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="grid gap-2 border-b border-slate-200 p-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_auto_auto_auto_auto]">
            <label className="relative block">
              <span className="sr-only">Search emails</span>
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder="Search name, email, subject, candidate or job"
                className="w-full rounded-xl border border-slate-200 py-2 pl-9 pr-3 text-sm"
              />
            </label>
            <label>
              <span className="sr-only">Mailbox</span>
              <select value={mailboxId} onChange={(event) => setMailboxId(event.target.value)} className="w-full rounded-xl border border-slate-200 px-2 py-2 text-sm">
                <option value="all">All mailboxes</option>
                {boxes.map((box) => <option key={box.id} value={box.id}>{box.label || box.address}</option>)}
              </select>
            </label>
            <label>
              <span className="sr-only">Email source</span>
              <select value={source} onChange={(event) => setSource(event.target.value)} className="w-full rounded-xl border border-slate-200 px-2 py-2 text-sm">
                <option value="all">All sources</option>
                {SOURCE_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
              </select>
            </label>
            <label>
              <span className="sr-only">Filter</span>
              <select value={filter} onChange={(event) => setFilter(event.target.value)} className="w-full rounded-xl border border-slate-200 px-2 py-2 text-sm">
                {filtersForBox(box).map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
              </select>
            </label>
            <label>
              <span className="sr-only">Sort</span>
              <select value={sort} onChange={(event) => setSort(event.target.value)} className="w-full rounded-xl border border-slate-200 px-2 py-2 text-sm">
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
              </select>
            </label>
          </div>

          <MailboxSyncStatus statuses={syncStatus?.mailboxes || []} labelOf={mailboxLabel} />

          <ul className="divide-y divide-slate-100" aria-label={`${box} emails`} aria-busy={loading}>
            {loadError && <li className="p-4 text-sm text-red-700">{loadError}</li>}
            {loading && !items.length && <li><Loading variant="rows" label="Loading emails…" /></li>}
            {!loadError && !loading && !items.length && (
              <li className="flex flex-col items-center gap-2 p-8 text-center text-sm text-slate-500">
                <Mail size={28} className="text-slate-300" /> {emptyMessage(box, { search, filter })}
              </li>
            )}
            {pagination.pageItems.map((item) => {
              const unread = item.kind === "received" && !item.isRead;
              const opened = lastOpened === `${item.kind}-${item.id}`;
              const linked = Boolean(item.applicationId);
              return (
                <li key={`${item.kind}-${item.id}`}>
                  <button
                    type="button"
                    data-testid="mail-row"
                    onClick={() => openMail(item)}
                    data-state={unread ? "unread" : "read"}
                    aria-current={opened ? "true" : undefined}
                    className={`mail-row grid w-full min-w-0 gap-x-4 gap-y-1.5 border-l-4 px-4 py-3 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-500 md:grid-cols-[minmax(0,13rem)_minmax(0,1fr)_minmax(0,11rem)] ${opened ? "mail-row-opened" : unread ? "mail-row-unread" : "border-l-transparent"}`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className={`h-2 w-2 shrink-0 rounded-full ${unread ? "bg-teal-600" : "bg-transparent"}`} aria-hidden="true" />
                      <span className="min-w-0">
                        <span className={`block truncate text-sm ${unread ? "font-bold text-slate-900" : "font-medium text-slate-700"}`}>{mailCounterparty(item)}</span>
                        <span className="block truncate text-xs text-slate-500">{item.kind === "received" ? item.fromEmail : item.toEmail}</span>
                      </span>
                    </span>
                    <span className="min-w-0">
                      <span className="flex min-w-0 items-center gap-2"><span className="subject-tag shrink-0">Subject</span><span className={`truncate text-sm ${unread ? "font-semibold text-slate-900" : "font-medium text-slate-700"}`}>{item.subject || "(No subject)"}</span></span>
                      <span className="mt-1 block truncate text-xs text-slate-500">{item.preview}</span>
                      {(linked || item.candidateName || item.jobTitle) && (
                        <span className="mt-1.5 flex min-w-0 flex-wrap items-center gap-1.5">
                          {item.jobTitle && <RowChip tone="chip-teal" title={`${linked ? "Linked to job" : "Job"}: ${item.jobTitle}`}>Job: {item.jobTitle}</RowChip>}
                          {item.candidateName && <RowChip tone="chip-slate" title={`Candidate: ${item.candidateName}`}>Candidate: {item.candidateName}</RowChip>}
                          {item.applicationStatus && <RowChip tone="chip-slate" title={`Application status: ${item.applicationStatus}`}>Status: {item.applicationStatus}</RowChip>}
                          {linked && !item.jobTitle && <RowChip tone="chip-teal">Linked to application</RowChip>}
                        </span>
                      )}
                      <span className="mt-1.5 flex min-w-0 flex-wrap items-center gap-1.5">
                        {item.mailboxId && <RowChip tone="chip-slate" title={`Original mailbox: ${mailboxLabel(item.mailboxId)}${item.mailboxAddress ? ` (${item.mailboxAddress})` : ""}`}>Mailbox: {mailboxLabel(item.mailboxId)}</RowChip>}
                        {item.source && <RowChip tone="chip-teal" title={`Email source: ${item.source}`}>Source: {item.source}</RowChip>}
                      </span>
                    </span>
                    <span className="flex min-w-0 flex-wrap items-center gap-2 md:flex-col md:items-end">
                      <time className="text-xs text-slate-500" dateTime={item.date || undefined}>{formatMailDate(item.date)}</time>
                      <span className="flex max-w-full flex-wrap items-center gap-1.5 md:justify-end">
                        {item.attachments?.length > 0 && <Paperclip size={13} className="shrink-0 text-slate-400" aria-label="Has attachments" />}
                        {item.kind === "sent" && <StatusBadge tone="teal">{item.emailType}</StatusBadge>}
                        {item.kind === "sent" && item.sentCount > 1 && <StatusBadge tone="slate">{item.sentCount} sent in conversation</StatusBadge>}
                        <Badge badge={mailBadge(item)} />
                      </span>
                    </span>
                    {unread && <span className="sr-only">Unread</span>}
                  </button>
                </li>
              );
            })}
          </ul>
          {!loadError && <Pagination pagination={pagination} noun="emails" className="mt-auto border-t border-slate-200" />}
        </div>
      )}

      {selected && (
        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 shadow-sm">
          <Button variant="ghost" icon={ArrowLeft} onClick={closeReader} className="mb-3">
            Back to {MAIL_BOXES.find((option) => option.id === box)?.label || "list"}
          </Button>
          {opening && !message && <Loading variant="rows" label="Opening email…" />}
          {message && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <span className="subject-tag mb-1">Subject</span>
                  <h2 className="break-words text-lg font-bold text-slate-900">{message.subject || "(No subject)"}</h2>
                  <p className="text-xs text-slate-500">
                    {conversation.thread.length} message{conversation.thread.length === 1 ? "" : "s"} in this conversation
                    {message.readOnly && " · older send-history entry (read-only)"}
                  </p>
                  {message.mailboxId && (
                    <p className="mt-1 text-xs text-slate-600">
                      Original mailbox: <strong>{mailboxLabel(message.mailboxId)}</strong>
                      {message.source && <> · Source: <strong>{message.source}</strong></>}
                    </p>
                  )}
                  {conversation.related && (conversation.related.candidateName || conversation.related.jobTitle) && (
                    <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-slate-600" data-testid="mail-related">
                      {conversation.related.candidateName && (
                        <span>Candidate: <Link to={`/recruitment/candidates/${encodeURIComponent(conversation.related.candidateId)}`} className="font-semibold text-teal-700 hover:underline">{conversation.related.candidateName}</Link></span>
                      )}
                      {conversation.related.jobTitle && <span>Job: <strong>{conversation.related.jobTitle}</strong></span>}
                      {conversation.related.applicationStatus && <span>Application: <strong>{conversation.related.applicationStatus}</strong></span>}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {canReply(message) && <Button icon={Reply} onClick={() => { setComposerOpen(true); setForward(null); }} disabled={busy}>Reply</Button>}
                  {!message.readOnly && !message.deletedAt && (
                    <Button variant="secondary" icon={Forward} onClick={() => { setForward({ to: "", note: "", simulate: false }); setComposerOpen(false); }} disabled={busy}>Forward</Button>
                  )}
                  {message.kind === "received" && !message.deletedAt && (
                    <Button variant="secondary" icon={isRead ? Mail : MailOpen} onClick={toggleRead} disabled={busy}>{isRead ? "Mark unread" : "Mark read"}</Button>
                  )}
                  {!message.readOnly && (
                    message.deletedAt
                      ? <Button variant="secondary" icon={RotateCcw} onClick={trashOrRestore} disabled={busy}>Restore</Button>
                      : <Button variant="danger" icon={Trash2} onClick={() => setConfirmTrash(true)} disabled={busy}>Delete</Button>
                  )}
                </div>
              </div>

              {message.kind === "received" && !message.applicationId && !message.deletedAt && (
                <div className="grid gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-3 lg:grid-cols-2">
                  <div className="flex flex-wrap items-end gap-2" data-testid="link-to-job">
                    <p className="w-full text-xs text-amber-800">Not linked to a job application. If it is an application, choose the job: the sender becomes a candidate (or their existing record is used) and the application appears under that job.</p>
                    <label className="min-w-40 flex-1">
                      <span className="sr-only">Job</span>
                      <select value={linkJobId} onFocus={startLinking} onClick={startLinking} onChange={(event) => setLinkJobId(event.target.value)} className="w-full rounded-xl border border-slate-200 bg-white px-2 py-1.5 text-sm">
                        <option value="">{openJobs ? "Choose an open job" : "Choose a job…"}</option>
                        {(openJobs || []).map((job) => <option key={job.id} value={job.id}>{job.title}</option>)}
                      </select>
                    </label>
                    <Button size="sm" icon={Link2} onClick={linkToJob} disabled={busy || !linkJobId}>Link to job</Button>
                  </div>
                  {!message.candidateId && (
                    <div className="flex flex-wrap items-end gap-2" data-testid="link-to-candidate">
                      <p className="w-full text-xs text-amber-800">From an existing candidate using another address? Link it to their record instead of creating a new one.</p>
                      <label className="min-w-40 flex-1">
                        <span className="sr-only">Candidate</span>
                        <select value={linkCandidateId} onFocus={loadCandidates} onClick={loadCandidates} onChange={(event) => setLinkCandidateId(event.target.value)} className="w-full rounded-xl border border-slate-200 bg-white px-2 py-1.5 text-sm">
                          <option value="">{candidates ? "Choose a candidate" : "Choose a candidate…"}</option>
                          {(candidates || []).map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name || candidate.email}</option>)}
                        </select>
                      </label>
                      <Button size="sm" variant="secondary" icon={UserPlus} onClick={linkToCandidate} disabled={busy || !linkCandidateId}>Link to candidate</Button>
                    </div>
                  )}
                </div>
              )}

              {composerOpen && (
                <form onSubmit={sendReply} className="space-y-3 rounded-2xl border border-teal-200 bg-white p-4 shadow-sm" aria-label="Reply">
                  <div className="grid gap-1 text-sm">
                    <p><span className="text-slate-500">To: </span><span className="font-medium text-slate-800">{replyRecipient(message)}</span></p>
                    <p><span className="text-slate-500">Subject: </span><span className="text-slate-800">{replySubject(message.subject)}</span></p>
                  </div>
                  <label className="block">
                    <span className="sr-only">Reply message</span>
                    <textarea value={replyBody} onChange={(event) => setReplyBody(event.target.value)} rows={6} maxLength={20000} required placeholder="Write your reply" className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm leading-6" />
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-600">
                    <input type="checkbox" checked={simulateOnly} onChange={(event) => setSimulateOnly(event.target.checked)} />
                    Test only: record as simulated, do not send
                  </label>
                  <div className="flex justify-end gap-2">
                    <Button variant="secondary" onClick={() => setComposerOpen(false)}>Cancel</Button>
                    <Button type="submit" icon={Send} loading={busy} disabled={!replyBody.trim()}>{simulateOnly ? "Record test reply" : "Send reply"}</Button>
                  </div>
                </form>
              )}

              {forward && (
                <form onSubmit={sendForward} className="space-y-3 rounded-2xl border border-teal-200 bg-white p-4 shadow-sm" aria-label="Forward">
                  <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-500">Forward to</span>
                    <input type="email" required value={forward.to} onChange={(event) => setForward({ ...forward, to: event.target.value })} placeholder="name@example.com" className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                  </label>
                  <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-500">Note (optional)</span>
                    <textarea value={forward.note} onChange={(event) => setForward({ ...forward, note: event.target.value })} rows={3} maxLength={5000} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                  </label>
                  <p className="text-[11px] text-slate-500">The message text is forwarded. Attachments are not; stored CVs can be downloaded from the email.</p>
                  <label className="flex items-center gap-2 text-xs text-slate-600">
                    <input type="checkbox" checked={forward.simulate} onChange={(event) => setForward({ ...forward, simulate: event.target.checked })} /> Test only: record as simulated, do not send
                  </label>
                  <div className="flex justify-end gap-2">
                    <Button variant="secondary" onClick={() => setForward(null)}>Cancel</Button>
                    <Button type="submit" icon={Forward} loading={busy} disabled={!forward.to.trim()}>{forward.simulate ? "Record test forward" : "Forward"}</Button>
                  </div>
                </form>
              )}

              <div className="space-y-3">
                {threadView.length > 1 && (
                  <div className="flex justify-end">
                    <button type="button" onClick={() => setExpanded(Object.fromEntries(threadView.map((item) => [item.key, !allOpen || item.latest])))} className="text-xs font-semibold text-teal-700 hover:underline">{allOpen ? "Collapse older messages" : `Expand all ${threadView.length} messages`}</button>
                  </div>
                )}
                {threadView.map((item) => (
                  <ThreadMessage key={item.key} item={item} subject={message.subject} open={isOpen(item)} onToggle={() => setExpanded((current) => ({ ...current, [item.key]: !isOpen(item) }))} onOpenAttachment={openAttachment} />
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {confirmTrash && message && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setConfirmTrash(false); }}>
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl" role="dialog" aria-modal="true" aria-labelledby="trash-dialog-title">
            <h2 id="trash-dialog-title" className="text-lg font-bold text-slate-800">Move this email to Trash?</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              “{message.subject || "(No subject)"}” will be hidden from {message.kind === "received" ? "the Inbox" : "Sent"}. Nothing is deleted: you can restore it from Trash at any time.
            </p>
            <div className="mt-6 flex justify-end gap-3">
              <button type="button" onClick={() => setConfirmTrash(false)} className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100">Cancel</button>
              <button type="button" onClick={trashOrRestore} disabled={busy} className="rounded-xl bg-red-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-60">Move to Trash</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

export default RecruitmentMailInbox;
