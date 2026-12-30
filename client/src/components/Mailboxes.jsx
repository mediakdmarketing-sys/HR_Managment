// Recruitment → Mailboxes: switch between the mailboxes you may open, read what arrived, download
// attachments, reply from the same mailbox and write new email. Messages are shown as plain text.
import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowLeft, Download, Inbox, PenSquare, RefreshCw, Search, Send } from "lucide-react";
import {
  getMailboxAttachment,
  getMailboxes,
  getMailboxMessage,
  getMailboxMessages,
  replyFromMailbox,
  sendFromMailbox,
} from "../api/mailboxApi";
import { confirmAction } from "../utils/confirm";
import { toast } from "../utils/toast";
import { saveBlob } from "../utils/workReports";
import { formatFileSize, formatMailDateTime } from "../utils/mailbox";
import Button from "./ui/Button";
import { Loading } from "./ui/Loader";

const fieldClass = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 outline-none focus:border-teal-500";
const messageOf = (error, fallback) => (error?.code === "ECONNABORTED" || error?.code === "ETIMEDOUT"
  ? "The mail server did not answer in time. It may be slow or unreachable. Press Refresh to try again."
  : error.response?.data?.message || fallback);
const who = (person) => person?.name || person?.address || "Unknown";
const card = "rounded-2xl border border-slate-200/70 bg-white p-5 shadow-sm";

