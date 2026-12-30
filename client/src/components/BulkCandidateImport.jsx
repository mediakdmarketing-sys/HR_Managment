// Add many candidates at once: either several CV files (details are read from each) or one Excel/CSV
// list. Everything is shown for HR to check and correct before anything is saved. No email is sent.
import { useState } from "react";
import { Link } from "react-router-dom";
import { Download } from "lucide-react";
import { readCvDetails } from "../api/recruitmentApi";
import { candidatesFromTable, rowProblem } from "../utils/candidateImport";
import { saveCandidate } from "../utils/candidateSave";
import { parseDelimitedText } from "../utils/csvImport";
import { CV_ACCEPT, cvFileProblem, readFileAsBase64 } from "../utils/cvUpload";
import { excelNumberText, readXlsx } from "../utils/xlsxRead";
import Button from "./ui/Button";

const MAX_ROWS = 100;
const inputClass = "w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm";
const picker = "mt-1 block max-w-full text-sm text-slate-700 file:mr-2 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm file:font-semibold";
const errorOf = (error, fallback) => error?.response?.data?.message || error?.message || fallback;

const BulkCandidateImport = ({ jobs = [], candidates = [], onCreated }) => {
  const [rows, setRows] = useState([]);
  const [jobId, setJobId] = useState("");
  const [working, setWorking] = useState("");
  const [error, setError] = useState("");
  const openJobs = jobs.filter((job) => (job.status || "Open") === "Open");

  const change = (key, patch) => setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  const chooseCvs = async (event) => {
    const files = [...(event.target.files || [])];
    event.target.value = "";
    if (!files.length) return;
    setError(files.length > MAX_ROWS ? `Only the first ${MAX_ROWS} files were taken. Import the rest afterwards.` : "");
    setRows([]);
    const found = [];
    for (const [index, file] of files.slice(0, MAX_ROWS).entries()) {
      setWorking(`Reading CV ${index + 1} of ${Math.min(files.length, MAX_ROWS)}…`);
      const row = { key: `${index}-${file.name}`, name: "", email: "", phone: "", file, note: "" };
      const problem = cvFileProblem(file);
      if (problem) found.push({ ...row, file: null, note: problem, unusable: true });
      else {
        try {
          const details = (await readCvDetails({ fileName: file.name, contentType: file.type || "application/octet-stream", base64: await readFileAsBase64(file) })).data.data;
          found.push({ ...row, name: details.name, email: details.email, phone: details.phone, note: details.message || "" });
        } catch (readError) {
          found.push({ ...row, note: errorOf(readError, "This CV could not be read.") });
        }
      }
      setRows([...found]);
    }
    setWorking("");
  };

  const chooseList = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError("");
    setRows([]);
    try {
      let table;
      if (/\.xlsx$/i.test(file.name)) table = (await readXlsx(await file.arrayBuffer())).map((cells) => [...cells].map((cell) => excelNumberText(cell ?? "")));
      else if (/\.csv$/i.test(file.name)) table = parseDelimitedText(await file.text()).records.map((record) => record.cells);
      else throw new Error("Choose an Excel (.xlsx) or CSV file.");
      const list = candidatesFromTable(table);
      if (!list.length) throw new Error("The file has no candidates.");
      if (list.length > MAX_ROWS) setError(`Only the first ${MAX_ROWS} rows were taken. Import the rest afterwards.`);
      setRows(list.slice(0, MAX_ROWS).map((row, index) => ({ ...row, key: `row-${index}`, note: "" })));
    } catch (readError) {
      setError(errorOf(readError, "The file could not be read."));
    }
  };

  // Checked against saved candidates and the rows above, so a duplicate is imported once at most.
  const checked = rows.map((row, index) => ({
    ...row,
    problem: row.done ? "" : row.unusable ? row.note : rowProblem(row, [...candidates, ...rows.slice(0, index)]),
  }));
  const ready = checked.filter((row) => !row.done && !row.problem && !row.skip);

  const importAll = async () => {
    for (const [index, row] of ready.entries()) {
      setWorking(`Adding ${index + 1} of ${ready.length}…`);
      try {
        const { candidate, notes } = await saveCandidate({ ...row, jobId });
        change(row.key, { done: true, candidateId: candidate.id, note: notes.length ? `Added, but ${notes.join("; ")}.` : "Added." });
      } catch (saveError) {
        change(row.key, { note: `Not added: ${errorOf(saveError, "please try again")}` });
      }
    }
    setWorking("");
    onCreated?.();
  };

  const busy = Boolean(working);
  return (
    <div className="space-y-4">
      <label className="block text-xs font-semibold text-slate-500">Many CVs (PDF, DOC or DOCX, up to 5 MB each)
        <input type="file" multiple accept={CV_ACCEPT} disabled={busy} onChange={chooseCvs} className={picker} />
      </label>
      <label className="block text-xs font-semibold text-slate-500">Or a list (Excel or CSV with the columns Name, Email, Phone)
        <input type="file" accept=".xlsx,.csv" disabled={busy} onChange={chooseList} className={picker} />
      </label>
      {error && <p role="alert" className="alert alert-warning">{error}</p>}
      {working && <p role="status" className="text-xs text-slate-500">{working}</p>}
      {rows.length > 0 && (
        <>
          <label className="block text-xs font-semibold text-slate-500">Job for all of them (optional)
            <select value={jobId} disabled={busy} onChange={(event) => setJobId(event.target.value)} className={`mt-1 ${inputClass}`}>
              <option value="">No job yet (unassigned)</option>
              {openJobs.map((job) => <option key={job.id} value={job.id}>{job.title}</option>)}
            </select>
          </label>
          <ol className="space-y-2" aria-label="Candidates to import">
            {checked.map((row, index) => (
              <li key={row.key} className="space-y-1.5 rounded-xl border border-slate-200 p-3">
                <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                  <label className="flex min-w-0 items-center gap-2 font-semibold">
                    <input type="checkbox" disabled={busy || row.done || Boolean(row.problem)} checked={row.done || (!row.problem && !row.skip)} onChange={(event) => change(row.key, { skip: !event.target.checked })} />
                    <span className="truncate">{row.file?.name || `Row ${index + 1}`}</span>
                  </label>
                  {row.candidateId && <Link to={`/recruitment/candidates/${encodeURIComponent(row.candidateId)}`} className="shrink-0 font-semibold text-teal-700 underline">Open</Link>}
                </div>
                {!row.done && !row.unusable && ["name", "email", "phone"].map((key) => (
                  <input key={key} aria-label={`${key} ${index + 1}`} placeholder={key[0].toUpperCase() + key.slice(1)} value={row[key]} disabled={busy} onChange={(event) => change(row.key, { [key]: event.target.value })} className={inputClass} />
                ))}
                {row.done && <p className="text-sm text-slate-800">{row.name}</p>}
                {(row.problem || row.note) && <p className={`text-xs ${row.problem ? "text-red-700" : "text-slate-500"}`}>{row.problem || row.note}</p>}
              </li>
            ))}
          </ol>
          <Button icon={Download} disabled={busy || !ready.length} onClick={importAll}>Import {ready.length} candidate{ready.length === 1 ? "" : "s"}</Button>
          <p className="text-xs text-slate-500">Check the details first. No email is sent to anyone.</p>
        </>
      )}
    </div>
  );
};

export default BulkCandidateImport;
