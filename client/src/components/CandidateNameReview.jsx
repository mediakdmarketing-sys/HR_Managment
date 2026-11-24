import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, UserCheck } from "lucide-react";
import { toast } from "../utils/toast";
import { getCandidateNameReview, saveCandidateName } from "../api/recruitmentApi";
import { suggestionLabel } from "../utils/candidateName";
import Button from "./ui/Button";
import { Loading } from "./ui/Loader";

const errorOf = (error, fallback) => error?.response?.data?.message || error?.message || fallback;

const ReviewRow = ({ row, onSaved }) => {
  const options = [...new Set(Object.values(row.suggestions || {}).filter(Boolean))];
  const [value, setValue] = useState(row.suggestions?.cv || row.suggestions?.emailBody || row.currentName || "");
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      await saveCandidateName(row.candidateId, value);
      toast.success(`Name saved: ${value.trim()}`, { theme: "dark" });
      onSaved(row.candidateId);
    } catch (error) {
      toast.error(errorOf(error, "The name could not be saved."), { theme: "dark" });
    } finally { setSaving(false); }
  };
  return (
    <li className="rounded-xl border border-slate-200 p-4" data-testid="name-review-row">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <Link to={`/recruitment/candidates/${encodeURIComponent(row.candidateId)}`} className="font-semibold text-teal-700 hover:underline">
            {row.currentName || row.email}
          </Link>
          <p className="text-xs text-slate-500">{row.email}</p>
          <p className="mt-1 text-xs text-amber-800">{row.reason}</p>
        </div>
      </div>
      {Object.keys(row.suggestions || {}).length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-2" aria-label="Suggested names">
          {Object.entries(row.suggestions).map(([key, name]) => (
            <button key={key} type="button" onClick={() => setValue(name)} className={`rounded-lg border px-2.5 py-1 text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 ${value === name ? "border-teal-300 bg-teal-50 text-teal-800" : "border-slate-200 text-slate-700 hover:bg-slate-50"}`}>
              {suggestionLabel(key)}: <strong>{name}</strong>
            </button>
          ))}
        </div>
      ) : (
        <p className="mt-3 text-xs text-slate-500">No name was found in this candidate's CVs or emails. Type the name from their documents.</p>
      )}
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="min-w-56 flex-1"><span className="mb-1 block text-xs font-semibold text-slate-500">Confirmed full name</span>
          <input value={value} onChange={(event) => setValue(event.target.value)} maxLength={120} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" list={`names-${row.candidateId}`} />
          <datalist id={`names-${row.candidateId}`}>{options.map((name) => <option key={name} value={name} />)}</datalist>
        </label>
        <Button icon={UserCheck} onClick={save} loading={saving} disabled={!value.trim()}>Save verified name</Button>
      </div>
    </li>
  );
};

// Candidates whose names are not confirmed. Saving makes the name HR-verified: automatic
// extraction never changes it again, and every email and screen uses it.
const CandidateNameReview = () => {
  const [state, setState] = useState({ loaded: false, rows: [], error: "" });
  useEffect(() => {
    let current = true;
    getCandidateNameReview()
      .then((response) => { if (current) setState({ loaded: true, rows: response.data.data || [], error: "" }); })
      .catch((error) => { if (current) setState({ loaded: true, rows: [], error: errorOf(error, "Names could not be loaded.") }); });
    return () => { current = false; };
  }, []);
  const remove = (id) => setState((value) => ({ ...value, rows: value.rows.filter((row) => row.candidateId !== id) }));

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" aria-label="Candidate names to review">
      <h2 className="sr-only">Candidate names to review</h2>
      <p className="mb-4 text-xs text-slate-500">
        Names are taken from the CV first, then the application email; never from the sender's email display name.
        These candidates have no confirmed name, conflicting names, or a name recorded before extraction existed. Nothing changes until you save.
      </p>
      {!state.loaded && <Loading variant="rows" label="Loading names…" />}
      {state.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
      {state.loaded && !state.error && !state.rows.length && (
        <p className="flex items-center gap-2 text-sm text-emerald-700"><CheckCircle2 size={16} /> Every candidate name is confirmed.</p>
      )}
      <ul className="space-y-3">{state.rows.map((row) => <ReviewRow key={row.candidateId} row={row} onSaved={remove} />)}</ul>
    </section>
  );
};

export default CandidateNameReview;
