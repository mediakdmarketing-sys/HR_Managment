// HR writes one questionnaire. Saving keeps a draft; publishing makes a new version, and
// assessments already assigned keep the version they were given.
import { useState } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, Eye, Pencil, Plus, Save, Send, Trash2 } from "lucide-react";
import { publishQuestionnaire, saveQuestionnaire } from "../../api/assessmentApi";
import { toast } from "../../utils/toast";
import { errorMessage } from "../../utils/friendlyMessage";
import Button from "../ui/Button";
import StatusBadge from "../ui/StatusBadge";
import { confirmAction } from "../../utils/confirm";

const TYPES = {
  single: "Multiple choice (one answer)", multiple: "Multiple select (several answers)", written: "Written answer",
  short: "Short text", long: "Long text", url: "Web link(s)", yesno: "Yes / No", date: "Date",
};
// Answers HR only reads: no marks, no correct answer; a voice note may be allowed.
const SCREENING = ["short", "long", "url", "yesno", "date"];
const CHOICES = ["single", "multiple"];
const field = "w-full rounded-xl border border-slate-200 px-3 py-2 text-sm";
const label = "mb-1 block text-xs font-semibold text-slate-500";
const newId = (prefix) => `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 8)}`;
const SHORT_TYPES = { single: "One answer", multiple: "Several answers", written: "Written", short: "Short text", long: "Long text", url: "Web link", yesno: "Yes / No", date: "Date" };
const card = "rounded-2xl border border-slate-200 bg-white p-5";
const newOption = () => ({ id: newId("o"), text: "" });
// Changing a question's type keeps its wording and its required setting; what only belongs to the old type is dropped.
const retype = (question, type) => {
  const base = { id: question.id, type, text: question.text, required: question.required };
  if (CHOICES.includes(type)) {
    const options = CHOICES.includes(question.type) && question.options?.length ? question.options : [newOption(), newOption()];
    const correct = CHOICES.includes(question.type) ? (type === "single" ? (question.correct || []).slice(0, 1) : question.correct || []) : [];
    return { ...base, marks: Number(question.marks) > 0 ? question.marks : 1, options, correct };
  }
  if (SCREENING.includes(type)) return { ...base, marks: 0, audio: SCREENING.includes(question.type) && question.audio === true };
  return { ...base, marks: Number(question.marks) > 0 ? question.marks : 1 };
};
const newQuestion = (type) => ({
  id: newId("q"), type, text: "", marks: SCREENING.includes(type) ? 0 : 1, required: type !== "url",
  ...(CHOICES.includes(type) ? { options: [newOption(), newOption()], correct: [] } : {}),
  ...(SCREENING.includes(type) ? { audio: false } : {}),
});

const draftOf = (item) => ({
  name: item?.name || "",
  department: item?.department || "",
  position: item?.position || "",
  instructions: item?.instructions || "",
  timeLimitMinutes: item?.timeLimitMinutes ?? "",
  maxAttempts: item?.maxAttempts ?? 1,
  passRule: { type: item?.passRule?.type || "none", value: item?.passRule?.value ?? "" },
  questions: item?.questions || [],
});

