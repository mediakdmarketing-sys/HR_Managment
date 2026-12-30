import { useEffect, useState } from "react";
import { getOfferLetterPages, getOfferLetters, parseOfferLetters } from "../../api/salaryApi";
import { downloadEmployeeDocument } from "../../api/userApi";
import { cardClassName } from "../attendance/shared";
import { formatMoney, monthLabel } from "../../utils/salaryTerms";
import { rateFill, registerPrefill, salaryPrefill } from "../../utils/offerLetter";
import EmployeeFromLetter from "./EmployeeFromLetter";
import { userDateOf } from "../../utils/userTime.js";
import { Loading } from "../ui/Loader";

const failureText = (error, fallback) => error.response?.data?.message || error.message || fallback;
// Reading a scan takes a while and an uploaded file never changes (a new upload is a new entry), so the pages
// already read are kept until the page is reloaded. Held in memory only.
const pagesRead = new Map();

const readPagesOf = async (employeeId, document, onProgress, active) => {
  const cached = pagesRead.get(document.documentId);
  if (cached) return cached;
  const pages = [];
  const retried = new Set();
  let next = 1;
  let truncated = false;
  while (next && active()) {
    onProgress(next);
    const { data } = await getOfferLetterPages(employeeId, document.documentId, next);
    truncated = data.data.truncated;
    next = data.data.nextPage;
    for (const page of data.data.pages) {
      // A page that took too long is asked for once more before it is reported as unreadable.
      if (page.timedOut && !retried.has(page.page)) {
        retried.add(page.page);
        next = page.page;
      } else pages.push(page);
    }
  }
  const result = { pages, truncated };
  if (!next && !pages.some((page) => page.timedOut)) pagesRead.set(document.documentId, result);
  return result;
};

const openDocument = async (employeeId, documentId, onError) => {
  try {
    const { data } = await downloadEmployeeDocument(employeeId, documentId);
    const link = window.document.createElement("a");
    link.href = data.data.downloadUrl;
    link.download = data.data.fileName || "document";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.click();
  } catch (error) {
    onError(failureText(error, "The document could not be opened."));
  }
};

// The document's figures arrive as text; formatMoney takes a number.
const money = (amount, currency) => formatMoney(Number(amount), currency);
const BUTTON = "rounded-xl bg-white px-3 py-1.5 text-xs font-semibold text-teal-800 ring-1 ring-teal-300";
const monthRange = (line) => (!line.fromMonth ? "Month not stated" : line.toMonth === line.fromMonth ? monthLabel(line.fromMonth) : `From ${monthLabel(line.fromMonth)}${line.toMonth ? ` to ${monthLabel(line.toMonth)}` : ""}`);
const inclusiveText = { yes: "includes all allowances", no: "allowances separate", unknown: "allowances not stated" };

function SavedState({ line, terms }) {
  const saved = terms.find((term) => term.status !== "withdrawn" && term.effectiveFromMonth === line.fromMonth);
  if (!saved) return null;
  const same = String(saved.amount) === String(Number(line.amount)) && saved.currency === line.currency;
  return (
    <span className={`text-xs font-semibold ${same ? "text-emerald-700" : "text-red-700"}`}>
      {same ? `Already saved (${saved.status})` : `Saved ${saved.status} salary is ${formatMoney(saved.amount, saved.currency)}, not this`}
    </span>
  );
}

