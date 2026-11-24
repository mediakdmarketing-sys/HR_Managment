// Recruitment → Assessments: every application with its assessment, the questionnaires HR writes,
// and whether assessment links go out with the acknowledgement email.
import { NoResultsArt } from "../ui/Art";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Plus, Save } from "lucide-react";
import { archiveQuestionnaire, deleteQuestionnaire, getAssessmentOverview, getQuestionnaire, installOfficialQuestionnaires, installProposedQuestionnaires, restoreQuestionnaire, saveAssessmentSettings } from "../../api/assessmentApi";
import { toast } from "../../utils/toast";
import { confirmAction } from "../../utils/confirm";
import { errorMessage } from "../../utils/friendlyMessage";
import LoadError from "../ui/LoadError";
import { usePagination } from "../../utils/usePagination";
import Button from "../ui/Button";
import StatusBadge from "../ui/StatusBadge";
import Pagination from "../ui/Pagination";
import { Loading } from "../ui/Loader";
import AssessmentDetail from "./AssessmentDetail";
import QuestionnaireEditor from "./QuestionnaireEditor";
import { formatDate } from "../../utils/userTime.js";

const day = (value) => (value ? formatDate(value) : "—");
const select = "rounded-xl border border-slate-200 px-3 py-2 text-sm";
const th = "px-3 py-2";
const td = "px-3 py-2 align-top text-xs text-slate-600";
const TABS = [["candidates", "Candidates"], ["questionnaires", "Questionnaires"], ["settings", "Email settings"]];

