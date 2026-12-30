// One application's assessment: the link, what the candidate answered, HR's marks and comments,
// the final result and everything that happened, with its time. Only HR changes the application.
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, Copy, Mail, Save } from "lucide-react";
import { ASSESSMENT_STATES, assessmentOutcome } from "../../utils/assessmentScore";
import {
  allowAssessmentAttempt, assignAssessment, cancelAssessment, createAssessmentLink, emailAssessmentLink, extendAssessment,
  fetchAssessmentAudio, getApplicationAssessment, reviewAssessment,
} from "../../api/assessmentApi";
import { parseLinks } from "../../utils/links";
import { toast } from "../../utils/toast";
import { confirmAction } from "../../utils/confirm";
import { errorMessage } from "../../utils/friendlyMessage";
import { decideApplication } from "../../utils/applicationDecision";
import { statusOptions } from "../../utils/applicationStatus";
import StatusSelect from "../ui/StatusSelect";
import Button from "../ui/Button";
import StatusBadge from "../ui/StatusBadge";
import { Loading } from "../ui/Loader";
import { formatDateTime } from "../../utils/userTime.js";

const when = (value) => (value ? formatDateTime(value) : "—");
const card = "rounded-2xl border border-slate-200 bg-white p-5";
const heading = "text-sm font-bold text-slate-800";

const SCREENING = ["short", "long", "url", "yesno", "date"];
const length = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;

// Links open in a new tab; only http and https addresses are ever turned into links.
const Links = ({ text }) => {
  const { links, bad } = parseLinks(text);
  return (
    <ul className="space-y-1 text-sm" data-testid="answer-links">
      {links.map((link) => <li key={link}><a href={link} target="_blank" rel="noopener noreferrer" className="break-all font-semibold text-teal-700 underline">{link}</a></li>)}
      {bad.map((item) => <li key={item} className="break-all text-slate-600">{item} <span className="text-xs text-amber-700">(not a web address)</span></li>)}
    </ul>
  );
};

// The recording is fetched with HR's sign-in when HR asks for it, and played from memory.
const VoiceNote = ({ applicationId, attempt, questionId, note }) => {
  const [state, setState] = useState({ url: "", busy: false, error: "" });
  const current = useRef("");
  useEffect(() => () => { if (current.current) URL.revokeObjectURL(current.current); }, []);
  const load = async () => {
    setState({ url: "", busy: true, error: "" });
    try {
      const { data } = await fetchAssessmentAudio(applicationId, attempt, questionId);
      current.current = URL.createObjectURL(data);
      setState({ url: current.current, busy: false, error: "" });
    } catch {
      setState({ url: "", busy: false, error: "The voice note could not be loaded. Please try again." });
    }
  };
  return (
    <div className="mt-2 rounded-lg bg-slate-50 p-2" data-testid="voice-note">
      <p className="text-xs font-semibold text-slate-600">Voice note: {note.fileName} ({length(note.durationSeconds)})</p>
      {state.url ? <audio controls src={state.url} className="mt-1 w-full" aria-label="Candidate voice note" /> : (
        <Button size="sm" variant="secondary" onClick={load} loading={state.busy}>Load the voice note to play it</Button>
      )}
      {state.error && <p role="alert" className="mt-1 text-xs text-red-700">{state.error}</p>}
    </div>
  );
};

const Reply = ({ question, answer }) => {
  if (SCREENING.includes(question.type) && !answer) return <p className="mt-2 text-sm text-slate-500"><em>No written answer</em></p>;
  if (question.type === "url") return <div className="mt-2 rounded-lg bg-slate-50 p-2"><Links text={answer.text} /></div>;
  if (question.type === "yesno") {
    return (
      <div className="mt-2 rounded-lg bg-slate-50 p-2 text-sm text-slate-700">
        <strong>{answer.choice === "yes" ? "Yes" : answer.choice === "no" ? "No" : "No Yes/No choice"}</strong>
        {answer.text ? <p className="mt-1 whitespace-pre-wrap">{answer.text}</p> : null}
      </div>
    );
  }
  if (question.type === "date") return <p className="mt-2 rounded-lg bg-slate-50 p-2 text-sm text-slate-700">{new Date(`${answer.text}T00:00:00`).toLocaleDateString(undefined, { dateStyle: "long" })}</p>;
  return <p className="mt-2 whitespace-pre-wrap rounded-lg bg-slate-50 p-2 text-sm text-slate-700">{answer?.text || <em className="text-slate-500">No answer</em>}</p>;
};