function Letter({ employeeId, employee, document, conflicts, terms, onSalary, onRegister, onRate, onRetry, onEmployeeSaved }) {
  const [error, setError] = useState("");
  const { facts } = document;
  const heading = `${document.category}: ${document.title || document.fileName}`;
  const general = facts ? facts.flags.filter((flag) => ["salary", "paidHolidays", "paidLeave", "eligibleAfterMonths"].includes(flag.field)) : [];
  return (
    <div className="rounded-xl border border-slate-200 p-4" data-testid="offer-letter">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-slate-900">{heading}</p>
          <p className="text-xs text-slate-500">{document.fileName} · version {document.version} · uploaded {document.uploadedAt ? userDateOf(document.uploadedAt) : "date unknown"}</p>
        </div>
        <button type="button" className={BUTTON} onClick={() => openDocument(employeeId, document.documentId, setError)}>Open document</button>
      </div>
      {error && <p role="alert" className="mt-2 text-sm font-medium text-red-700">{error}</p>}
      {document.error && <p role="alert" className="mt-2 text-sm font-medium text-amber-800">{document.error}</p>}
      {document.fromScan && <p className="mt-2 text-xs font-medium text-amber-700">Read from a scanned picture, which can misread letters and figures. Compare every value with the document.</p>}
      {document.unreadablePages?.length > 0 && <p role="alert" className="mt-2 text-xs font-medium text-red-700">Page {document.unreadablePages.join(", ")} could not be read reliably, so nothing was taken from it.</p>}
      {(document.error || document.unreadablePages?.length > 0) && document.readable && (
        <button type="button" className={`${BUTTON} mt-2`} onClick={() => onRetry(document.documentId)}>Read this document again</button>
      )}
      {document.truncated && <p role="alert" className="mt-2 text-xs font-medium text-red-700">Only the first pages of this long document were read.</p>}
      {facts && document.nameCheck === "differs" && <p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-800">This letter appears to be addressed to &quot;{facts.employeeName}&quot;. Check it was uploaded to the right person.</p>}
      {facts && (
        <div className="mt-3 space-y-3 text-sm text-slate-700">
          <p className="text-xs text-slate-500">Dated {facts.issueDate || "not found"} · starts {facts.startDate || "not found"} · signing date {facts.signedOn || "not read"}</p>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Salary</p>
            {facts.salaryLines.length === 0 && <p className="text-slate-500">No monthly salary was found.</p>}
            <ul className="space-y-1">
              {facts.salaryLines.map((line, index) => (
                <li key={index} className="flex flex-wrap items-center gap-2" data-testid="read-salary">
                  <span>{monthRange(line)}: <strong>{line.amount ? money(line.amount, line.currency) : "amount unclear"}</strong> · {inclusiveText[line.allInclusive]}</span>
                  <SavedState line={line} terms={terms} />
                  <button type="button" className={BUTTON} onClick={() => onSalary(salaryPrefill(document, line, conflicts))}>Fill salary form{line.fromMonth ? ` for ${monthLabel(line.fromMonth)}` : ""}</button>
                </li>
              ))}
            </ul>
            {facts.allowances.length > 0 && <p className="mt-1">Allowances named: {facts.allowances.map((item) => `${item.name} ${money(item.amount, item.currency)}`).join("; ")}. A salary term holds one monthly total.</p>}
          </div>
          <div data-testid="read-job">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Job and working time</p>
            <p>Job title: {facts.jobTitle || "not stated"} · Department: {facts.department || "not stated"}</p>
            <p>Working days: {facts.workSchedule || "not stated"} · Hours: {facts.workingHours || "not stated"} · Breaks: {facts.breaks || "not stated"}</p>
            <p>
              Full Day Rate: {facts.fullDayRate ? money(facts.fullDayRate.amount, facts.fullDayRate.currency) : "not stated"} · Increment: {facts.increment ? money(facts.increment.amount, facts.increment.currency) : "not stated"}
              {facts.fullDayRate && <button type="button" className={`${BUTTON} ml-2`} onClick={() => onRate(rateFill(document))}>Fill Full Day Rate form</button>}
            </p>
          </div>
          <EmployeeFromLetter employee={employee} document={document} conflicts={conflicts} onSaved={onEmployeeSaved} />
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Paid leave and holidays</p>
            <p>Paid holidays: {facts.paidHolidays.map((item) => item.name).join(", ") || "none read"}</p>
            <p>Paid leave: {facts.paidLeave.map((item) => `${item.leaveType}, ${item.daysPerYear} day(s) a year`).join("; ") || "none read"}</p>
            <p>Starts after: {facts.eligibleAfterMonths === null ? "not stated" : `${facts.eligibleAfterMonths} month(s)`}{facts.eligibilityEvidence && <span className="block text-xs text-slate-500">&quot;{facts.eligibilityEvidence}&quot;</span>}</p>
          </div>
          {general.length > 0 && (
            <ul className="space-y-1 text-xs font-medium text-amber-800">{general.map((flag) => <li key={`${flag.field}-${flag.message}`} className={flag.level === "check" ? "" : "text-red-700"}>{flag.message}</li>)}</ul>
          )}
          {facts.otherTerms.length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer font-semibold text-slate-600">Other terms in the document (for reference, not used by payroll)</summary>
              <dl className="mt-1 grid gap-x-3 gap-y-1 sm:grid-cols-[8rem_1fr]">
                {facts.otherTerms.map((term) => [<dt key={`${term.label}-t`} className="font-semibold">{term.label}</dt>, <dd key={`${term.label}-d`}>{term.value}</dd>])}
              </dl>
            </details>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={BUTTON} onClick={() => onRegister(registerPrefill(document, conflicts))}>Fill document register</button>
          </div>
        </div>
      )}
    </div>
  );
}

// What the uploaded Offer Letters and contracts of one employee say. Reading changes nothing; the buttons only
// fill a form, which HR checks and saves. Mount with key={employeeId}.
export default function OfferLetterPanel({ employeeId, employee, terms, onRead, onSalary, onRegister, onRate, onEmployeeSaved }) {
  const [state, setState] = useState({ status: "loading", progress: "", documents: [], conflicts: [], more: 0, error: "" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    const update = (change) => { if (active) setState((current) => ({ ...current, ...change })); };
    const run = async () => {
      update({ status: "loading", error: "" });
      const listed = (await getOfferLetters(employeeId)).data.data;
      const failed = [];
      const read = [];
      for (const document of listed.documents) {
        if (!active) return;
        if (!document.readable) { failed.push({ ...document, error: document.reason }); continue; }
        try {
          const result = await readPagesOf(employeeId, document, (page) => update({ status: "reading", progress: `${document.fileName}, page ${page}` }), () => active);
          read.push({ documentId: document.documentId, ...result });
        } catch (error) {
          failed.push({ ...document, error: failureText(error, "This document could not be read.") });
        }
      }
      if (!active) return;
      const parsed = read.length ? (await parseOfferLetters(employeeId, read)).data.data : { documents: [], conflicts: [] };
      if (!active) return;
      const result = { documents: [...parsed.documents, ...failed], conflicts: parsed.conflicts };
      update({ status: "done", more: listed.more, ...result });
      onRead(result);
    };
    run().catch((error) => update({ status: "failed", error: failureText(error, "The uploaded documents could not be read.") }));
    return () => { active = false; };
    // onRead is a state setter of the page; reading again is only for another employee or a retry.
  }, [employeeId, attempt, onRead]);

  return (
    <section className={`${cardClassName} space-y-3 p-5`} data-testid="offer-letter-panel" aria-label="From the uploaded Offer Letter">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">From the uploaded Offer Letter</h2>
        <p className="text-xs text-slate-500">Read on the HRMS server from the files in this employee&apos;s Personnel File. Nothing is saved or used by payroll until you check a filled form and save it.</p>
      </div>
      {state.status === "loading" && <Loading label="Looking for uploaded documents..." />}
      {state.status === "reading" && <p role="status" className="text-sm font-medium text-slate-600">Reading {state.progress}... A scanned page can take up to a minute. You can keep working below.</p>}
      {state.status === "failed" && (
        <p role="alert" className="text-sm font-medium text-red-700">{state.error} <button type="button" className={BUTTON} onClick={() => setAttempt((value) => value + 1)}>Try again</button></p>
      )}
      {state.status === "done" && state.documents.length === 0 && <p className="text-sm text-slate-500">No Offer Letter or Employment Contract is uploaded for this employee. Upload it under the employee&apos;s profile, in Personnel File, then open this page again.</p>}
      {state.conflicts.length > 0 && (
        <div role="alert" data-testid="letter-conflicts" className="rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          <p className="font-semibold">The uploaded documents disagree. Nothing is chosen for you.</p>
          <ul className="mt-1 list-disc pl-5">{state.conflicts.map((conflict) => <li key={conflict.label}>{conflict.label}: {conflict.values.map((item) => `${item.fileName} says ${item.value}`).join("; ")}</li>)}</ul>
        </div>
      )}
      {state.status === "done" && state.documents.map((document) => (
        <Letter key={document.documentId} employeeId={employeeId} employee={employee} document={document} conflicts={state.conflicts} terms={terms} onSalary={onSalary} onRegister={onRegister}
          onRate={onRate} onEmployeeSaved={onEmployeeSaved} onRetry={(documentId) => { pagesRead.delete(documentId); setAttempt((value) => value + 1); }} />
      ))}
      {state.more > 0 && <p className="text-xs text-amber-700">{state.more} older document(s) were not read.</p>}
    </section>
  );
}
