// HR settings for the department-wise CV acknowledgement: common message and questions, one
// question list per department (and optionally per job position), and a preview of the exact
// message. Nothing about any department is built in; HR writes every question.
import { useCallback, useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Eye, ListChecks, Plus, Save, Trash2 } from "lucide-react";
import { deleteAckSet, getAckQuestions, previewAckMessage, saveAckCommon, saveAckSet } from "../api/recruitmentApi";
import { departmentState, findSet, moveQuestion, newQuestion, QUESTION_KIND_LABELS, questionProblem } from "../utils/ackQuestions";
import { confirmAction } from "../utils/confirm";
import { toast } from "../utils/toast";
import Button from "./ui/Button";
import Collapsible from "./ui/Collapsible";
import { Loading } from "./ui/Loader";
import Modal from "./ui/Modal";
import StatusBadge from "./ui/StatusBadge";
import Switch from "./ui/Switch";

const errorOf = (error, fallback) => error?.response?.data?.message || error?.message || fallback;
const field = "w-full rounded-xl border border-slate-200 px-3 py-2 text-sm";
const label = "mb-1 block text-xs font-semibold text-slate-500";

function QuestionList({ questions, onChange, common = false, name }) {
  const update = (index, patch) => onChange(questions.map((question, at) => (at === index ? { ...question, ...patch } : question)));
  return (
    <div className="space-y-3">
      {!questions.length && <p className="rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-600">No questions yet.</p>}
      <ol className="space-y-3">
        {questions.map((question, index) => {
          const of = `${name} question ${index + 1}`;
          return (
            <li key={question.id} data-testid="ack-question" className="rounded-xl border border-slate-200 p-3">
              <div className="grid gap-2 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]">
                <label className="block"><span className={label}>Heading (optional)</span>
                  <input aria-label={`Heading of ${of}`} value={question.label} maxLength={60} onChange={(event) => update(index, { label: event.target.value })} className={field} placeholder="e.g. Availability" />
                </label>
                <label className="block"><span className={label}>Question {index + 1}</span>
                  <textarea aria-label={`Text of ${of}`} value={question.text} maxLength={600} rows={2} onChange={(event) => update(index, { text: event.target.value })} className={field} />
                </label>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
                <label className="flex min-w-0 max-w-full items-center gap-1.5 text-xs font-semibold text-slate-600"><span className="shrink-0">Answer type</span>
                  <select aria-label={`Answer type of ${of}`} value={question.kind} onChange={(event) => update(index, { kind: event.target.value })} className="min-w-0 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs">
                    {Object.entries(QUESTION_KIND_LABELS).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
                  </select>
                </label>
                {common && (
                  <label className="flex min-w-0 max-w-full items-center gap-1.5 text-xs font-semibold text-slate-600"><span className="shrink-0">Asked</span>
                    <select aria-label={`Position of ${of}`} value={question.placement || "start"} onChange={(event) => update(index, { placement: event.target.value })} className="min-w-0 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs">
                      <option value="start">Before department questions</option>
                      <option value="end">After department questions</option>
                    </select>
                  </label>
                )}
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600"><input type="checkbox" aria-label={`Required: ${of}`} checked={question.required} onChange={(event) => update(index, { required: event.target.checked })} />Required</label>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600"><input type="checkbox" aria-label={`Enabled: ${of}`} checked={question.enabled !== false} onChange={(event) => update(index, { enabled: event.target.checked })} />Enabled</label>
                <span className="ml-auto flex gap-1">
                  <Button size="sm" variant="secondary" icon={ArrowUp} aria-label={`Move ${of} up`} disabled={index === 0} onClick={() => onChange(moveQuestion(questions, index, -1))} />
                  <Button size="sm" variant="secondary" icon={ArrowDown} aria-label={`Move ${of} down`} disabled={index === questions.length - 1} onClick={() => onChange(moveQuestion(questions, index, 1))} />
                  <Button size="sm" variant="danger" icon={Trash2} aria-label={`Delete ${of}`} onClick={() => onChange(questions.filter((_, at) => at !== index))} />
                </span>
              </div>
            </li>
          );
        })}
      </ol>
      <Button size="sm" variant="secondary" icon={Plus} disabled={questions.length >= 30} onClick={() => onChange([...questions, newQuestion(common)])}>Add question</Button>
    </div>
  );
}

const commonDraft = (common) => ({
  enabled: common.enabled, intro: common.intro, closing: common.closing, signature: common.signature, questions: common.questions,
});
const setDraft = (set) => ({ ready: set?.ready === true, questions: set?.questions || [] });

export default function AcknowledgementQuestions() {
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [common, setCommon] = useState(null);
  const [target, setTarget] = useState({ department: "", position: "" });
  const [draft, setDraftState] = useState(setDraft(null));
  const [busy, setBusy] = useState("");
  const [preview, setPreview] = useState(null);

  // Reads the saved configuration. `keep` leaves the drafts on screen as they are.
  const load = useCallback(async () => {
    const response = await getAckQuestions();
    setData(response.data.data);
    return response.data.data;
  }, []);

  useEffect(() => {
    let current = true;
    getAckQuestions()
      .then((response) => {
        if (!current) return;
        setData(response.data.data);
        setCommon(commonDraft(response.data.data.common));
      })
      .catch((error) => { if (current) setLoadError(errorOf(error, "The acknowledgement questions could not be loaded.")); });
    return () => { current = false; };
  }, []);

  if (loadError) return <p role="alert" className="alert alert-error">{loadError}</p>;
  if (!data || !common) return <Loading variant="rows" label="Loading acknowledgement questions…" />;

  const saved = target.department ? findSet(data.sets, target.department, target.position) : null;
  const dirty = Boolean(target.department) && JSON.stringify(draft) !== JSON.stringify(setDraft(saved));
  const commonDirty = JSON.stringify(common) !== JSON.stringify(commonDraft(data.common));
  const positions = [...new Set([
    ...data.positions.filter((row) => row.department.trim().toLowerCase() === target.department.toLowerCase()).map((row) => row.title),
    ...data.sets.filter((set) => set.position && set.department.toLowerCase() === target.department.toLowerCase()).map((set) => set.position),
  ])].sort((a, b) => a.localeCompare(b));

  const choose = async (department, position = "") => {
    if (dirty && !(await confirmAction("The unsaved changes to this question list will be lost.", { title: "Discard changes?", confirmLabel: "Discard", tone: "danger" }))) return;
    setTarget({ department, position });
    setDraftState(setDraft(department ? findSet(data.sets, department, position) : null));
  };

  const run = async (kind, work, success) => {
    if (busy) return;
    setBusy(kind);
    try {
      await work();
      if (success) toast.success(success);
    } catch (error) {
      toast.error(errorOf(error, "That could not be done. Please try again."));
    } finally { setBusy(""); }
  };

  const saveCommonSection = (next = common) => run("common", async () => {
    const problem = questionProblem(next.questions);
    if (problem) throw new Error(`Common questions: ${problem}`);
    const response = await saveAckCommon(next);
    setCommon(commonDraft(response.data.data));
    await load();
  }, "Common message saved");

  const toggle = async (enabled) => {
    if (enabled && !(await confirmAction("Acknowledgements will then use each job department's questions. A department without a finished list gets no email, and HR is told to complete it.", { title: "Use department-wise questions?", confirmLabel: "Turn on" }))) return;
    // Only the switch is saved; unsaved wording stays on screen.
    await run("common", async () => {
      await saveAckCommon({ ...commonDraft(data.common), enabled });
      setCommon((current) => ({ ...current, enabled }));
      await load();
    }, enabled ? "Department-wise questions turned on" : "Department-wise questions turned off");
  };

  const saveSetSection = () => run("set", async () => {
    const problem = questionProblem(draft.questions);
    if (problem) throw new Error(problem);
    const response = await saveAckSet({ department: target.department, position: target.position || null, ...draft });
    setDraftState(setDraft(response.data.data));
    await load();
  }, "Question list saved");

  const removeSet = async () => {
    if (!(await confirmAction("Candidates for this department will get no acknowledgement until a new list is saved and marked ready.", { title: "Delete this question list?", confirmLabel: "Delete", tone: "danger" }))) return;
    await run("set", async () => {
      await deleteAckSet(target.department, target.position);
      setDraftState(setDraft(null));
      await load();
    }, "Question list deleted");
  };

  const showPreview = () => run("preview", async () => {
    const departmentSet = target.position ? undefined : draft;
    const response = await previewAckMessage({
      department: target.department, position: target.position, common,
      departmentSet, positionSet: target.position ? draft : undefined,
    });
    setPreview(response.data.data);
  });

  return (
    <Collapsible
      ariaLabel="Department-wise acknowledgement questions"
      title="Department-wise acknowledgement questions"
      icon={ListChecks}
      description="When on, the application acknowledgement asks the questions of the department of the job applied for. Whether it is emailed automatically is still set under Automations."
      defaultOpen={false}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 px-3 py-2">
        <p className="text-sm font-semibold text-slate-700">Use department-wise questions in the acknowledgement</p>
        <Switch label="Use department-wise questions" checked={data.common.enabled} onChange={toggle} disabled={Boolean(busy)} />
      </div>

      <section className="mt-5" aria-label="Common message and questions">
        <h3 className="text-sm font-bold text-slate-800">Common message and questions</h3>
        <p className="mb-3 text-xs text-slate-500">Used for every department. You can use {data.options.placeholders.map((name) => `{{${name}}}`).join(", ")}. An email is held back when a value is missing, for example {"{{candidate_name}}"} for a sender whose name is not confirmed yet.</p>
        <div className="grid gap-3 lg:grid-cols-2">
          <label className="block"><span className={label}>Introduction</span>
            <textarea value={common.intro} rows={6} maxLength={2000} onChange={(event) => setCommon({ ...common, intro: event.target.value })} className={field} />
          </label>
          <div className="space-y-3">
            <label className="block"><span className={label}>Closing message</span>
              <textarea value={common.closing} rows={3} maxLength={2000} onChange={(event) => setCommon({ ...common, closing: event.target.value })} className={field} />
            </label>
            <label className="block"><span className={label}>Signature</span>
              <textarea value={common.signature} rows={2} maxLength={500} onChange={(event) => setCommon({ ...common, signature: event.target.value })} className={field} />
            </label>
          </div>
        </div>
        <h4 className="mb-2 mt-3 text-xs font-bold text-slate-700">Common questions</h4>
        <QuestionList common name="Common" questions={common.questions} onChange={(questions) => setCommon({ ...common, questions })} />
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button icon={Save} onClick={() => saveCommonSection()} loading={busy === "common"} disabled={!commonDirty}>Save common message</Button>
          {commonDirty && <span className="text-xs text-amber-800" role="status">Not saved yet.</span>}
        </div>
      </section>

      <section className="mt-6 border-t border-slate-100 pt-4" aria-label="Department questions">
        <h3 className="mb-2 text-sm font-bold text-slate-800">Department questions</h3>
        <div className="relative overflow-x-auto rounded-xl border border-slate-200">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-3 py-2">Department</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Questions</th><th className="px-3 py-2">Position lists</th><th className="px-3 py-2"><span className="sr-only">Edit</span></th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {data.departments.map((row) => {
                const state = departmentState(row);
                return (
                  <tr key={row.department} data-testid="ack-department">
                    <td className="px-3 py-2 font-semibold text-slate-800">{row.department}</td>
                    <td className="px-3 py-2"><StatusBadge tone={state.tone}>{state.label}</StatusBadge></td>
                    <td className="px-3 py-2 text-xs text-slate-600">{row.questionCount}</td>
                    <td className="px-3 py-2 text-xs text-slate-600">{row.positions.map((item) => `${item.position}${item.ready ? "" : " (draft)"}`).join(", ") || "—"}</td>
                    <td className="px-3 py-2 text-right"><Button size="sm" variant="secondary" aria-label={`Edit questions for ${row.department}`} onClick={() => choose(row.department)}>Edit</Button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="block"><span className={label}>Department</span>
            <select value={target.department} onChange={(event) => choose(event.target.value)} className={`${field} bg-white`}>
              <option value="">Select a department</option>
              {data.departments.map((row) => <option key={row.department} value={row.department}>{row.department}</option>)}
            </select>
          </label>
          <label className="block"><span className={label}>Job position</span>
            <select value={target.position} disabled={!target.department} onChange={(event) => choose(target.department, event.target.value)} className={`${field} bg-white`}>
              <option value="">All positions in the department</option>
              {positions.map((title) => <option key={title} value={title}>{title} only (extra questions)</option>)}
            </select>
          </label>
        </div>

        {target.department && (
          <div className="mt-4" data-testid="ack-set-editor">
            <h4 className="mb-2 text-xs font-bold text-slate-700">{target.position ? `Extra questions for ${target.position} (${target.department})` : `Questions for ${target.department}`}</h4>
            <QuestionList name={target.department} questions={draft.questions} onChange={(questions) => setDraftState({ ...draft, questions })} />
            <label className="mt-3 flex items-start gap-2 text-sm text-slate-700">
              <input type="checkbox" className="mt-1" checked={draft.ready} onChange={(event) => setDraftState({ ...draft, ready: event.target.checked })} />
              <span><span className="font-semibold">This list is ready to use</span><span className="block text-xs text-slate-500">{target.position ? "Until ticked, these extra questions are left out." : "Until ticked, candidates for this department get no acknowledgement."}</span></span>
            </label>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button icon={Save} onClick={saveSetSection} loading={busy === "set"} disabled={!dirty && Boolean(saved)}>Save question list</Button>
              <Button variant="secondary" icon={Eye} onClick={showPreview} loading={busy === "preview"}>Preview message</Button>
              {saved && <Button variant="danger" icon={Trash2} onClick={removeSet}>Delete list</Button>}
              {dirty && <span className="text-xs text-amber-800" role="status">Not saved yet.</span>}
            </div>
          </div>
        )}
      </section>

      {preview && (
        <Modal title="Message preview" description="Sample candidate name. Nothing is sent." size="lg" onClose={() => setPreview(null)}>
          <p className="mb-3 text-sm font-semibold text-slate-800">{preview.subject}</p>
          <div className="whitespace-pre-wrap break-words text-sm leading-6 text-slate-700" data-testid="ack-preview">{preview.body}</div>
        </Modal>
      )}
    </Collapsible>
  );
}