const Answer = ({ question, index, answer, grade, mark, onMark, comment, onComment, applicationId, attempt, note }) => (
  <div className="rounded-xl border border-slate-200 p-3" data-testid={`answer-${index + 1}`}>
    <p className="text-xs font-semibold text-slate-500">Question {index + 1}{question.marks > 0 ? ` · ${question.marks} mark${question.marks === 1 ? "" : "s"}` : ""}</p>
    <p className="whitespace-pre-wrap text-sm font-semibold text-slate-800">{question.text}</p>
    {question.type === "written" || SCREENING.includes(question.type) ? <Reply question={question} answer={answer} /> : null}
    {question.type === "written" && (
      <label className="mt-2 flex items-center gap-2 text-xs font-semibold text-slate-600">Marks (of {question.marks})
        <input type="number" min="0" max={question.marks} step="0.5" aria-label={`Marks for question ${index + 1}`} value={mark ?? ""} onChange={(event) => onMark(event.target.value)} className="w-24 rounded-lg border border-slate-200 px-2 py-1 text-sm" />
        {grade?.score === null && <StatusBadge tone="amber">Waiting for marks</StatusBadge>}
      </label>
    )}
    {(question.type === "single" || question.type === "multiple") && (
      <>
        <ul className="mt-2 space-y-1">
          {question.options.map((option) => {
            const chosen = (answer?.options || []).includes(option.id);
            const correct = question.correct.includes(option.id);
            return (
              <li key={option.id} className={`rounded-lg px-2 py-1 text-sm ${correct ? "bg-emerald-50 text-emerald-900" : chosen ? "bg-red-50 text-red-800" : "text-slate-600"}`}>
                {option.text}{chosen ? " — chosen" : ""}{correct ? " (correct answer)" : ""}
              </li>
            );
          })}
        </ul>
        <p className="mt-1 text-xs font-semibold text-slate-600">Automatic score: {grade?.score ?? 0} of {question.marks}</p>
      </>
    )}
    {note && <VoiceNote applicationId={applicationId} attempt={attempt} questionId={question.id} note={note} />}
    <input aria-label={`Comment on question ${index + 1}`} placeholder="Comment (HR only)" value={comment || ""} onChange={(event) => onComment(event.target.value)} maxLength={2000} className="mt-2 w-full rounded-lg border border-slate-200 px-2 py-1 text-sm" />
  </div>
);

// Where this assessment stands, left to right.
const Steps = ({ steps }) => (
  <ol className="grid gap-2 sm:grid-cols-4" aria-label="Assessment progress">
    {steps.map(([name, done, detail], index) => (
      <li key={name} className={`flex items-start gap-2 rounded-xl border p-3 ${done ? "border-teal-200 bg-teal-50" : "border-slate-200 bg-slate-50"}`}>
        <span aria-hidden="true" className={`grid h-6 w-6 shrink-0 place-content-center rounded-full text-xs font-bold ${done ? "bg-teal-700 text-white" : "bg-slate-200 text-slate-600"}`}>{done ? <Check size={13} /> : index + 1}</span>
        <span className="min-w-0"><span className="block text-xs font-bold text-slate-800">{name}<span className="sr-only">{done ? ": done" : ": not yet"}</span></span><span className="block text-xs text-slate-500">{detail}</span></span>
      </li>
    ))}
  </ol>
);

const Tile = ({ label, value }) => (
  <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
    <dt className="text-xs font-semibold text-slate-500">{label}</dt>
    <dd className="text-lg font-bold tabular-nums text-slate-800">{value}</dd>
  </div>
);

const reviewOf = (assessment) => ({
  marks: assessment?.review?.marks || {},
  comments: assessment?.review?.comments || {},
  comment: assessment?.review?.comment || "",
  result: assessment?.review?.result || "",
});