function Compose({ mailbox, onDone }) {
  const [draft, setDraft] = useState({ to: "", subject: "", text: "" });
  const [busy, setBusy] = useState(false);
  const set = (key) => (event) => setDraft((value) => ({ ...value, [key]: event.target.value }));
  const send = async (event) => {
    event.preventDefault();
    if (!(await confirmAction(`To ${draft.to}, from ${mailbox.address}.`, { title: "Send this email?", confirmLabel: "Send email" }))) return;
    setBusy(true);
    try {
      await sendFromMailbox(mailbox.id, draft);
      toast.success(`Sent from ${mailbox.address}`);
      onDone();
    } catch (error) {
      toast.error(messageOf(error, "The email was not sent."));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={send} className={`${card} space-y-3`} data-testid="mailbox-compose">
      <p className="text-sm font-bold text-slate-800">New email from {mailbox.address}</p>
      <label className="block text-xs font-semibold text-slate-600">To
        <input required type="email" value={draft.to} onChange={set("to")} className={`mt-1 ${fieldClass}`} />
      </label>
      <label className="block text-xs font-semibold text-slate-600">Subject
        <input required maxLength={200} value={draft.subject} onChange={set("subject")} className={`mt-1 ${fieldClass}`} />
      </label>
      <label className="block text-xs font-semibold text-slate-600">Message
        <textarea required maxLength={50000} value={draft.text} onChange={set("text")} className={`mt-1 min-h-32 ${fieldClass}`} />
      </label>
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="secondary" onClick={onDone}>Cancel</Button>
        <Button size="sm" type="submit" loading={busy} icon={Send}>Send</Button>
      </div>
    </form>
  );
}

function Reader({ mailbox, target, onBack, onOpen }) {
  const [result, setResult] = useState({ key: null, message: null, error: "" });
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const key = `${target.folder}:${target.uid}`;

  useEffect(() => {
    let current = true;
    getMailboxMessage(mailbox.id, target.uid, target.folder)
      .then(({ data }) => current && setResult({ key, message: data.data, error: "" }))
      .catch((error) => current && setResult({ key, message: null, error: messageOf(error, "The message could not be opened.") }));
    return () => { current = false; };
  }, [mailbox.id, target.uid, target.folder, key]);

  const loading = result.key !== key;
  const message = loading ? null : result.message;

  const download = async (attachment) => {
    try {
      saveBlob((await getMailboxAttachment(mailbox.id, message.uid, attachment.index, message.folder)).data, attachment.fileName);
    } catch {
      toast.error("The attachment could not be downloaded.");
    }
  };

  const reply = async (event) => {
    event.preventDefault();
    if (!(await confirmAction(`To ${message.replyAddress}, from ${mailbox.address}.`, { title: "Send this reply?", confirmLabel: "Send reply" }))) return;
    setBusy(true);
    try {
      const { data } = await replyFromMailbox(mailbox.id, message.uid, { text, folder: message.folder });
      toast.success(`Reply sent to ${data.data.to}`);
      setText("");
    } catch (error) {
      toast.error(messageOf(error, "The reply was not sent."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className={`${card} space-y-4`} data-testid="mailbox-message">
      <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-sm font-semibold text-teal-700 hover:underline">
        <ArrowLeft size={14} aria-hidden="true" /> Back to the list
      </button>
      {loading && <p role="status" className="text-sm text-slate-500">Opening the message…</p>}
      {!loading && result.error && <p role="alert" className="text-sm text-red-600">{result.error}</p>}
      {message && (
        <>
          <div className="space-y-1 border-b border-slate-100 pb-3">
            <h3 className="break-words text-lg font-bold text-slate-800">{message.subject || "(no subject)"}</h3>
            <p className="break-all text-xs text-slate-500">From {who(message.from)} &lt;{message.from.address}&gt;</p>
            <p className="break-all text-xs text-slate-500">To {message.to.map((person) => person.address).join(", ")}</p>
            {message.cc.length > 0 && <p className="break-all text-xs text-slate-500">Cc {message.cc.map((person) => person.address).join(", ")}</p>}
            <p className="text-xs text-slate-500">{formatMailDateTime(message.date)}</p>
          </div>
          <p className="whitespace-pre-wrap break-words text-sm text-slate-700">{message.text || "This message has no text."}</p>

          {message.attachments.length > 0 && (
            <div>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Attachments</p>
              <ul className="space-y-1">
                {message.attachments.map((attachment) => (
                  <li key={attachment.index}>
                    <button type="button" onClick={() => download(attachment)} className="inline-flex items-center gap-1.5 break-all text-sm font-semibold text-teal-700 hover:underline">
                      <Download size={14} aria-hidden="true" /> {attachment.fileName} <span className="text-xs font-normal text-slate-500">{formatFileSize(attachment.size)}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-xs text-slate-500">Only open files from senders you trust.</p>
            </div>
          )}

          {message.conversation.length > 1 && (
            <div>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Conversation</p>
              <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                {message.conversation.map((item) => {
                  const current = item.folder === message.folder && item.uid === message.uid;
                  return (
                    <li key={`${item.folder}:${item.uid}`}>
                      <button type="button" disabled={current} onClick={() => onOpen(item)} className="flex w-full flex-wrap justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-slate-50 disabled:bg-teal-50">
                        <span className="font-semibold text-slate-700">{item.folder === "sent" ? `To ${who(item.to[0])}` : `From ${who(item.from)}`}</span>
                        <span className="text-slate-500">{formatMailDateTime(item.date)}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {mailbox.canSend && message.replyAddress ? (
            <form onSubmit={reply} className="space-y-2 border-t border-slate-100 pt-3">
              {message.replyAddress.toLowerCase() !== message.from.address.toLowerCase() && message.folder === "inbox" && (
                <p className="text-xs font-semibold text-amber-700">The reply goes to {message.replyAddress}, not to the sender shown above.</p>
              )}
              <label className="block text-xs font-semibold text-slate-600">Reply from {mailbox.address}
                <textarea required maxLength={50000} value={text} onChange={(event) => setText(event.target.value)} className={`mt-1 min-h-28 ${fieldClass}`} />
              </label>
              <div className="flex justify-end">
                <Button size="sm" type="submit" loading={busy} icon={Send}>Send reply</Button>
              </div>
            </form>
          ) : <p className="text-sm text-slate-500">{mailbox.canSend ? "This message has no address that can be replied to." : "Sending is not set up for this mailbox."}</p>}
        </>
      )}
    </article>
  );
}

function MessageList({ mailbox, onOpen }) {
  const [folder, setFolder] = useState("inbox");
  const [page, setPage] = useState(1);
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState({ key: null, data: null, error: "" });
  const key = [folder, page, search, version].join("|");

  useEffect(() => {
    let current = true;
    getMailboxMessages(mailbox.id, { folder, page, search })
      .then(({ data }) => current && setResult({ key, data: data.data, error: "" }))
      .catch((error) => current && setResult({ key, data: null, error: messageOf(error, "The mailbox could not be opened.") }));
    return () => { current = false; };
  }, [mailbox.id, folder, page, search, key]);

  const loading = result.key !== key;
  const data = loading ? null : result.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const show = (next) => { setFolder(next); setPage(1); };

  return (
    <section className={`${card} space-y-3`} aria-label="Messages">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-2">
          <Button size="sm" variant={folder === "inbox" ? "primary" : "secondary"} aria-pressed={folder === "inbox"} onClick={() => show("inbox")}>Received</Button>
          <Button size="sm" variant={folder === "sent" ? "primary" : "secondary"} aria-pressed={folder === "sent"} onClick={() => show("sent")}>Sent</Button>
        </div>
        <form onSubmit={(event) => { event.preventDefault(); setSearch(typed.trim()); setPage(1); }} className="flex gap-2">
          <input aria-label="Search this mailbox" value={typed} onChange={(event) => setTyped(event.target.value)} maxLength={100} placeholder="Subject or address" className={`${fieldClass} !w-48`} />
          <Button size="sm" type="submit" variant="secondary" icon={Search}>Search</Button>
          <Button size="sm" variant="secondary" icon={RefreshCw} onClick={() => setVersion((value) => value + 1)}>Refresh</Button>
        </form>
      </div>

      {loading && <p role="status" className="text-sm text-slate-500">Checking the mail server…</p>}
      {!loading && result.error && <p role="alert" className="text-sm text-red-600">{result.error}</p>}
      {data && data.messages.length === 0 && <p className="py-6 text-center text-sm text-slate-500">No messages here.</p>}
      {data && data.messages.length > 0 && (
        <ul className="divide-y divide-slate-100">
          {data.messages.map((item) => (
            <li key={item.uid} data-testid="mailbox-row">
              <button type="button" onClick={() => onOpen(item)} className="flex w-full flex-wrap items-baseline justify-between gap-2 px-1 py-2.5 text-left hover:bg-slate-50">
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-sm text-slate-800 ${item.seen ? "" : "font-bold"}`}>{item.subject || "(no subject)"}</span>
                  <span className="block truncate text-xs text-slate-500">{folder === "sent" ? `To ${who(item.to[0])}` : who(item.from)}</span>
                </span>
                <span className="shrink-0 text-xs text-slate-500">{formatMailDateTime(item.date)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {pages > 1 && (
        <div className="flex items-center justify-between text-xs text-slate-500">
          <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Newer</Button>
          <span>Page {page} of {pages}</span>
          <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => setPage((value) => value + 1)}>Older</Button>
        </div>
      )}
    </section>
  );
}

export default function Mailboxes() {
  const [result, setResult] = useState({ boxes: null, error: "" });
  const [params, setParams] = useSearchParams();
  const [open, setOpen] = useState(null);
  const [composing, setComposing] = useState(false);

  const load = useCallback(() => getMailboxes()
    .then(({ data }) => setResult({ boxes: Array.isArray(data.data) ? data.data : [], error: "" }))
    .catch((error) => setResult({ boxes: [], error: messageOf(error, "Your mailboxes could not be loaded.") })), []);
  useEffect(() => { load(); }, [load]);

  const boxes = result.boxes || [];
  const active = boxes.find((box) => box.id === params.get("box")) || boxes[0] || null;
  const choose = (id) => {
    setOpen(null);
    setComposing(false);
    setParams({ box: id }, { replace: true });
  };

  return (
    <div className="space-y-4" data-testid="mailboxes">
      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Inbox className="h-5 w-5 text-teal-700" aria-hidden="true" />
            <h2 className="text-base font-bold text-slate-800">Mailboxes</h2>
          </div>
          <Link to="/settings/email" className="text-xs font-semibold text-teal-700 hover:underline">Add or edit accounts</Link>
        </div>
        {!result.boxes && <Loading label="Loading your mailboxes…" />}
        {result.error && <p role="alert" className="mt-3 text-sm text-red-600">{result.error}</p>}
        {boxes.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Switch mailbox">
            {boxes.map((box) => (
              <button key={box.id} type="button" onClick={() => choose(box.id)} aria-pressed={box.id === active?.id}
                className={`rounded-xl border px-3 py-2 text-left text-sm transition ${box.id === active?.id ? "border-teal-600 bg-teal-50 text-teal-900" : "border-slate-200 text-slate-700 hover:bg-slate-50"}`}>
                <span className="block font-semibold">{box.label}</span>
                <span className="block break-all text-xs text-slate-500">{box.address}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {active && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-600" data-testid="active-mailbox">Active mailbox: <strong className="break-all text-slate-800">{active.address}</strong></p>
            <Button size="sm" icon={PenSquare} disabled={!active.canSend} onClick={() => setComposing((value) => !value)}>New email</Button>
          </div>
          {composing && <Compose key={active.id} mailbox={active} onDone={() => setComposing(false)} />}
          {!active.canReceive ? (
            <p className={`${card} text-sm text-slate-600`}>Incoming mail is not set up for this mailbox. Add its IMAP server under Settings → Email.</p>
          ) : open ? (
            <Reader key={active.id} mailbox={active} target={open} onBack={() => setOpen(null)} onOpen={(item) => setOpen({ uid: item.uid, folder: item.folder })} />
          ) : (
            <MessageList key={active.id} mailbox={active} onOpen={(item) => setOpen({ uid: item.uid, folder: item.folder })} />
          )}
        </>
      )}
    </div>
  );
}
