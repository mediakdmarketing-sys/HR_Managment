// The page behind a candidate's private assessment link: no HRMS account. Answers are saved as
// they are given, so a refresh or a lost connection does not lose them; the server keeps the time.
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { CheckCircle, Clock, FileText, Mic } from "lucide-react";
import { openAssessment, removeAssessmentAudio, saveAssessment, startAssessment, submitAssessment, uploadAssessmentAudio } from "../api/assessmentApi";
import Button from "../components/ui/Button";
import { confirmAction } from "../utils/confirm";
import { Loading } from "../components/ui/Loader";

const DEAD_LINK = "This assessment link is not valid. Please ask the recruitment team for a new one.";
const SAVE_DELAY = 1200;

// The token follows "#t=", a part of the address that browsers never send to a server.
const tokenFrom = (hash) => new URLSearchParams(hash.replace(/^#/, "")).get("t") || "";
const when = (value) => new Date(value).toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" });
const clock = (seconds) => {
  const hours = Math.floor(seconds / 3600);
  const rest = `${String(Math.floor((seconds % 3600) / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  return hours ? `${hours}:${rest}` : rest;
};
const messageOf = (error, fallback) => error?.response?.data?.message || fallback;
// A voice note counts as an answer to its question.
const answered = (question, answer, audio) => Boolean(audio?.[question.id])
  || (question.type === "yesno" ? Boolean(answer?.choice) : Boolean(answer?.options?.length || answer?.text?.trim()));

const AUDIO_LIMITS = { bytes: 5 * 1024 * 1024, minSeconds: 3, maxSeconds: 180 };
const length = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;
const toBase64 = async (file) => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
};
const durationOf = (file) => new Promise((resolve) => {
  const url = URL.createObjectURL(file);
  const player = new Audio();
  const finish = (value) => { URL.revokeObjectURL(url); resolve(value); };
  player.preload = "metadata";
  player.onloadedmetadata = () => finish(Number.isFinite(player.duration) ? player.duration : null);
  player.onerror = () => finish(null);
  player.src = url;
});

// "Or answer by voice note": one recording per question, checked here and again on the server.
const VoiceNote = ({ token, question, note, onChange }) => {
  const [state, setState] = useState({ busy: false, error: "", preview: "" });
  const pick = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const fail = (error) => setState({ busy: false, error, preview: "" });
    if (file.size > AUDIO_LIMITS.bytes) return fail("The recording is larger than 5 MB. Please choose a shorter one.");
    setState({ busy: true, error: "", preview: "" });
    const seconds = await durationOf(file);
    if (seconds === null) return fail("This recording could not be read. Please use an MP3, M4A, WAV, OGG or WebM file.");
    if (seconds < AUDIO_LIMITS.minSeconds) return fail("The recording is too short.");
    if (seconds > AUDIO_LIMITS.maxSeconds) return fail("The recording is longer than 3 minutes. Please send one of 1 to 2 minutes.");
    try {
      const { data } = await uploadAssessmentAudio(token, question.id, { fileName: file.name, fileBase64: await toBase64(file), durationSeconds: Math.round(seconds * 10) / 10 });
      setState({ busy: false, error: "", preview: URL.createObjectURL(file) });
      onChange(data.data.attempt.audio);
    } catch (error) {
      if ([404, 409].includes(error.response?.status)) { onChange(null); return; }
      fail(messageOf(error, "The recording could not be uploaded. Check your connection and try again."));
    }
  };
  const remove = async () => {
    setState({ busy: true, error: "", preview: "" });
    try {
      const { data } = await removeAssessmentAudio(token, question.id);
      setState({ busy: false, error: "", preview: "" });
      onChange(data.data.attempt.audio);
    } catch (error) {
      setState({ busy: false, error: messageOf(error, "The recording could not be removed. Please try again."), preview: "" });
    }
  };
  return (
    <div className="mt-3 rounded-xl bg-slate-50 p-3 text-sm" data-testid={`voice-note-${question.number}`}>
      <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-600"><Mic size={14} aria-hidden="true" /> Or answer with a voice note (about 1 to 2 minutes, up to 5 MB)</p>
      {note ? (
        <div className="mt-2 space-y-2">
          <p className="text-xs text-emerald-800">Voice note saved: {note.fileName} ({length(note.durationSeconds)})</p>
          {state.preview && <audio controls src={state.preview} className="w-full" aria-label={`Your voice note for question ${question.number}`} />}
          <button type="button" onClick={remove} disabled={state.busy} className="text-xs font-semibold text-red-700 underline disabled:opacity-50">Remove the voice note</button>
        </div>
      ) : null}
      <label className="mt-2 block text-xs font-semibold text-teal-800">
        <span className="cursor-pointer underline">{note ? "Choose a different recording" : "Choose a recording"}</span>
        <input type="file" accept="audio/*,.mp3,.m4a,.wav,.ogg,.webm,.aac" className="sr-only" aria-label={`Voice note for question ${question.number}`} onChange={pick} disabled={state.busy} />
      </label>
      {state.busy && <p className="mt-1 text-xs text-slate-500" role="status">Working…</p>}
      {state.error && <p role="alert" className="mt-1 text-xs font-semibold text-red-700">{state.error}</p>}
    </div>
  );
};

const Shell = ({ children }) => (
  <div className="app-bg min-h-screen bg-slate-100 p-3 sm:p-6">
    <main className="mx-auto w-full max-w-2xl rounded-3xl border border-slate-200 bg-white p-5 shadow-xl sm:p-8" data-testid="assessment-page">
      {children}
    </main>
  </div>
);

const Question = ({ token, question, answer, note, onChange, onAudio, missing }) => {
  const text = answer?.text || "";
  return (
    <fieldset className={`rounded-2xl border p-4 ${missing ? "border-red-300 bg-red-50/40" : "border-slate-200"}`} data-testid={`question-${question.number}`}>
      <legend className="px-1 text-xs font-semibold text-slate-500">
        Question {question.number}{question.marks > 0 ? ` · ${question.marks} mark${question.marks === 1 ? "" : "s"}` : ""}{question.required ? "" : " · optional"}
      </legend>
      <p className="whitespace-pre-wrap text-sm font-semibold text-slate-800">{question.text}</p>
      {question.type === "multiple" && <p className="mt-1 text-xs text-slate-500">Choose every answer that applies.</p>}
      {question.type === "short" && (
        <input aria-label={`Answer to question ${question.number}`} value={text} onChange={(event) => onChange({ text: event.target.value })} maxLength={300} className="mt-3 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
      )}
      {(question.type === "written" || question.type === "long") && (
        <textarea aria-label={`Answer to question ${question.number}`} value={text} onChange={(event) => onChange({ text: event.target.value })} rows={5} maxLength={5000} className="mt-3 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
      )}
      {question.type === "url" && (
        <>
          <textarea aria-label={`Answer to question ${question.number}`} value={text} onChange={(event) => onChange({ text: event.target.value })} rows={3} maxLength={2000} placeholder="https://" className="mt-3 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          <p className="mt-1 text-xs text-slate-500">You can add more than one link: put each on its own line.</p>
        </>
      )}
      {question.type === "date" && (
        <input type="date" aria-label={`Answer to question ${question.number}`} value={text} onChange={(event) => onChange({ text: event.target.value })} className="mt-3 rounded-xl border border-slate-300 px-3 py-2 text-sm" />
      )}
      {question.type === "yesno" && (
        <div className="mt-3 space-y-2">
          <div className="flex gap-2">
            {[["yes", "Yes"], ["no", "No"]].map(([value, label]) => (
              <label key={value} className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50">
                <input type="radio" name={question.id} checked={answer?.choice === value} onChange={() => onChange({ ...answer, choice: value })} />
                {label}
              </label>
            ))}
          </div>
          <textarea aria-label={`Details for question ${question.number} (optional)`} placeholder="Add details (optional)" value={text} onChange={(event) => onChange({ ...answer, text: event.target.value })} rows={2} maxLength={1000} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
        </div>
      )}
      {(question.type === "single" || question.type === "multiple") && (
        <div className="mt-3 space-y-2">
          {question.options.map((option) => {
            const chosen = answer?.options || [];
            const checked = chosen.includes(option.id);
            const pick = () => onChange({ options: question.type === "single" ? [option.id] : checked ? chosen.filter((item) => item !== option.id) : [...chosen, option.id] });
            return (
              <label key={option.id} className="flex cursor-pointer items-start gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50">
                <input type={question.type === "single" ? "radio" : "checkbox"} name={question.id} checked={checked} onChange={pick} className="mt-0.5" />
                <span className="whitespace-pre-wrap">{option.text}</span>
              </label>
            );
          })}
        </div>
      )}
      {question.audio && <VoiceNote token={token} question={question} note={note} onChange={onAudio} />}
      {missing && <p role="alert" className="mt-2 text-xs font-semibold text-red-700">This question needs {question.type === "url" ? "a web address" : "an answer"}.</p>}
    </fieldset>
  );
};

const Attempt = ({ token, view, onDone }) => {
  const { questions, answers: saved, remainingSeconds, deadlineAt } = view.attempt;
  const [answers, setAnswers] = useState(saved);
  const [audio, setAudio] = useState(view.attempt.audio || {});
  const [missing, setMissing] = useState([]);
  const [problem, setProblem] = useState("");
  const [saveState, setSaveState] = useState(view.attempt.savedAt ? "Saved" : "");
  const [sending, setSending] = useState(false);
  // The end is counted from the seconds the server says are left, so a wrong device clock is harmless.
  const [endsAt] = useState(() => Date.now() + remainingSeconds * 1000);
  const [left, setLeft] = useState(remainingSeconds);
  const latest = useRef(saved);
  const dirty = useRef(false);
  const timer = useRef(null);
  const finished = useRef(false);
  const retry = useRef(null);

  const push = useCallback(async () => {
    clearTimeout(timer.current);
    if (!dirty.current || finished.current) return;
    dirty.current = false;
    setSaveState("Saving…");
    try {
      await saveAssessment(token, latest.current);
      setSaveState(dirty.current ? "Saving…" : "Saved");
    } catch (error) {
      // Submitted elsewhere, or the time ran out: show what the server has now.
      if ([404, 409].includes(error.response?.status)) { onDone(); return; }
      dirty.current = true;
      setSaveState("Not saved yet. Check your connection; we will try again.");
      timer.current = setTimeout(() => retry.current?.(), 5000);
    }
  }, [token, onDone]);

  useEffect(() => { retry.current = push; }, [push]);

  const change = (id, value) => {
    const next = { ...latest.current, [id]: value };
    latest.current = next;
    dirty.current = true;
    setAnswers(next);
    setMissing((current) => current.filter((item) => item !== id));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => push(), SAVE_DELAY);
  };

  const submit = useCallback(async () => {
    clearTimeout(timer.current);
    finished.current = true;
    setSending(true);
    setProblem("");
    try {
      await submitAssessment(token, latest.current);
      dirty.current = false;
      onDone();
    } catch (error) {
      if ([404, 409].includes(error.response?.status)) { dirty.current = false; onDone(); return; }
      finished.current = false;
      setSending(false);
      // Whatever was typed since the last save is kept on the server too.
      push();
      // Out of time and the request did not get through: ask the server what it has.
      if (Date.now() >= endsAt) { setTimeout(onDone, 5000); return; }
      const numbers = error.response?.data?.unanswered || [];
      setMissing(questions.filter((question) => numbers.includes(question.number)).map((question) => question.id));
      setProblem(messageOf(error, "Your answers could not be submitted. Check your connection and try again."));
    }
  }, [token, onDone, questions, endsAt, push]);

  const ask = async () => {
    const open = questions.filter((question) => !answered(question, latest.current[question.id], audio)).length;
    const ok = await confirmAction(
      open ? `${open} question${open > 1 ? "s are" : " is"} unanswered. After submitting you cannot change anything.` : "After submitting you cannot change your answers.",
      { title: "Submit your assessment?", confirmLabel: "Submit" },
    );
    if (ok) await submit();
  };

  // Time left, and the automatic submission when it reaches zero.
  useEffect(() => {
    const tick = setInterval(() => {
      const seconds = Math.max(0, Math.round((endsAt - Date.now()) / 1000));
      setLeft(seconds);
      if (seconds === 0) {
        clearInterval(tick);
        // The server submits what was saved even if this request does not arrive.
        submit().catch(() => {});
      }
    }, 1000);
    return () => clearInterval(tick);
  }, [endsAt, submit]);

  useEffect(() => {
    const warn = (event) => { if (dirty.current) { event.preventDefault(); event.returnValue = ""; } };
    const hidden = () => { if (document.visibilityState === "hidden") push(); };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [push]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const timed = Boolean(view.timeLimitMinutes);
  return (
    <div className="mt-5 space-y-4">
      <div className="sticky top-2 z-10 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white/95 px-4 py-2 shadow-sm">
        <span className="flex items-center gap-1.5 text-sm font-semibold text-slate-800" role="timer" aria-label="Time remaining">
          <Clock size={15} aria-hidden="true" />
          {timed ? `${clock(left)} left` : `Open until ${when(deadlineAt)}`}
        </span>
        <span className="text-xs text-slate-500" aria-live="polite">{saveState}</span>
      </div>
      {questions.map((question) => (
        <Question
          key={question.id}
          token={token}
          question={question}
          answer={answers[question.id]}
          note={audio[question.id]}
          missing={missing.includes(question.id)}
          onChange={(value) => change(question.id, value)}
          // null: the attempt ended elsewhere, so the page is read again.
          onAudio={(next) => { if (next === null) onDone(); else { setAudio(next); setMissing((current) => current.filter((item) => item !== question.id)); } }}
        />
      ))}
      {problem && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{problem}</p>}
      <Button onClick={ask} loading={sending} className="w-full">Submit assessment</Button>
    </div>
  );
};

export default function Assessment() {
  const token = tokenFrom(useLocation().hash);
  const [result, setResult] = useState({ token: null, view: null, error: "" });
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState("");

  const load = useCallback(() => openAssessment(token)
    .then(({ data }) => setResult({ token, view: data.data, error: "" }))
    .catch((error) => setResult({ token, view: null, error: messageOf(error, "The assessment could not be opened. Check your connection and reload the page.") })), [token]);
  useEffect(() => { if (token) load(); }, [token, load]);
  // A finished attempt is read again from the server, which is what counts.
  const done = useCallback(() => { load(); }, [load]);

  const start = async () => {
    setStarting(true);
    setProblem("");
    try {
      const { data } = await startAssessment(token);
      setResult({ token, view: data.data, error: "" });
    } catch (error) {
      setProblem(messageOf(error, "The assessment could not be started. Please try again."));
    } finally {
      setStarting(false);
    }
  };

  const loading = Boolean(token) && result.token !== token;
  const view = token && !loading ? result.view : null;
  const error = token ? (loading ? "" : result.error) : DEAD_LINK;

  return (
    <Shell>
      <div className="flex items-center gap-2">
        <FileText className="shrink-0 text-teal-600" size={22} aria-hidden="true" />
        <h1 className="text-2xl font-bold text-slate-800">Candidate Assessment</h1>
      </div>
      {loading && <Loading variant="rows" label="Opening your assessment…" />}
      {error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {view && (
        <>
          <p className="mt-1 text-sm text-slate-600">{view.companyName} · {view.jobTitle}{view.candidateName ? ` · ${view.candidateName}` : ""}</p>

          {view.state === "submitted" && (
            <div className="mt-5 rounded-2xl bg-emerald-50 p-4 text-emerald-900" data-testid="assessment-submitted">
              <p className="flex items-center gap-2 font-semibold"><CheckCircle size={18} aria-hidden="true" /> Your assessment has been submitted</p>
              <p className="mt-1 text-sm">Received on {when(view.submittedAt)}.{view.submittedByTimeLimit ? " The time ran out, so your saved answers were submitted." : ""} The recruitment team will review it and contact you.</p>
            </div>
          )}

          {view.state === "expired" && <p className="mt-5 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">This link expired on {when(view.expiresAt)}. Please ask the recruitment team for a new one.</p>}

          {(view.state === "ready" || (view.state === "submitted" && view.canStart)) && (
            <div className="mt-5 space-y-3">
              {view.instructions && <p className="whitespace-pre-wrap text-sm text-slate-700">{view.instructions}</p>}
              <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
                <li>{view.questionCount} question{view.questionCount === 1 ? "" : "s"}{view.totalMarks > 0 ? `, ${view.totalMarks} marks` : ""}</li>
                <li>{view.timeLimitMinutes ? `Time allowed: ${view.timeLimitMinutes} minutes. The timer starts when you press Start and keeps running if you close the page.` : "There is no time limit."}</li>
                <li>Your answers are saved as you go. Once you submit, they cannot be changed.</li>
                <li>Attempts: {view.attemptsUsed} of {view.attemptsAllowed} used. The link works until {when(view.expiresAt)}.</li>
              </ul>
              {problem && <p role="alert" className="text-sm text-red-700">{problem}</p>}
              <Button onClick={start} loading={starting}>{view.attemptsUsed ? "Start another attempt" : "Start assessment"}</Button>
            </div>
          )}

          {view.state === "in_progress" && <Attempt key={view.attempt.number} token={token} view={view} onDone={done} />}
        </>
      )}
    </Shell>
  );
}
