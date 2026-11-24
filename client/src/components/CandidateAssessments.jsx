// Candidate page: the assessment of each application with its score, and the detailed results.
// Every figure comes from the saved submission as the server returns it; nothing is estimated here.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getApplicationAssessment } from "../api/assessmentApi";
import { ASSESSMENT_STATES, assessmentOutcome } from "../utils/assessmentScore";
import { errorMessage } from "../utils/friendlyMessage";
import { parseLinks } from "../utils/links";
import Button from "./ui/Button";
import Modal from "./ui/Modal";
import StatusBadge from "./ui/StatusBadge";
import { Loading } from "./ui/Loader";
import { formatDateTime } from "../utils/userTime.js";

const when = (value) => (value ? formatDateTime(value) : "—");
const CHOICES = ["single", "multiple"];

const scoreText = (assessment, outcome) => {
  if (outcome.state === "marking") return "Waiting for written marks";
  if (!outcome.attempt) return "No score yet";
  if (outcome.max === null) return "Not scored (screening questions)";
  return `${outcome.score} / ${outcome.max}`;
};

const Submitted = ({ question, answer, note }) => {
  const nothing = <em className="text-slate-500">No answer</em>;
  let shown = nothing;
  if (CHOICES.includes(question.type)) {
    const chosen = question.options.filter((option) => (answer?.options || []).includes(option.id)).map((option) => option.text);
    if (chosen.length) shown = chosen.join(", ");
  } else if (question.type === "url" && answer?.text) {
    const { links, bad } = parseLinks(answer.text);
    shown = [
      ...links.map((link) => <a key={link} href={link} target="_blank" rel="noopener noreferrer" className="block break-all font-semibold text-teal-700 underline">{link}</a>),
      ...bad.map((text) => <span key={text} className="block break-all">{text}</span>),
    ];
  } else if (question.type === "yesno" && (answer?.choice || answer?.text)) {
    shown = [answer.choice === "yes" ? "Yes" : answer.choice === "no" ? "No" : "No Yes/No choice", answer.text].filter(Boolean).join(". ");
  } else if (answer?.text) shown = answer.text;
  return <div className="whitespace-pre-wrap break-words text-slate-800">{shown}{note && <span className="block text-xs text-slate-500">A voice note was recorded: open the assessment to play it.</span>}</div>;
};

const Results = ({ application, assessment, outcome, onClose }) => {
  const { attempt } = outcome;
  return (
    <Modal size="lg" title={assessment.questionnaireName} description={`Version ${assessment.questionnaireVersion} · ${application.jobTitle || "Application"} · completed ${when(outcome.completedAt)}`} onClose={onClose}>
      <dl className="grid gap-2 sm:grid-cols-4" data-testid="result-totals">
        {[["Total marks", scoreText(assessment, outcome)], ["Percentage", outcome.percent === null ? "—" : `${outcome.percent}%`], ["Completed", when(outcome.completedAt)], ["HR result", assessment.result || "Not decided"]].map(([label, value]) => (
          <div key={label} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
            <dt className="text-xs font-semibold text-slate-500">{label}</dt>
            <dd className="text-sm font-bold text-slate-800">{value}</dd>
          </div>
        ))}
      </dl>
      {outcome.unanswered > 0 && <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{outcome.unanswered} required question(s) were left unanswered when it was submitted.</p>}
      <ol className="mt-4 space-y-3">
        {assessment.questions.map((question, index) => {
          const grade = assessment.grade.perQuestion[question.id];
          const correct = CHOICES.includes(question.type) ? question.options.filter((option) => question.correct.includes(option.id)).map((option) => option.text).join(", ") : "";
          return (
            <li key={question.id} className="space-y-2 rounded-xl border border-slate-200 p-3 text-sm" data-testid={`result-${index + 1}`}>
              <p className="whitespace-pre-wrap font-semibold text-slate-800">{index + 1}. {question.text}</p>
              <div><span className="text-xs font-semibold text-slate-500">Candidate’s answer</span><Submitted question={question} answer={attempt.answers[question.id]} note={attempt.audio?.[question.id]} /></div>
              {correct && <p><span className="block text-xs font-semibold text-slate-500">Correct answer</span><span className="text-emerald-800">{correct}</span></p>}
              <p className="text-xs font-semibold text-slate-600">
                {grade?.response ? "Read by HR: no marks" : `Marks: ${grade?.score ?? "waiting"} of ${question.marks}`}
              </p>
              {assessment.review?.comments?.[question.id] && <p className="text-xs text-slate-500">HR comment: {assessment.review.comments[question.id]}</p>}
            </li>
          );
        })}
      </ol>
    </Modal>
  );
};

const Row = ({ application }) => {
  const [state, setState] = useState({ detail: null, error: "" });
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let active = true;
    getApplicationAssessment(application.id)
      .then((response) => { if (active) setState({ detail: response.data.data, error: "" }); })
      .catch((error) => { if (active) setState({ detail: null, error: errorMessage(error, "The assessment could not be loaded.") }); });
    return () => { active = false; };
  }, [application.id]);

  const { detail, error } = state;
  if (error) return <li role="alert" className="text-sm text-red-700">{error}</li>;
  if (!detail) return <li><Loading variant="rows" label="Loading the assessment…" /></li>;
  const assessment = detail.assessment;
  const outcome = assessmentOutcome(assessment);
  const kind = ASSESSMENT_STATES[outcome.state];
  return (
    <li className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl border border-slate-200 p-4" data-testid={`candidate-assessment-${application.id}`}>
      <div className="min-w-48 flex-1">
        <p className="text-sm font-bold text-slate-800">{assessment?.questionnaireName || "No assessment assigned"}</p>
        <p className="text-xs text-slate-500">{detail.jobTitle || "Application"}{outcome.completedAt ? ` · completed ${when(outcome.completedAt)}` : ""}</p>
        <p className="mt-1"><StatusBadge tone={kind.tone}>{kind.label}</StatusBadge></p>
      </div>
      {assessment && (
        <div className="text-right">
          <p className={outcome.score === null ? "text-sm font-semibold text-slate-500" : "text-2xl font-bold tabular-nums text-slate-800"} data-testid="assessment-score">{scoreText(assessment, outcome)}</p>
          {outcome.percent !== null && <p className="text-sm font-semibold text-teal-700" data-testid="assessment-percent">{outcome.percent}%</p>}
          {assessment.result && <p className="text-xs text-slate-500">HR result: {assessment.result}</p>}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {outcome.attempt && <Button size="sm" onClick={() => setOpen(true)}>View detailed results</Button>}
        <Link to={`/recruitment/assessments?application=${encodeURIComponent(application.id)}`} className="action-btn">{assessment ? "Open assessment" : "Assign an assessment"}</Link>
      </div>
      {open && <Results application={detail} assessment={assessment} outcome={outcome} onClose={() => setOpen(false)} />}
    </li>
  );
};

export default function CandidateAssessments({ applications }) {
  return (
    <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/70" aria-label="Assessments">
      <h3 className="mb-3 text-sm font-bold text-slate-800">Assessments</h3>
      {applications.length
        ? <ul className="space-y-3">{applications.map((application) => <Row key={application.id} application={application} />)}</ul>
        : <p className="text-sm text-slate-500">This candidate has no application, so there is no assessment.</p>}
    </section>
  );
}