export default function AssessmentDetail({ applicationId, questionnaires, results, onClose, onChanged }) {
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(null);
  const [link, setLink] = useState(null);
  const [chosen, setChosen] = useState("");
  const [review, setReview] = useState(reviewOf(null));

  const show = useCallback((data) => { setDetail(data); setReview(reviewOf(data.assessment)); setError(""); }, []);
  useEffect(() => {
    let current = true;
    getApplicationAssessment(applicationId)
      .then((response) => { if (current) show(response.data.data); })
      .catch((failure) => { if (current) setError(errorMessage(failure, "The assessment could not be loaded.")); });
    return () => { current = false; };
  }, [applicationId, show]);

  const run = async (name, work, fallback = "That did not work. Please try again.") => {
    setBusy(name);
    try {
      await work();
      onChanged();
    } catch (failure) {
      toast.error(errorMessage(failure, fallback), { theme: "dark" });
    } finally {
      setBusy(null);
    }
  };

  if (error) return <div className="space-y-3"><p role="alert" className="text-sm text-red-700">{error}</p><Button variant="secondary" onClick={onClose}>Back to the list</Button></div>;
  if (!detail) return <Loading variant="rows" label="Loading the assessment…" />;

  const assessment = detail.assessment;
  const live = assessment && assessment.status !== "Cancelled";
  const attempt = assessment ? [...assessment.attempts].reverse().find((item) => item.submittedAt) : null;
  const published = questionnaires.filter((item) => item.publishedVersion && !item.archived);

  const assign = () => run("assign", async () => show((await assignAssessment(applicationId, chosen || null)).data.data));
  const copy = () => run("link", async () => {
    const { data } = await createAssessmentLink(applicationId);
    setLink(data.data);
    try { await navigator.clipboard.writeText(data.data.url); toast.success("Link copied", { theme: "dark" }); }
    catch { toast.info("Copy the link shown on the page", { theme: "dark" }); }
    show((await getApplicationAssessment(applicationId)).data.data);
  });
  const email = () => run("email", async () => {
    const again = ["Sent", "Simulated"].includes(assessment.invitation?.status);
    if (!(await confirmAction(`This emails the candidate at ${detail.email || "their address"}.`, { title: again ? "Send the link again?" : "Email the assessment link?", confirmLabel: "Send email" }))) return;
    const { data } = await emailAssessmentLink(applicationId, again);
    const { result, detail: next } = data.data;
    toast[result.status === "Sent" ? "success" : "info"](result.status === "Sent" ? "Email sent" : result.reason || result.status, { theme: "dark" });
    show(next);
  });
  const cancel = () => run("cancel", async () => {
    if (!(await confirmAction("Every link already sent stops working. Answers already given are kept.", { title: "Cancel this assessment?", confirmLabel: "Cancel assessment", cancelLabel: "Keep it", tone: "danger" }))) return;
    setLink(null);
    show((await cancelAssessment(applicationId)).data.data);
  });
  const extend = () => run("extend", async () => { show((await extendAssessment(applicationId, 7)).data.data); toast.success("Link valid for 7 more days", { theme: "dark" }); });
  const another = () => run("attempt", async () => { show((await allowAssessmentAttempt(applicationId)).data.data); toast.success("Another attempt allowed", { theme: "dark" }); });
  const saveReview = () => run("review", async () => {
    const written = assessment.questions.filter((question) => question.type === "written");
    const marks = Object.fromEntries(written.map((question) => [question.id, review.marks[question.id] ?? ""]));
    const comments = Object.fromEntries(assessment.questions.map((question) => [question.id, review.comments[question.id] || ""]));
    show((await reviewAssessment(applicationId, { marks, comments, comment: review.comment, result: review.result || null })).data.data);
    toast.success("Review saved", { theme: "dark" });
  });
  const decide = (status) => run("status", async () => {
    const outcome = await decideApplication({ application: { id: applicationId, status: detail.applicationStatus }, status, who: detail.candidateName || "The application", jobTitle: detail.jobTitle });
    // "failed" also reloads: someone else may have changed it.
    if (outcome !== "cancelled") show((await getApplicationAssessment(applicationId)).data.data);
  });

  const outcome = assessmentOutcome(assessment);
  const sent = ["Sent", "Simulated"].includes(assessment?.invitation?.status);
  const grade = assessment?.grade;
  const steps = [
    ["Assigned", Boolean(live), live ? assessment.questionnaireName : "Choose a questionnaire"],
    ["Link given", Boolean(live && assessment.hasLink), sent ? "Emailed" : live && assessment.hasLink ? "Link created" : "Email or copy the link"],
    ["Submitted", Boolean(attempt), attempt ? when(attempt.submittedAt) : "Waiting for the candidate"],
    ["Reviewed", Boolean(attempt && assessment.result), assessment?.result || "Record a result"],
  ];

  return (
    <div className="space-y-4" data-testid="assessment-detail">
      <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={onClose}>Back to the list</Button>

      <div className={`${card} space-y-4`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="flex flex-wrap items-center gap-2 text-lg font-bold text-slate-800">
              {detail.candidateName || "Unnamed candidate"}
              <StatusBadge tone={ASSESSMENT_STATES[outcome.state].tone}>{ASSESSMENT_STATES[outcome.state].label}</StatusBadge>
            </h2>
            <p className="break-words text-sm text-slate-600">{detail.email || "No email"}{detail.phone ? ` · ${detail.phone}` : ""}</p>
            <p className="text-sm text-slate-600">Applied for <strong>{detail.jobTitle || "—"}</strong>{detail.department ? ` · ${detail.department}` : ""} on {when(detail.appliedAt)}</p>
            {detail.suggestedJobs?.length > 0 && <p className="text-xs text-slate-500">AI-suggested as also suitable (not applied): {detail.suggestedJobs.join(", ")}</p>}
          </div>
          <div className="space-y-2">
            <p className="flex items-center gap-2 text-xs font-semibold text-slate-600">
              Stage <span data-testid="stage"><StatusBadge tone="teal">{detail.stage}</StatusBadge></span>
            </p>
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-600">
              Application decision (HR)
              <StatusSelect label="Application decision" value={detail.applicationStatus} options={statusOptions(detail.applicationStatus)} onChange={decide} disabled={busy === "status"} />
            </div>
          </div>
        </div>
        <Steps steps={steps} />
      </div>

      <section className={`${card} space-y-4`} aria-label="Questionnaire and link">
        <h3 className={heading}>Questionnaire and link</h3>
        {!live && <p className="text-sm text-slate-600">{assessment ? "This assessment was cancelled." : "No questionnaire has been assigned yet."}</p>}
        {live && (
          <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["Questionnaire", `${assessment.questionnaireName} (version ${assessment.questionnaireVersion})`],
              ["Link", `${assessment.linkState} · valid until ${when(assessment.expiresAt)}`],
              ["Progress", `${assessment.status} · ${assessment.attempts.length} of ${assessment.attemptsAllowed} attempt(s) used`],
              ["Email", `${assessment.invitation?.status || (detail.acknowledgement?.status ? `Acknowledgement ${detail.acknowledgement.status}` : "Not sent")}${assessment.invitation?.reason ? ` — ${assessment.invitation.reason}` : ""}${assessment.invitation?.at ? ` · ${when(assessment.invitation.at)}` : ""}`],
            ].map(([name, value]) => (
              <div key={name}><dt className="text-xs font-semibold text-slate-500">{name}</dt><dd className="break-words text-slate-800">{value}</dd></div>
            ))}
          </dl>
        )}
        {(!live || !assessment.attempts.length) && (
          <div className="flex flex-wrap items-end gap-2">
            <label className="block min-w-56 flex-1 text-xs font-semibold text-slate-500 sm:max-w-md">{live ? "Change the questionnaire" : "Questionnaire to assign"}
              <select aria-label="Questionnaire" className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-normal text-slate-700" value={chosen} onChange={(event) => setChosen(event.target.value)}>
                <option value="">{live ? "Change the questionnaire…" : "The one for the applied position"}</option>
                {published.map((item) => <option key={item.id} value={item.id}>{item.name} — {item.position || item.department}</option>)}
              </select>
            </label>
            <Button size="sm" onClick={assign} loading={busy === "assign"} disabled={live && !chosen}>{live ? "Change" : "Assign questionnaire"}</Button>
          </div>
        )}
        {live && (
          <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
            <Button size="sm" icon={Mail} onClick={email} loading={busy === "email"}>{sent ? "Send again" : "Email the link"}</Button>
            <Button size="sm" variant="secondary" icon={Copy} onClick={copy} loading={busy === "link"}>Copy a link</Button>
            <Button size="sm" variant="secondary" onClick={extend} loading={busy === "extend"}>Extend 7 days</Button>
            {assessment.attempts.length >= assessment.attemptsAllowed && <Button size="sm" variant="secondary" onClick={another} loading={busy === "attempt"}>Allow another attempt</Button>}
            <span className="ml-auto"><Button size="sm" variant="danger" onClick={cancel} loading={busy === "cancel"}>Cancel assessment</Button></span>
          </div>
        )}
        {link && <p className="break-all rounded-lg bg-slate-50 p-2 font-mono text-xs text-slate-700" data-testid="assessment-link">{link.url}</p>}
      </section>

      {attempt && (
        <section className={`${card} space-y-4`} aria-label="Answers and review">
          <div>
            <h3 className={heading}>Answers and review</h3>
            <p className="text-sm text-slate-600">Submitted {when(attempt.submittedAt)}{attempt.submittedBy === "time limit" ? " automatically when the time ran out" : ""} (attempt {attempt.number}).</p>
          </div>
          {grade.max === 0 && <p className="text-sm text-slate-600">This is a screening questionnaire: it has no marks and decides nothing. Read the answers, then record your review below. The application stays as it is until you change it.</p>}
          {grade.max > 0 && (
            <>
              <dl className="grid gap-2 sm:grid-cols-4">
                <Tile label="Automatic score" value={`${grade.objectiveScore} of ${grade.objectiveTotal}`} />
                <Tile label="Written (HR)" value={grade.writtenTotal > 0 ? (grade.writtenPending ? "Waiting" : `${grade.writtenScore} of ${grade.writtenTotal}`) : "None"} />
                <Tile label="Total" value={grade.writtenPending ? "Waiting" : `${grade.total} of ${grade.max}`} />
                <Tile label="Percentage" value={outcome.percent === null ? "—" : `${outcome.percent}%`} />
              </dl>
              {grade.meetsPassMark !== null && <StatusBadge tone={grade.meetsPassMark ? "green" : "amber"}>{grade.meetsPassMark ? "Meets the pass mark" : "Below the pass mark"}</StatusBadge>}
            </>
          )}
          <div className="space-y-3">
            {assessment.questions.map((question, index) => (
              <Answer
                key={question.id}
                question={question}
                index={index}
                answer={attempt.answers[question.id]}
                applicationId={applicationId}
                attempt={attempt.number}
                note={attempt.audio?.[question.id]}
                grade={grade.perQuestion[question.id]}
                mark={review.marks[question.id]}
                onMark={(value) => setReview((current) => ({ ...current, marks: { ...current.marks, [question.id]: value } }))}
                comment={review.comments[question.id]}
                onComment={(value) => setReview((current) => ({ ...current, comments: { ...current.comments, [question.id]: value } }))}
              />
            ))}
          </div>
          <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-500">HR comments</span>
            <textarea rows={3} value={review.comment} onChange={(event) => setReview((current) => ({ ...current, comment: event.target.value }))} maxLength={2000} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
          </label>
          <div className="sticky bottom-2 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white/95 p-3 shadow-sm backdrop-blur">
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">Assessment result
              <select value={review.result} onChange={(event) => setReview((current) => ({ ...current, result: event.target.value }))} className="rounded-xl border border-slate-200 px-3 py-2 text-sm">
                <option value="">Not decided</option>
                {results.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </label>
            <Button icon={Save} onClick={saveReview} loading={busy === "review"}>Save review</Button>
            <span className="text-xs text-slate-500">The result does not change the application; use “Application decision” for that.</span>
          </div>
        </section>
      )}

      <section className={card} aria-label="History">
        <h3 className={heading}>History</h3>
        <ol className="mt-2 space-y-1 text-sm text-slate-700" data-testid="stage-history">
          {detail.timeline.map((step, index) => (
            <li key={`${step.stage}-${index}`}><span className="text-slate-500">{when(step.at)}</span> · <strong>{step.stage}</strong>{step.note ? ` — ${step.note}` : ""}{step.by ? ` (${step.by})` : ""}</li>
          ))}
        </ol>
        {assessment?.history?.length > 0 && (
          <details className="mt-3 text-sm text-slate-600">
            <summary className="cursor-pointer text-xs font-semibold">Assessment and review history</summary>
            <ol className="mt-2 space-y-1">
              {assessment.history.map((entry, index) => (
                <li key={`${entry.at}-${index}`}>{when(entry.at)} · {entry.action} ({entry.by}){entry.details?.result ? ` — ${entry.details.result}` : ""}{entry.details?.total !== undefined ? `, ${entry.details.total} of ${entry.details.of} marks` : ""}</li>
              ))}
            </ol>
          </details>
        )}
      </section>
    </div>
  );
}