const Candidates = ({ rows, stages, onOpen }) => {
  const [search, setSearch] = useState("");
  const [stage, setStage] = useState("");
  const term = search.trim().toLowerCase();
  const shown = rows.filter((row) => (!stage || row.stage === stage)
    && (!term || [row.candidateName, row.email, row.jobTitle, row.department].some((value) => String(value).toLowerCase().includes(term))));
  const pagination = usePagination(shown, { storageKey: "assessments" });
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <input type="search" aria-label="Search candidates" placeholder="Search name, email, job…" value={search} onChange={(event) => setSearch(event.target.value)} className={`${select} min-w-56 flex-1`} />
        <select aria-label="Filter by stage" value={stage} onChange={(event) => setStage(event.target.value)} className={select}>
          <option value="">All stages</option>
          {stages.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
      </div>
      <div className="relative overflow-x-auto rounded-xl border border-slate-200">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr>{["Candidate", "Applied for", "Stage", "Assessment", "Score and result", ""].map((name) => <th key={name} className={th}>{name || <span className="sr-only">Actions</span>}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {pagination.pageItems.map((row) => {
              const item = row.assessment;
              return (
                <tr key={row.applicationId} data-testid="assessment-row">
                  <td className={td}><span className="block text-sm font-semibold text-slate-800">{row.candidateName || "Unnamed candidate"}</span>{row.email}{row.phone ? <span className="block">{row.phone}</span> : null}</td>
                  <td className={td}>{row.jobTitle || "—"}<span className="block text-slate-400">{row.department}</span></td>
                  <td className={td}><StatusBadge tone={row.stage === "Not Shortlisted" ? "red" : ["Shortlisted", "Assessment Reviewed", "Interview"].includes(row.stage) ? "green" : "slate"}>{row.stage}</StatusBadge></td>
                  <td className={td}>
                    {item ? (
                      <>
                        <span className="block font-semibold text-slate-700">{item.questionnaireName}</span>
                        <span className="block">Link: {item.linkState}</span>
                        <span className="block">Sent: {item.sentAt ? day(item.sentAt) : row.acknowledgement?.at ? day(row.acknowledgement.at) : "—"}{item.invitationStatus && item.invitationStatus !== "Sent" ? ` (${item.invitationStatus})` : ""}</span>
                        <span className="block">Submitted: {item.submittedAt ? day(item.submittedAt) : "Not yet"}</span>
                      </>
                    ) : "Not assigned"}
                  </td>
                  <td className={td}>
                    {item?.submittedAt ? (
                      <>
                        {item.objectiveTotal > 0 && <span className="block">Choice: {item.objectiveScore} / {item.objectiveTotal}</span>}
                        <span className="block">Written: {item.writtenReview === "Done" ? `${item.writtenScore} / ${item.writtenTotal}` : item.writtenReview}</span>
                        {item.writtenReview !== "Pending" && item.max > 0 && <span className="block text-sm font-bold text-slate-800">{item.total} / {item.max}</span>}
                      </>
                    ) : "—"}
                    {item?.result && <span className="block">{item.result}</span>}
                  </td>
                  <td className={td}><Button size="sm" variant="secondary" onClick={() => onOpen(row.applicationId)} aria-label={`Open ${row.candidateName || "candidate"} — ${row.jobTitle}`}>Open</Button></td>
                </tr>
              );
            })}
            {!shown.length && <tr><td colSpan={6} className="px-3 py-6 text-center text-sm text-slate-500"><div className="table-state">{rows.length > 0 && <NoResultsArt />}{rows.length ? "No application matches." : "No applications yet."}</div></td></tr>}
          </tbody>
        </table>
      </div>
      <Pagination pagination={pagination} noun="applications" className="!px-0 !pb-0" />
    </div>
  );
};

// The four official screening questionnaires: added only when HR presses the button, for the
// department and position HR confirms here (a position is matched by its exact job title).
const Official = ({ official, onChanged }) => {
  const [targets, setTargets] = useState(() => Object.fromEntries(official.map((item) => [item.key, { department: item.suggested.department, position: item.suggested.position }])));
  const [busy, setBusy] = useState(false);
  const pending = official.filter((item) => !item.installed);
  if (!official.length) return null;
  const add = async () => {
    const ok = await confirmAction(
      "Each is added and published for the department and position shown. Nothing is sent to anyone: a candidate only receives one when \"Include the assessment link\" is switched on in Email settings and they applied for that position.",
      { title: `Add ${pending.length} official questionnaire${pending.length > 1 ? "s" : ""}?`, confirmLabel: "Add them" },
    );
    if (!ok) return;
    setBusy(true);
    try {
      const { data } = await installOfficialQuestionnaires(pending.map((item) => ({ key: item.key, ...targets[item.key] })));
      for (const result of data.data) {
        const name = official.find((item) => item.key === result.key)?.name || result.key;
        if (result.status === "Added") toast.success(`${name}: added`, { theme: "dark" });
        else toast.error(`${name}: ${result.status}${result.reason ? ` — ${result.reason}` : ""}`, { theme: "dark" });
      }
      onChanged();
    } catch (error) {
      toast.error(errorMessage(error, "The questionnaires could not be added."), { theme: "dark" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2 rounded-2xl border border-teal-200 bg-teal-50/40 p-4" data-testid="official-questionnaires">
      <p className="text-sm font-bold text-slate-800">Official screening questionnaires</p>
      <p className="text-xs text-slate-600">The four questionnaires from the HR Department, with the wording exactly as supplied. They carry no marks and decide nothing. Confirm the department and the exact job title each is for.</p>
      {official.map((item) => (
        <div key={item.key} className="grid items-center gap-2 text-sm sm:grid-cols-[1.4fr_1fr_1.2fr_auto]">
          <span className="font-semibold text-slate-800">{item.name} <span className="font-normal text-slate-500">({item.questionCount} questions)</span></span>
          {item.installed ? (
            <>
              <span className="text-xs text-slate-600">{item.installed.department}</span>
              <span className="text-xs text-slate-600">{item.installed.position || "Every position"}</span>
              <StatusBadge tone="green">{item.installed.state}</StatusBadge>
            </>
          ) : (
            <>
              <input aria-label={`Department for ${item.name}`} className={`${select} w-full`} value={targets[item.key].department} onChange={(event) => setTargets({ ...targets, [item.key]: { ...targets[item.key], department: event.target.value } })} />
              <input aria-label={`Job title for ${item.name}`} className={`${select} w-full`} value={targets[item.key].position} onChange={(event) => setTargets({ ...targets, [item.key]: { ...targets[item.key], position: event.target.value } })} />
              <StatusBadge tone={item.suggested.fromJob ? "teal" : "amber"}>{item.suggested.fromJob ? "Matches a job" : "No such job yet: check the title"}</StatusBadge>
              {(item.suggested.alternatives?.length > 0 || item.suggested.jobsWithoutDepartment) && (
                <p className="text-xs text-slate-500 sm:col-span-4" data-testid={`official-notes-${item.key}`}>
                  {item.suggested.alternatives?.length > 0 ? `Other jobs that could match (each needs its own questionnaire, or choose "every position"): ${item.suggested.alternatives.join("; ")}. ` : ""}
                  {item.suggested.jobsWithoutDepartment ? "The matching job has no department set; a candidate only gets a questionnaire once the job's department is set to the one here." : ""}
                </p>
              )}
            </>
          )}
        </div>
      ))}
      {pending.length > 0 && <Button onClick={add} loading={busy}>Add {pending.length === official.length ? "the four questionnaires" : `${pending.length} not yet added`}</Button>}
    </div>
  );
};

// Draft questionnaires for the other job positions. They are added as DRAFTS only: HR edits and
// publishes each one, and nothing is sent to a candidate by adding them.
const Proposed = ({ proposed, onChanged }) => {
  const [targets, setTargets] = useState(() => Object.fromEntries(proposed.map((item) => [item.key, { department: item.suggested.department, position: item.suggested.position }])));
  const [chosen, setChosen] = useState(() => new Set(proposed.filter((item) => !item.installed).map((item) => item.key)));
  const [busy, setBusy] = useState(false);
  if (!proposed.length) return null;
  const pending = proposed.filter((item) => !item.installed);
  const picked = pending.filter((item) => chosen.has(item.key));
  const toggle = (key) => setChosen((current) => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; });
  const add = async () => {
    const ok = await confirmAction(
      "Each is saved as a draft for the department and position shown. Nothing is published or sent: you edit each one, then publish it yourself.",
      { title: `Add ${picked.length} draft questionnaire${picked.length > 1 ? "s" : ""}?`, confirmLabel: "Add as drafts" },
    );
    if (!ok) return;
    setBusy(true);
    try {
      const { data } = await installProposedQuestionnaires(picked.map((item) => ({ key: item.key, ...targets[item.key] })));
      for (const result of data.data) {
        const name = proposed.find((item) => item.key === result.key)?.name || result.key;
        if (result.status === "Added as a draft") toast.success(`${name}: added as a draft`, { theme: "dark" });
        else toast.error(`${name}: ${result.status}${result.reason ? ` — ${result.reason}` : ""}`, { theme: "dark" });
      }
      onChanged();
    } catch (error) {
      toast.error(errorMessage(error, "The questionnaires could not be added."), { theme: "dark" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2 rounded-2xl border border-indigo-200 bg-indigo-50/40 p-4" data-testid="proposed-questionnaires">
      <p className="text-sm font-bold text-slate-800">Proposed questionnaires for the other positions</p>
      <p className="text-xs text-slate-600">One draft for each remaining job, written from that job's own description. Adding them only saves drafts: you can edit every question, then publish each one yourself. Read the notes marked "To confirm".</p>
      {proposed.map((item) => (
        <div key={item.key} className="grid items-center gap-2 border-t border-indigo-100 pt-2 text-sm sm:grid-cols-[auto_1.4fr_1fr_1.2fr_auto]">
          {item.installed ? <span className="w-4" /> : <input type="checkbox" aria-label={`Add ${item.name}`} checked={chosen.has(item.key)} onChange={() => toggle(item.key)} />}
          <span className="font-semibold text-slate-800">{item.jobTitle} <span className="font-normal text-slate-500">({item.questionCount} questions)</span></span>
          {item.installed ? (
            <>
              <span className="text-xs text-slate-600">{item.installed.department}</span>
              <span className="text-xs text-slate-600">{item.installed.position || "Every position"}</span>
              <StatusBadge tone={item.installed.state === "Published" ? "green" : "amber"}>{item.installed.state}</StatusBadge>
            </>
          ) : (
            <>
              <input aria-label={`Department for ${item.name}`} className={`${select} w-full`} value={targets[item.key].department} onChange={(event) => setTargets({ ...targets, [item.key]: { ...targets[item.key], department: event.target.value } })} />
              <input aria-label={`Job title for ${item.name}`} className={`${select} w-full`} value={targets[item.key].position} onChange={(event) => setTargets({ ...targets, [item.key]: { ...targets[item.key], position: event.target.value } })} />
              <StatusBadge tone={item.needsHr ? "red" : item.jobFound ? "teal" : "amber"}>{item.needsHr ? "Needs HR input" : item.jobFound ? "Matches a job" : "No such job yet"}</StatusBadge>
            </>
          )}
          {item.review.length > 0 && !item.installed && (
            <ul className="list-disc pl-5 text-xs text-amber-800 sm:col-span-5" data-testid={`proposed-notes-${item.key}`}>
              {item.review.map((note) => <li key={note}>To confirm: {note}</li>)}
            </ul>
          )}
        </div>
      ))}
      {pending.length > 0 && <Button onClick={add} loading={busy} disabled={!picked.length}>Add {picked.length} as draft{picked.length === 1 ? "" : "s"}</Button>}
    </div>
  );
};

const Questionnaires = ({ items, official, proposed, onNew, onEdit, onChanged }) => {
  const remove = async (item) => {
    const published = item.publishedVersion > 0;
    const ok = await confirmAction(
      published ? "It will not be given to new candidates. Assessments already assigned and answers already submitted are kept, and you can switch it back on later." : "This draft has never been published, so it is deleted.",
      { title: published ? `Unpublish “${item.name}”?` : `Delete the draft “${item.name}”?`, confirmLabel: published ? "Unpublish" : "Delete draft", tone: "danger" },
    );
    if (!ok) return;
    try {
      await (published ? archiveQuestionnaire(item.id) : deleteQuestionnaire(item.id));
      onChanged();
    } catch (error) {
      toast.error(errorMessage(error, "That did not work. Please try again."), { theme: "dark" });
    }
  };
  const switchOn = async (item) => {
    try {
      await restoreQuestionnaire(item.id);
      toast.success(`${item.name}: switched on`, { theme: "dark" });
      onChanged();
    } catch (error) {
      toast.error(errorMessage(error, "That did not work. Please try again."), { theme: "dark" });
    }
  };
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("All");
  // Ready-made sets are needed once; they open by themselves only while there is nothing yet.
  const [readyOpen, setReadyOpen] = useState(() => items.length === 0);
  const term = search.trim().toLowerCase();
  const stateOf = (item) => (item.archived ? "Unpublished" : item.publishedVersion ? "Published" : "Draft");
  const shown = items.filter((item) => (filter === "All" || stateOf(item) === filter)
    && (!term || [item.name, item.department, item.position].some((value) => String(value || "").toLowerCase().includes(term))));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-800">Questionnaires</h3>
          <p className="text-xs text-slate-500">Write one for each position. Only published questionnaires reach candidates.</p>
        </div>
        <Button icon={Plus} onClick={onNew}>New questionnaire</Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input type="search" aria-label="Search questionnaires" placeholder="Search name, department, position…" value={search} onChange={(event) => setSearch(event.target.value)} className={`${select} min-w-56 flex-1`} />
        <div role="group" aria-label="Filter by state" className="flex flex-wrap gap-1">
          {["All", "Published", "Draft", "Unpublished"].map((name) => (
            <button key={name} type="button" aria-pressed={filter === name} onClick={() => setFilter(name)} className={`rounded-full px-3 py-1.5 text-xs font-semibold ring-1 ring-inset ${filter === name ? "bg-teal-700 text-white ring-teal-700" : "text-slate-600 ring-slate-300 hover:bg-slate-50"}`}>
              {name} ({name === "All" ? items.length : items.filter((item) => stateOf(item) === name).length})
            </button>
          ))}
        </div>
      </div>

      <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {shown.map((item) => (
          <li key={item.id} data-testid="questionnaire-row" className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4">
            <div className="flex items-start justify-between gap-2">
              <p className="min-w-0 break-words text-sm font-bold text-slate-800">{item.name}</p>
              <StatusBadge tone={item.archived ? "slate" : item.publishedVersion ? "green" : "amber"}>{item.state}{item.publishedVersion ? ` v${item.publishedVersion}` : ""}</StatusBadge>
            </div>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
              {[["Department", item.department], ["Position", item.position || "Every position"], ["Questions", `${item.questions.length} · ${item.totalMarks} marks`], ["Time", item.timeLimitMinutes ? `${item.timeLimitMinutes} min` : "No limit"]].map(([name, value]) => (
                <div key={name}><dt className="font-semibold text-slate-400">{name}</dt><dd className="break-words text-slate-700">{value}</dd></div>
              ))}
            </dl>
            {item.problems.length > 0 && <p className="text-xs font-semibold text-amber-800">{item.problems.length} thing(s) to confirm</p>}
            <div className="mt-auto flex flex-wrap gap-2 border-t border-slate-100 pt-3">
              <Button size="sm" variant="secondary" onClick={() => onEdit(item.id)} aria-label={`Edit ${item.name}`}>Open and edit</Button>
              {item.archived && <Button size="sm" variant="secondary" onClick={() => switchOn(item)} aria-label={`Switch on ${item.name}`}>Switch on</Button>}
              {!item.archived && <span className="ml-auto"><Button size="sm" variant="danger" onClick={() => remove(item)} aria-label={`${item.publishedVersion ? "Unpublish" : "Delete"} ${item.name}`}>{item.publishedVersion ? "Unpublish" : "Delete"}</Button></span>}
            </div>
          </li>
        ))}
      </ul>
      {!shown.length && <p className="rounded-2xl border border-dashed border-slate-300 px-3 py-8 text-center text-sm text-slate-500">{items.length > 0 && <NoResultsArt />}{items.length ? "No questionnaire matches." : "No questionnaires yet. Add one for each position you hire for."}</p>}

      {(official.length > 0 || proposed.length > 0) && (
        <details open={readyOpen} onToggle={(event) => setReadyOpen(event.currentTarget.open)} className="rounded-2xl border border-slate-200 p-4" data-testid="ready-made">
          <summary className="cursor-pointer text-sm font-bold text-slate-800">Ready-made questionnaires <span className="font-normal text-slate-500">(official and proposed sets)</span></summary>
          <div className="mt-3 space-y-3">
            <Official official={official} onChanged={onChanged} />
            <Proposed proposed={proposed} onChanged={onChanged} />
          </div>
        </details>
      )}
    </div>
  );
};

const Settings = ({ settings, onSaved }) => {
  const [draft, setDraft] = useState(settings);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (draft.enabled && !settings.enabled && !(await confirmAction("From then on, new applications for a position with a published questionnaire get an assessment link in their acknowledgement email.", { title: "Send assessments automatically?", confirmLabel: "Turn on" }))) return;
    setSaving(true);
    try {
      const response = await saveAssessmentSettings({ ...draft, linkValidDays: Number(draft.linkValidDays) });
      setDraft(response.data.data);
      toast.success("Assessment settings saved", { theme: "dark" });
      onSaved();
    } catch (error) {
      toast.error(errorMessage(error, "The settings could not be saved."), { theme: "dark" });
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="max-w-2xl space-y-3">
      <label className="flex items-start gap-2 text-sm text-slate-700">
        <input type="checkbox" className="mt-1" checked={draft.enabled} onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })} />
        <span><strong>Include the assessment link in the acknowledgement email</strong><span className="block text-xs text-slate-500">The acknowledgement itself is switched on and worded in Email Templates &amp; Automation.</span></span>
      </label>
      <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-500">Days a link stays valid</span>
        <input type="number" min="1" max="60" value={draft.linkValidDays} onChange={(event) => setDraft({ ...draft, linkValidDays: event.target.value })} className={`${select} w-32`} />
      </label>
      <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-500">Wording added to the acknowledgement (unless its template already places {"{{assessment_link}}"})</span>
        <textarea rows={8} value={draft.emailSection} onChange={(event) => setDraft({ ...draft, emailSection: event.target.value })} maxLength={2000} className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs" />
      </label>
      <p className="text-xs text-slate-500">Placeholders: {"{{assessment_link}}"}, {"{{assessment_expiry}}"}, {"{{assessment_duration}}"}. The separate invitation email is the “Assessment invitation” template.</p>
      <Button icon={Save} onClick={save} loading={saving}>Save settings</Button>
    </div>
  );
};

export default function Assessments() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.some(([id]) => id === params.get("tab")) ? params.get("tab") : "candidates";
  const applicationId = params.get("application");
  const [state, setState] = useState({ data: null, error: "" });
  // null: the list. false: a new questionnaire. Otherwise the one being edited.
  const [editing, setEditing] = useState(null);

  const load = useCallback(async () => {
    try {
      const response = await getAssessmentOverview();
      setState({ data: response.data.data, error: "" });
    } catch (error) {
      setState((current) => ({ ...current, error: errorMessage(error, "Assessments could not be loaded.") }));
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const edit = async (id) => {
    try {
      setEditing((await getQuestionnaire(id)).data.data);
    } catch (error) {
      toast.error(errorMessage(error, "The questionnaire could not be opened."), { theme: "dark" });
    }
  };

  const { data, error } = state;
  if (!data) return error ? <LoadError message={error} onRetry={() => { setState({ data: null, error: "" }); load(); }} /> : <Loading variant="rows" label="Loading assessments…" />;

  return (
    <div className="space-y-4">
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {applicationId ? (
        <AssessmentDetail key={applicationId} applicationId={applicationId} questionnaires={data.questionnaires} results={data.options.results} onClose={() => setParams({})} onChanged={load} />
      ) : editing !== null ? (
        <QuestionnaireEditor questionnaire={editing || null} departments={data.departments} positions={data.positions} onSaved={load} onClose={() => setEditing(null)} />
      ) : (
        <>
          <div role="tablist" aria-label="Assessment sections" className="flex gap-1 border-b border-slate-200">
            {TABS.map(([id, text]) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setParams(id === "candidates" ? {} : { tab: id })} className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold ${tab === id ? "border-teal-600 text-teal-700" : "border-transparent text-slate-500 hover:text-slate-700"}`}>{text}</button>
            ))}
          </div>
          {tab === "candidates" && <Candidates rows={data.rows} stages={data.options.stages} onOpen={(id) => setParams({ application: id })} />}
          {tab === "questionnaires" && <Questionnaires items={data.questionnaires} official={data.official || []} proposed={data.proposed || []} onNew={() => setEditing(false)} onEdit={edit} onChanged={load} />}
          {tab === "settings" && <Settings settings={data.settings} onSaved={load} />}
        </>
      )}
    </div>
  );
}
