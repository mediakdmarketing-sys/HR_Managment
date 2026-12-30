// A candidate's answers to the department questions of one application: HR records what the
// candidate sent back (typed answers, links and voice recordings). Candidate details are never
// changed from here.
import { useEffect, useState } from "react";
import { Download, Save, Trash2, Upload } from "lucide-react";
import { deleteAckRecording, getAckRecordingLink, getAckResponse, saveAckAnswers, uploadAckRecording } from "../api/recruitmentApi";
import { readFileAsBase64 } from "../utils/cvUpload";
import { confirmAction } from "../utils/confirm";
import { toast } from "../utils/toast";
import Button from "./ui/Button";
import StatusBadge from "./ui/StatusBadge";
import { formatDateTime } from "../utils/userTime.js";
import { Loading } from "./ui/Loader";

const errorOf = (error, fallback) => error?.response?.data?.message || error?.message || fallback;
const when = (value) => {
  const date = new Date(value || "");
  return Number.isFinite(date.getTime()) ? formatDateTime(date) : "";
};
const TONES = { Completed: "green", "Partially answered": "amber", Pending: "slate" };
const AUDIO_TYPES = { mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", ogg: "audio/ogg", webm: "audio/webm", amr: "audio/amr" };
const MAX_AUDIO = 5 * 1024 * 1024;

const draftOf = (response) => Object.fromEntries((response?.questions || [])
  .filter((question) => question.kind !== "voice")
  .map((question) => [question.id, response.answers?.[question.id]?.[question.kind === "url" ? "url" : "text"] || ""]));

export default function AckResponsePanel({ applicationId, disabled = false }) {
  const [state, setState] = useState({ loaded: false, response: null, error: "" });
  const [draft, setDraft] = useState({});
  const [busy, setBusy] = useState("");

  useEffect(() => {
    let current = true;
    getAckResponse(applicationId)
      .then((result) => {
        if (!current) return;
        const response = result.data.data.response;
        setState({ loaded: true, response, error: "" });
        setDraft(draftOf(response));
      })
      .catch((error) => { if (current) setState({ loaded: true, response: null, error: errorOf(error, "The candidate's answers could not be loaded.") }); });
    return () => { current = false; };
  }, [applicationId]);

  const { response } = state;
  if (state.error) return <p role="alert" className="mt-3 text-xs text-red-700">{state.error}</p>;
  if (!response) return state.loaded ? null : <Loading label="Loading pre-interview answers…" />;

  const saved = draftOf(response);
  const changed = Object.keys(draft).filter((id) => (draft[id] || "") !== (saved[id] || ""));

  const run = async (kind, work, success) => {
    if (busy) return;
    setBusy(kind);
    try {
      const next = await work();
      if (next) setState((current) => ({ ...current, response: next }));
      if (success) toast.success(success);
      return next;
    } catch (error) {
      toast.error(errorOf(error, "That could not be done. Please try again."));
    } finally { setBusy(""); }
  };

  const save = async () => {
    const byId = Object.fromEntries(response.questions.map((question) => [question.id, question]));
    const answers = Object.fromEntries(changed.map((id) => [id, byId[id].kind === "url" ? { url: draft[id] } : { text: draft[id] }]));
    const next = await run("save", async () => (await saveAckAnswers(applicationId, { answers })).data.data, "Answers saved");
    if (next) setDraft(draftOf(next));
  };

  const upload = (question) => (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const extension = file.name.split(".").pop().toLowerCase();
    if (!AUDIO_TYPES[extension]) return toast.error(`Choose an audio file: ${Object.keys(AUDIO_TYPES).join(", ")}.`);
    if (!file.size) return toast.error("The recording is empty.");
    if (file.size > MAX_AUDIO) return toast.error("The recording is larger than 5 MB.");
    return run(question.id, async () => {
      const data = await readFileAsBase64(file);
      return (await uploadAckRecording(applicationId, { questionId: question.id, fileName: file.name, contentType: AUDIO_TYPES[extension], data })).data.data;
    }, "Recording uploaded");
  };

  const download = (question) => run(question.id, async () => {
    const link = (await getAckRecordingLink(applicationId, question.id)).data.data;
    window.open(link.url, "_blank", "noopener,noreferrer");
    return null;
  });

  const remove = async (question) => {
    if (!(await confirmAction("The recording file is deleted.", { title: "Remove this recording?", confirmLabel: "Remove", tone: "danger" }))) return;
    await run(question.id, async () => (await deleteAckRecording(applicationId, question.id)).data.data, "Recording removed");
  };

  return (
    <div className="mt-4 rounded-xl border border-slate-200 p-3" data-testid="ack-response">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h5 className="text-xs font-bold uppercase tracking-wide text-slate-500">Pre-interview answers · {response.department}</h5>
        <StatusBadge tone={TONES[response.status] || "slate"}>{response.status}</StatusBadge>
        {response.simulated && <StatusBadge tone="slate">Test mode: not emailed</StatusBadge>}
        <span className="text-xs text-slate-500">Asked {when(response.requestedAt)}{response.respondedAt ? ` · Answered ${when(response.respondedAt)}` : ""}</span>
      </div>
      <ol className="space-y-3">
        {response.questions.map((question) => {
          const answer = response.answers?.[question.id];
          return (
            <li key={question.id} data-testid="ack-answer">
              <p className="mb-1 text-sm text-slate-800"><span className="font-semibold">{question.number}. {question.label ? `${question.label}: ` : ""}</span>{question.text}{!question.required && <span className="text-slate-500"> (optional)</span>}</p>
              {question.kind === "voice" ? (
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  {answer?.recordingId ? (
                    <>
                      <span className="break-all">{answer.fileName} · uploaded {when(answer.recordedAt)}</span>
                      <Button size="sm" variant="secondary" icon={Download} onClick={() => download(question)} disabled={Boolean(busy)}>Download</Button>
                      <Button size="sm" variant="danger" icon={Trash2} onClick={() => remove(question)} disabled={disabled || Boolean(busy)}>Remove</Button>
                    </>
                  ) : <span>No recording yet.</span>}
                  <label className="action-btn cursor-pointer">
                    <Upload size={13} aria-hidden="true" />{busy === question.id ? "Working…" : answer?.recordingId ? "Replace recording" : "Upload recording"}
                    <input type="file" className="sr-only" accept="audio/*,.amr" aria-label={`Recording for question ${question.number}`} disabled={disabled || Boolean(busy)} onChange={upload(question)} />
                  </label>
                </div>
              ) : question.kind === "url" ? (
                <div className="flex flex-wrap items-center gap-2">
                  <input type="url" aria-label={`Answer to question ${question.number}`} value={draft[question.id] || ""} maxLength={500} disabled={disabled} onChange={(event) => setDraft({ ...draft, [question.id]: event.target.value })} placeholder="https://…" className="min-w-0 flex-1 rounded-xl border border-slate-200 px-3 py-2 text-sm" />
                  {answer?.url && <a href={answer.url} target="_blank" rel="noopener noreferrer" className="action-btn">Open</a>}
                </div>
              ) : (
                <textarea aria-label={`Answer to question ${question.number}`} value={draft[question.id] || ""} rows={2} maxLength={4000} disabled={disabled} onChange={(event) => setDraft({ ...draft, [question.id]: event.target.value })} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
              )}
            </li>
          );
        })}
      </ol>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button size="sm" icon={Save} onClick={save} loading={busy === "save"} disabled={disabled || !changed.length}>Save answers</Button>
        {changed.length > 0 && <span className="text-xs text-amber-800" role="status">Not saved yet.</span>}
      </div>
    </div>
  );
}