const Section = ({ number, title, hint, children }) => (
  <section className={card} aria-label={title}>
    <h3 className="flex items-center gap-2 text-sm font-bold text-slate-800">
      <span aria-hidden="true" className="grid h-6 w-6 place-content-center rounded-full bg-teal-700 text-xs text-white">{number}</span>{title}
    </h3>
    {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    <div className="mt-4">{children}</div>
  </section>
);

// The questionnaire as a candidate will meet it. Nothing can be filled in and no correct answer is shown.
const Preview = ({ draft }) => (
  <section className={`${card} space-y-4`} data-testid="questionnaire-preview" aria-label="Candidate preview">
    <div>
      <h3 className="text-base font-bold text-slate-800">{draft.name || "Unnamed questionnaire"}</h3>
      <p className="text-xs text-slate-500">{draft.timeLimitMinutes ? `${draft.timeLimitMinutes} minutes` : "No time limit"} · {draft.maxAttempts} attempt(s)</p>
      {draft.instructions && <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{draft.instructions}</p>}
    </div>
    <ol className="space-y-3">
      {draft.questions.map((question, index) => (
        <li key={question.id} className="rounded-xl border border-slate-200 p-3">
          <p className="whitespace-pre-wrap text-sm font-semibold text-slate-800">{index + 1}. {question.text || "(no wording yet)"}{question.required && <span className="text-red-600"> *</span>}</p>
          {CHOICES.includes(question.type) ? (
            <ul className="mt-2 space-y-1 text-sm text-slate-600">
              {question.options.map((option) => <li key={option.id}>{question.type === "single" ? "○" : "☐"} {option.text || "(empty option)"}</li>)}
            </ul>
          ) : <p className="mt-2 rounded-lg border border-dashed border-slate-300 px-3 py-2 text-xs text-slate-500">{TYPES[question.type]}{question.audio ? " or a voice note" : ""}</p>}
        </li>
      ))}
    </ol>
    {!draft.questions.length && <p className="text-sm text-slate-500">No questions yet.</p>}
  </section>
);

export default function QuestionnaireEditor({ questionnaire, departments, positions, onSaved, onClose }) {
  const [saved, setSaved] = useState(questionnaire);
  const [draft, setDraft] = useState(() => draftOf(questionnaire));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(null);
  const [preview, setPreview] = useState(false);
  const total = draft.questions.reduce((sum, question) => sum + (Number(question.marks) || 0), 0);

  const change = (next) => { setDraft((current) => ({ ...current, ...next })); setDirty(true); };
  const changeQuestion = (index, next) => change({ questions: draft.questions.map((question, position) => (position === index ? { ...question, ...next } : question)) });
  const move = (index, by) => {
    const questions = [...draft.questions];
    [questions[index], questions[index + by]] = [questions[index + by], questions[index]];
    change({ questions });
  };

  const save = async () => {
    const response = await saveQuestionnaire(saved?.id || null, draft);
    const item = response.data.data;
    setSaved(item);
    setDraft(draftOf(item));
    setDirty(false);
    onSaved();
    return item;
  };
  const run = async (name, work, done) => {
    setBusy(name);
    try {
      await work();
      toast.success(done, { theme: "dark" });
    } catch (error) {
      toast.error(errorMessage(error, "The questionnaire could not be saved."), { theme: "dark" });
    } finally {
      setBusy(null);
    }
  };
  const close = async () => {
    if (dirty && !(await confirmAction("The changes you made since the last save will be lost.", { title: "Leave without saving?", confirmLabel: "Discard changes", cancelLabel: "Keep editing", tone: "danger" }))) return;
    onClose();
  };
  const add = (type) => change({ questions: [...draft.questions, newQuestion(type)] });
  const jump = (id) => document.getElementById(`question-card-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  const publish = () => run("publish", async () => {
    const item = dirty || !saved ? await save() : saved;
    const response = await publishQuestionnaire(item.id);
    setSaved(response.data.data);
    onSaved();
  }, "Published");

  const state = saved?.archived ? "Unpublished" : saved?.publishedVersion ? "Published" : "Draft";

  return (
    <div className="space-y-4" data-testid="questionnaire-editor">
      <div className="z-20 flex flex-wrap sm:sticky sm:top-20 items-center gap-2 rounded-2xl border border-slate-200 bg-white/95 p-3 shadow-sm backdrop-blur">
        <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={close}>Back to the list</Button>
        <div className="min-w-40 flex-1">
          <h2 className="flex flex-wrap items-center gap-2 text-base font-bold text-slate-800">
            {saved ? saved.name : "New questionnaire"}
            <StatusBadge tone={state === "Published" ? "green" : state === "Draft" ? "amber" : "slate"}>{state}{saved?.publishedVersion ? ` v${saved.publishedVersion}` : ""}</StatusBadge>
          </h2>
          <p className="text-xs text-slate-500">
            {draft.questions.length} questions · {total} marks
            {dirty ? " · unsaved changes" : saved?.hasUnpublishedChanges && saved?.publishedVersion ? " · saved changes are not published yet" : ""}
          </p>
        </div>
        <Button size="sm" variant="secondary" icon={preview ? Pencil : Eye} onClick={() => setPreview(!preview)}>{preview ? "Edit" : "Preview"}</Button>
        <Button size="sm" icon={Save} variant="secondary" onClick={() => run("save", save, "Draft saved")} loading={busy === "save"} disabled={!dirty && Boolean(saved)}>Save draft</Button>
        <Button size="sm" icon={Send} onClick={publish} loading={busy === "publish"} disabled={Boolean(saved?.publishedVersion) && !dirty && !saved?.hasUnpublishedChanges && !saved?.archived}>Publish</Button>
      </div>

      {saved?.archived && <p className="text-sm text-slate-600">Unpublished: not given to new candidates.</p>}
      {saved?.publishedVersion > 0 && <p className="text-xs text-slate-500">Publishing again makes a new version. Candidates already assigned keep the version they were given.</p>}
      {saved?.problems?.length > 0 && !dirty && (
        <div role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-semibold">To confirm before publishing:</p>
          <ul className="list-disc pl-5">{saved.problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>
        </div>
      )}

      {preview ? <Preview draft={draft} /> : (
        <>
          <Section number="1" title="Details" hint="What it is called and who receives it.">
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block"><span className={label}>Questionnaire name</span>
                <input className={field} value={draft.name} onChange={(event) => change({ name: event.target.value })} maxLength={120} />
              </label>
              <label className="block"><span className={label}>Department</span>
                <input className={field} list="assessment-departments" value={draft.department} onChange={(event) => change({ department: event.target.value })} maxLength={80} />
                <datalist id="assessment-departments">{departments.map((item) => <option key={item} value={item} />)}</datalist>
              </label>
              <label className="block"><span className={label}>Job position (empty: every position in the department)</span>
                <input className={field} list="assessment-positions" value={draft.position} onChange={(event) => change({ position: event.target.value })} maxLength={120} />
                <datalist id="assessment-positions">{positions.filter((item) => !draft.department || item.department === draft.department).map((item) => <option key={item.title} value={item.title} />)}</datalist>
              </label>
            </div>
          </Section>

          <Section number="2" title="Rules and instructions" hint="The pass mark is a guide for HR and never changes an application.">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="block"><span className={label}>Time limit in minutes (empty: none)</span>
                <input className={field} type="number" min="1" max="240" value={draft.timeLimitMinutes} onChange={(event) => change({ timeLimitMinutes: event.target.value })} />
              </label>
              <label className="block"><span className={label}>Attempts allowed</span>
                <input className={field} type="number" min="1" max="5" value={draft.maxAttempts} onChange={(event) => change({ maxAttempts: event.target.value })} />
              </label>
              <label className="block"><span className={label}>Pass mark</span>
                <select className={field} value={draft.passRule.type} onChange={(event) => change({ passRule: { type: event.target.value, value: "" } })}>
                  <option value="none">Not set</option>
                  <option value="percentage">Percentage</option>
                  <option value="marks">Marks</option>
                </select>
              </label>
              <label className="block"><span className={label}>Value</span>
                <input className={field} type="number" min="0" disabled={draft.passRule.type === "none"} value={draft.passRule.value ?? ""} onChange={(event) => change({ passRule: { ...draft.passRule, value: event.target.value } })} />
              </label>
            </div>
            <label className="mt-3 block"><span className={label}>Instructions shown to the candidate</span>
              <textarea className={field} rows={3} value={draft.instructions} onChange={(event) => change({ instructions: event.target.value })} maxLength={4000} />
            </label>
          </Section>

          <Section number="3" title="Questions" hint="Candidates see them in this order.">
            <details className="mb-4 rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
              <summary className="cursor-pointer font-semibold">How marking works</summary>
              <p className="mt-2">Short text, long text, web link, yes/no and date questions are read by HR: they carry no marks and decide nothing. One-answer and several-answer questions are marked automatically, with full marks only for exactly the correct choice (no part marks, no negative marks). Written answers are marked by HR.</p>
            </details>
            <div className="grid gap-4 lg:grid-cols-[14rem_minmax(0,1fr)]">
              <nav aria-label="Question list" className="hidden max-h-[70vh] self-start overflow-y-auto lg:sticky lg:top-44 lg:block">
                <ol className="space-y-1 text-xs">
                  {draft.questions.map((question, index) => (
                    <li key={question.id}>
                      <button type="button" onClick={() => jump(question.id)} className="w-full truncate rounded-lg px-2 py-1.5 text-left text-slate-600 hover:bg-slate-100">
                        <span className="font-bold text-slate-800">{index + 1}.</span> {question.text || <em className="text-amber-700">No wording yet</em>}
                      </button>
                    </li>
                  ))}
                </ol>
              </nav>
              <div className="min-w-0 space-y-3">
                {draft.questions.map((question, index) => (
                  <fieldset key={question.id} id={`question-card-${question.id}`} className="scroll-mt-44 space-y-3 rounded-2xl border border-slate-200 p-4" data-testid="editor-question">
                    <legend className="px-1 text-xs font-semibold text-slate-500">Question {index + 1}</legend>
                    <div className="flex flex-wrap items-end gap-3">
                      <label className="block min-w-52 flex-1"><span className={label}>Answer type</span>
                        <select aria-label={`Question ${index + 1} answer type`} className={field} value={question.type} onChange={(event) => change({ questions: draft.questions.map((item, position) => (position === index ? retype(item, event.target.value) : item)) })}>
                          {Object.entries(TYPES).map(([type, text]) => <option key={type} value={type}>{text}</option>)}
                        </select>
                      </label>
                      <span className="flex gap-1">
                        <Button size="sm" variant="secondary" icon={ArrowUp} aria-label={`Move question ${index + 1} up`} title="Move up" disabled={index === 0} onClick={() => move(index, -1)} />
                        <Button size="sm" variant="secondary" icon={ArrowDown} aria-label={`Move question ${index + 1} down`} title="Move down" disabled={index === draft.questions.length - 1} onClick={() => move(index, 1)} />
                        <Button size="sm" variant="danger" icon={Trash2} aria-label={`Remove question ${index + 1}`} title="Remove question" onClick={() => change({ questions: draft.questions.filter((item) => item.id !== question.id) })} />
                      </span>
                    </div>
                    <textarea aria-label={`Question ${index + 1} text`} placeholder="Type the question" className={field} rows={2} value={question.text} onChange={(event) => changeQuestion(index, { text: event.target.value })} maxLength={2000} />
                    {CHOICES.includes(question.type) && (
                      <div className="space-y-2">
                        <p className="text-xs font-semibold text-slate-500">Answer options: tick the correct answer{question.type === "multiple" ? "s" : ""}.</p>
                        {question.options.map((option, position) => (
                          <div key={option.id} className={`flex items-center gap-2 rounded-xl p-1 ${question.correct.includes(option.id) ? "bg-emerald-50" : ""}`}>
                            <input
                              type={question.type === "single" ? "radio" : "checkbox"}
                              name={`correct-${question.id}`}
                              aria-label={`Question ${index + 1} option ${position + 1} is correct`}
                              checked={question.correct.includes(option.id)}
                              onChange={(event) => changeQuestion(index, {
                                correct: question.type === "single" ? [option.id]
                                  : event.target.checked ? [...question.correct, option.id] : question.correct.filter((item) => item !== option.id),
                              })}
                              className="h-4 w-4 shrink-0 accent-teal-700"
                            />
                            <input aria-label={`Question ${index + 1} option ${position + 1}`} placeholder={`Option ${position + 1}`} className={field} value={option.text} maxLength={500} onChange={(event) => changeQuestion(index, { options: question.options.map((item) => (item.id === option.id ? { ...item, text: event.target.value } : item)) })} />
                            <Button size="sm" variant="ghost" icon={Trash2} aria-label={`Remove option ${position + 1} of question ${index + 1}`} disabled={question.options.length <= 2} onClick={() => changeQuestion(index, { options: question.options.filter((item) => item.id !== option.id), correct: question.correct.filter((item) => item !== option.id) })} />
                          </div>
                        ))}
                        {question.options.length < 12 && <Button size="sm" variant="ghost" icon={Plus} onClick={() => changeQuestion(index, { options: [...question.options, newOption()] })}>Add option</Button>}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-4 border-t border-slate-100 pt-3">
                      {!SCREENING.includes(question.type) && (
                        <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">Marks
                          <input aria-label={`Question ${index + 1} marks`} type="number" min="0" max="100" step="0.5" className="w-20 rounded-lg border border-slate-200 px-2 py-1 text-sm" value={question.marks ?? ""} onChange={(event) => changeQuestion(index, { marks: event.target.value })} />
                        </label>
                      )}
                      {SCREENING.includes(question.type) && (
                        <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                          <input type="checkbox" checked={question.audio === true} onChange={(event) => changeQuestion(index, { audio: event.target.checked })} /> Also accepts a voice note
                        </label>
                      )}
                      <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                        <input type="checkbox" checked={question.required} onChange={(event) => changeQuestion(index, { required: event.target.checked })} /> Required
                      </label>
                      <span className="ml-auto text-xs text-slate-400">{SHORT_TYPES[question.type]}</span>
                    </div>
                  </fieldset>
                ))}
                <div className="rounded-2xl border border-dashed border-slate-300 p-4">
                  <p className="mb-2 text-xs font-bold text-slate-600">{draft.questions.length ? "Add another question" : "Add your first question"}</p>
                  <div className="flex flex-wrap gap-2">
                    {Object.entries(TYPES).map(([type, text]) => <Button key={type} size="sm" variant="secondary" icon={Plus} onClick={() => add(type)}>{text}</Button>)}
                  </div>
                </div>
              </div>
            </div>
          </Section>
        </>
      )}
    </div>
  );
}
