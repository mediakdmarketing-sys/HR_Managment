import { useEffect, useMemo, useRef, useState } from "react";
import { Download, Eye, Loader2, PencilLine, Printer, Save, X } from "lucide-react";
import { toast } from "../utils/toast";
import { updateUser } from "../api/userApi";
import { createContractRecord, setContractRenewal, updateContractRecord } from "../api/templateApi";
import PasswordConfirmDialog from "./PasswordConfirmDialog";
import { isReauthRequired } from "../utils/reauth";
import { useDiscardGuard } from "./ui/useDiscardGuard";
import {
  CONTRACT_TYPES,
  PROFILE_FIELDS,
  TITLES,
  amountInWords,
  createContract,
  createOfferLetter,
  createServiceLetter,
  offerLetterIssues,
} from "../letters/letterDefaults";
import LetterLibraryPanel from "./LetterLibraryPanel";
import ContractClauses from "./ContractClauses";
import { REFEREE_FIELDS, toggleClause } from "../letters/contractStandard";
import { useLetterLibrary } from "../letters/useLetterLibrary";
import { applyTemplate } from "../letters/templateFields";
import { recordIssuedLetter } from "../api/templateApi";
import DutyTemplatePicker from "./DutyTemplatePicker";

// The PDF library is large, so it is only downloaded when a letter is opened.
const loadPdfModule = () => import("../letters/renderLetterPdf.jsx");

const inputClassName =
  "mt-1 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-normal text-slate-700 outline-none transition focus:border-teal-500 focus:ring-2 focus:ring-teal-100";

const LIST_HINT = "One item per line";

const offerSections = [
  { title: "Letter", fields: [{ key: "date", label: "Letter date", type: "date" }] },
  {
    title: "To",
    fields: [
      { key: "title", label: "Title", type: "select", options: TITLES },
      { key: "fullName", label: "Full name", required: true },
      { key: "address", label: "Address", type: "textarea", rows: 3, hint: "Each line prints on its own line", span: 2 },
      { key: "nationalId", label: "National ID card no." },
    ],
  },
  {
    title: "1. Position & Start Date",
    fields: [
      { key: "designation", label: "Position", required: true },
      { key: "department", label: "Department" },
      { key: "joiningDate", label: "Start date", type: "date", required: true },
      { key: "reportingTo", label: "Reporting to" },
    ],
  },
  {
    title: "2. Compensation",
    fields: [
      { key: "currency", label: "Currency", type: "select", options: ["LKR", "USD", "INR", "GBP", "EUR"] },
      { key: "salaryAmount", label: "Monthly salary", required: true, inputMode: "numeric", placeholder: "40000" },
      { key: "salaryWords", label: "Amount in words", hint: "Filled in automatically; you can edit it", span: 2 },
      { key: "initialSalaryAmount", label: "First salary, if it changes later", inputMode: "numeric", hint: "Leave empty for one salary. Monthly salary above is then the later one." },
      { key: "salaryChangeMonth", label: "Later salary starts in", type: "month" },
      { key: "initialSalaryWords", label: "First salary in words", hint: "Filled in automatically; you can edit it", span: 2 },
      { key: "salaryNote", label: "Salary terms", type: "textarea", rows: 2, span: 2 },
      { key: "confidentiality", label: "Salary confidentiality", type: "textarea", rows: 4, span: 2, hint: "Leave empty to remove this paragraph" },
      { key: "paymentDay", label: "Payment day of month", placeholder: "10th" },
    ],
  },
  {
    title: "3. Working Hours",
    fields: [
      { key: "workDays", label: "Work schedule" },
      { key: "workHours", label: "Working hours" },
      { key: "breaks", label: "Breaks", span: 2 },
    ],
  },
  {
    title: "4. Job Responsibilities",
    fields: [
      { key: "responsibilities", label: "Responsibilities", required: true, type: "textarea", rows: 5, hint: LIST_HINT, span: 2 },
      { key: "responsibilitiesNote", label: "Closing note", type: "textarea", rows: 2, span: 2 },
    ],
  },
  {
    title: "5. Probation & Performance Review",
    fields: [{ key: "probationPeriod", label: "Probation period", hint: "e.g. six (6) months" }],
  },
  {
    title: "6. Leave Policy",
    fields: [{ key: "leavePolicy", label: "Leave policy", type: "textarea", rows: 4, hint: "Each line is a paragraph", span: 2 }],
  },
  {
    title: "7. Early Termination Clause",
    fields: [{ key: "noticePeriod", label: "Notice period", hint: "e.g. one (1) month's" }],
  },
  {
    title: "8. Employment Terms",
    fields: [{ key: "employmentTerms", label: "Employment terms", type: "textarea", rows: 4, hint: "Each line is a paragraph", span: 2 }],
  },
  {
    title: "9. Location & Work Requirements",
    fields: [
      { key: "workArrangement", label: "Work arrangement", span: 2 },
      { key: "workRequirements", label: "Requirements", type: "textarea", rows: 4, hint: LIST_HINT, span: 2 },
      { key: "workRequirementsNote", label: "Closing note", span: 2 },
    ],
  },
  {
    title: "9.1 Documents Required for Submission",
    fields: [
      { key: "documentsIntro", label: "Introduction", span: 2 },
      { key: "documentsRequired", label: "Documents", type: "textarea", rows: 10, hint: "One per line; start a line with \"- \" to list it under the line above", span: 2 },
      { key: "documentInstructions", label: "Important instructions", type: "textarea", rows: 3, hint: LIST_HINT, span: 2 },
    ],
  },
  {
    title: "Signature",
    fields: [
      { key: "signatoryName", label: "Signatory name", hint: "Optional" },
      { key: "signatoryTitle", label: "Signatory title" },
    ],
  },
];

const serviceSections = [
  {
    title: "Letter",
    fields: [
      { key: "date", label: "Letter date", type: "date" },
      { key: "referenceNo", label: "Reference no." },
    ],
  },
  {
    title: "Employee",
    fields: [
      { key: "title", label: "Title", type: "select", options: TITLES, hint: "Sets he / she / they in the letter" },
      { key: "fullName", label: "Full name", required: true },
      { key: "nationalId", label: "National ID card no." },
      { key: "employeeId", label: "Employee ID" },
    ],
  },
  {
    title: "1. Employment Details",
    fields: [
      { key: "designation", label: "Designation", required: true },
      { key: "department", label: "Department" },
      { key: "joiningDate", label: "Date joined", type: "date", required: true },
      { key: "currentlyEmployed", label: "Currently employed", type: "checkbox" },
      { key: "lastWorkingDate", label: "Last working day", type: "date", hiddenWhen: (letter) => letter.currentlyEmployed },
      { key: "employmentType", label: "Employment type", type: "select", options: ["Full-time", "Part-time", "Contract", "Internship"] },
      { key: "workArrangement", label: "Work arrangement" },
    ],
  },
  {
    title: "2. Duties & Responsibilities",
    fields: [{ key: "responsibilities", label: "Responsibilities", required: true, type: "textarea", rows: 5, hint: LIST_HINT, span: 2 }],
  },
  {
    title: "3. Conduct & Performance",
    fields: [
      {
        key: "conduct",
        label: "Conduct paragraph",
        type: "textarea",
        rows: 4,
        span: 2,
        hint: "{name}, {Subject}, {subject}, {object} and {possessive} are replaced automatically",
      },
      { key: "purpose", label: "Issued for", hint: "e.g. whatever purpose it may serve", span: 2 },
    ],
  },
  {
    title: "Signature",
    fields: [
      { key: "signatoryName", label: "Signatory name", hint: "Optional" },
      { key: "signatoryTitle", label: "Signatory title" },
    ],
  },
];

const contractSections = [
  {
    title: "Contract",
    fields: [
      { key: "date", label: "Contract date", type: "date" },
      { key: "referenceNo", label: "Reference no.", hint: "Optional" },
    ],
  },
  {
    title: "1. Employee Details",
    fields: [
      { key: "title", label: "Title", type: "select", options: TITLES },
      { key: "fullName", label: "Full name", required: true },
      { key: "nationalId", label: "National ID no." },
      { key: "email", label: "Email" },
      { key: "phone", label: "Phone" },
      { key: "address", label: "Address", type: "textarea", rows: 3, span: 2 },
    ],
  },
  {
    title: "2. Position & Contract Period",
    fields: [
      { key: "designation", label: "Position", required: true },
      { key: "department", label: "Department" },
      { key: "contractType", label: "Contract type", type: "select", options: ["", ...CONTRACT_TYPES] },
      { key: "reportingTo", label: "Reporting to" },
      { key: "startDate", label: "Start date", type: "date", required: true },
      { key: "endDate", label: "End date", type: "date", hint: "Leave empty if there is none" },
    ],
  },
  {
    title: "3. Compensation",
    fields: [
      { key: "currency", label: "Currency", type: "select", options: ["LKR", "USD", "INR", "GBP", "EUR"] },
      { key: "salaryAmount", label: "Monthly salary", inputMode: "numeric" },
      { key: "salaryWords", label: "Amount in words", hint: "Filled in automatically; you can edit it", span: 2 },
      { key: "paymentDay", label: "Payment day of month" },
    ],
  },
  {
    title: "4. Working Hours",
    fields: [
      { key: "workDays", label: "Work schedule" },
      { key: "workHours", label: "Working hours" },
    ],
  },
  {
    title: "5. Terms",
    fields: [{ key: "terms", label: "Contract terms", type: "textarea", rows: 8, span: 2, hint: "Anything to add to the agreement. Each line is a paragraph." }],
  },
  {
    title: "Agreement details",
    standard: true,
    fields: [
      { key: "agreementDate", label: "Agreement date", type: "date" },
      { key: "probationPeriod", label: "Probation period" },
      { key: "noticePeriod", label: "Notice period" },
      { key: "duties", label: "Duties of the role", type: "textarea", rows: 10, span: 2, hint: "One duty per line" },
      { key: "leavePolicy", label: "Leave policy", type: "textarea", rows: 4, span: 2 },
      { key: "initialSalaryAmount", label: "First salary (only if it changes later)", inputMode: "numeric" },
      { key: "salaryChangeMonth", label: "Month the salary above applies from", type: "month" },
      { key: "initialSalaryWords", label: "First salary in words", span: 2 },
    ],
  },
  ...[1, 2].map((number) => ({
    title: `Referee ${number}`,
    standard: true,
    fields: REFEREE_FIELDS.map(([key, label]) => ({ key: `referee${number}${key}`, label: `Referee ${number} ${label.toLowerCase()}` })),
  })),
  {
    title: "Signature",
    fields: [
      { key: "signatoryName", label: "Signatory name", hint: "Optional" },
      { key: "signatoryTitle", label: "Signatory title" },
    ],
  },
];

const KINDS = {
  offer: { label: "Offer letter", sections: offerSections, create: createOfferLetter },
  service: { label: "Service letter", sections: serviceSections, create: createServiceLetter },
  contract: { label: "Contract form", sections: contractSections, create: createContract },
};

const Field = ({ field, letter, onChange }) => {
  if (field.hiddenWhen?.(letter)) return null;
  const value = letter[field.key] ?? "";
  const common = {
    name: field.key,
    required: field.required,
    value,
    onChange: (event) => onChange(field.key, event.target.value),
    className: inputClassName,
  };

  if (field.type === "checkbox") {
    return (
      <label className="flex items-center gap-2 self-end pb-3 text-sm font-semibold text-slate-700">
        <input
          type="checkbox"
          checked={Boolean(letter[field.key])}
          onChange={(event) => onChange(field.key, event.target.checked)}
          className="h-4 w-4 accent-teal-700"
        />
        {field.label}
      </label>
    );
  }

  return (
    <label className={`block text-sm font-semibold text-slate-700 ${field.span === 2 ? "sm:col-span-2" : ""}`}>
      {field.label}
      {field.required && <span className="text-red-600"> *</span>}
      {field.type === "textarea" ? (
        <textarea {...common} rows={field.rows || 3} className={`${inputClassName} leading-6`} />
      ) : field.type === "select" ? (
        <select {...common}>
          {field.options.map((option) => (
            <option key={option} value={option}>{option || "Not stated"}</option>
          ))}
        </select>
      ) : (
        <input
          {...common}
          type={field.type || "text"}
          inputMode={field.inputMode}
          placeholder={field.placeholder}
        />
      )}
      {field.hint && <span className="mt-1 block text-xs font-normal text-slate-400">{field.hint}</span>}
    </label>
  );
};

// `record` is a saved contract form being edited; `partyType` says whether a new one belongs to
// an employee or a recruitment candidate. Letters are not saved, only downloaded or printed.
function LetterEditor({ type, employee, settings, onClose, onProfileSaved, record = null, partyType = "employee", onSaved, startAsRenewal = false }) {
  const isOffer = type === "offer";
  const isContract = type === "contract";
  const { label, sections, create } = KINDS[type];
  const initialLetter = useMemo(
    // A saved record shows only what was saved: newer fields stay empty rather than taking today's defaults.
    () => (record
      ? { ...Object.fromEntries(Object.keys(create(employee, settings.company)).map((key) => [key, ""])), ...record.contract }
      : create(employee, settings.company)),
    [employee, create, settings.company, record],
  );
  const [saved, setSaved] = useState(record);
  // Renewals are stored apart from original contracts. Only an employee contract can be a renewal.
  const [isRenewal, setIsRenewal] = useState(record ? Boolean(record.isRenewal) : startAsRenewal);
  const [moveReason, setMoveReason] = useState(null);
  const [isMoving, setIsMoving] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [salaryReason, setSalaryReason] = useState("");
  const [askPassword, setAskPassword] = useState(false);
  const [letter, setLetter] = useState(initialLetter);
  const [salaryWordsEdited, setSalaryWordsEdited] = useState(false);
  const [firstWordsEdited, setFirstWordsEdited] = useState(false);
  // The warnings HR accepted by pressing the button a second time.
  const [acceptedChecks, setAcceptedChecks] = useState("");
  const [saveToProfile, setSaveToProfile] = useState(true);
  const [preview, setPreview] = useState({ url: "", error: "", props: null });
  const [isDownloading, setIsDownloading] = useState(false);
  const [mobileView, setMobileView] = useState("edit");
  const downloadingRef = useRef(false);
  // Typed letter details are only dropped after a yes; a download counts as keeping them.
  const [downloads, setDownloads] = useState(0);
  const { mayDiscard, panelProps } = useDiscardGuard(true, isContract ? saved?.version || 0 : downloads);
  const close = async () => { if (await mayDiscard()) onClose(); };
  const closeRef = useRef(close);
  useEffect(() => { closeRef.current = close; });

  const library = useLetterLibrary({ settings, snapshot: record?.snapshot, employeeId: employee.id, type });
  const { company, logo, signature, stamp, appearance } = library.look;
  const lookKey = JSON.stringify([company, appearance, logo?.id || logo?.updatedAt || "", signature?.id || signature?.updatedAt || "", stamp?.id || stamp?.updatedAt || ""]);
  const pdfProps = useMemo(
    () => ({ letter, company, logo, signature, stamp, appearance }),
    // The look is compared by its content, so an unchanged one does not redraw the preview.
    [letter, lookKey], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // What was downloaded or printed is kept with the look it had. Contracts keep theirs when saved.
  const recordIssue = () => {
    if (isContract) return;
    recordIssuedLetter({ employeeId: employee.id, type, fields: letter, assets: library.chosen })
      .then((response) => { if (response.data?.data?.id) library.setIssued((current) => [response.data.data, ...current]); })
      .catch(() => toast.warn("The letter was produced, but it could not be added to the issued list."));
  };

  // Re-render the PDF preview shortly after the user stops typing.
  useEffect(() => {
    let cancelled = false;
    let url = "";
    const timer = window.setTimeout(async () => {
      try {
        const { renderLetterPdf } = await loadPdfModule();
        const blob = await renderLetterPdf(type, pdfProps);
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setPreview({ url, error: "", props: pdfProps });
      } catch {
        if (!cancelled) {
          setPreview((current) => ({ ...current, error: "Unable to render the preview.", props: pdfProps }));
        }
      }
    }, 450);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (url) window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
  }, [pdfProps, type]);

  useEffect(() => {
    const closeOnEscape = (event) => {
      if (event.key === "Escape") closeRef.current();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, []);

  const updateField = (key, value) => {
    setLetter((current) => {
      const next = { ...current, [key]: value };
      if ((key === "salaryAmount" || key === "currency") && !salaryWordsEdited) {
        next.salaryWords = amountInWords(next.currency, String(next.salaryAmount).replace(/,/g, ""));
      }
      if ((key === "initialSalaryAmount" || key === "currency") && !firstWordsEdited) {
        next.initialSalaryWords = amountInWords(next.currency, String(next.initialSalaryAmount || "").replace(/,/g, ""));
      }
      return next;
    });
    if (key === "salaryWords") setSalaryWordsEdited(true);
    if (key === "initialSalaryWords") setFirstWordsEdited(true);
  };

  const isRendering = preview.props !== pdfProps;
  const previewUrl = preview.url;
  const previewError = isRendering ? "" : preview.error;

  const missingFields = sections
    .flatMap((section) => section.fields)
    .filter((field) => field.required && !field.hiddenWhen?.(letter) && !String(letter[field.key] ?? "").trim())
    .map((field) => field.label);

  const issues = isOffer ? offerLetterIssues(letter, settings.company) : { missing: missingFields, check: [] };
  const checkKey = issues.check.join("|");

  // Stops an incomplete letter, and asks once about details that look wrong.
  const readyToIssue = () => {
    if (issues.missing.length) {
      toast.error(`Please fill in: ${issues.missing.join(", ")}`, { theme: "dark" });
      return false;
    }
    if (issues.check.length && acceptedChecks !== checkKey) {
      setAcceptedChecks(checkKey);
      toast.warn("Check the details listed above the form, then press the button again to continue.", { theme: "dark" });
      return false;
    }
    return true;
  };

  const saveProfileChanges = async () => {
    // Only fields HR actually changed are written back to the employee record.
    // The joining date is never saved from a letter: changing it needs its source document, so it is
    // changed in Employee Edit, where the change is recorded (3A.2).
    const fields = (isOffer ? PROFILE_FIELDS : [...PROFILE_FIELDS, "lastWorkingDate"]).filter((field) => field !== "joiningDate");
    const changes = Object.fromEntries(
      fields
        .filter((field) => letter[field] !== initialLetter[field])
        .map((field) => [field, letter[field]]),
    );
    if (letter.joiningDate !== initialLetter.joiningDate) {
      toast.info("The start date on the letter was not saved to the employee record. To change the joining date, use Edit on the employee and name its source.", { theme: "dark" });
    }
    if (!isOffer && letter.currentlyEmployed) delete changes.lastWorkingDate;
    if (!Object.keys(changes).length) return;
    try {
      const response = await updateUser(employee.id, changes);
      onProfileSaved?.(response.data.data);
    } catch {
      toast.error("The PDF was downloaded, but the employee details could not be saved.", { theme: "dark" });
    }
  };

  const download = async () => {
    if (!readyToIssue()) return;
    if (downloadingRef.current) return;
    downloadingRef.current = true;
    setIsDownloading(true);
    try {
      const { renderLetterPdf } = await loadPdfModule();
      const blob = await renderLetterPdf(type, pdfProps);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${letter.fullName || employee.name} - ${label}.pdf`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      recordIssue();
      if (saveToProfile && !isContract) await saveProfileChanges();
      setDownloads((count) => count + 1);
      toast.success(`${label} downloaded`, { theme: "dark" });
    } catch {
      toast.error("Unable to generate the PDF.", { theme: "dark" });
    } finally {
      downloadingRef.current = false;
      setIsDownloading(false);
    }
  };

  // Changing a saved contract's salary needs a reason; the server also asks for the password.
  const salaryText = (contract) => {
    const amount = String(contract?.salaryAmount ?? "").replace(/,/g, "").trim();
    return amount ? `${contract.currency} ${Number(amount)}` : "";
  };
  const salaryChanged = Boolean(isContract && saved && salaryText(saved.contract) !== salaryText(letter));

  // Saves the contract form: a new one the first time, then the same record.
  const save = async () => {
    if (isSaving) return;
    setSaveError("");
    if (!letter.fullName.trim()) return setSaveError("Full name is required.");
    if (letter.startDate && letter.endDate && letter.endDate < letter.startDate) return setSaveError("The end date cannot be before the start date.");
    if (salaryChanged && salaryReason.trim().length < 10) return setSaveError("Give a reason of at least 10 characters for changing the salary.");
    setIsSaving(true);
    try {
      const contract = Object.fromEntries(Object.keys(create(employee, settings.company)).map((key) => [key, letter[key] ?? ""]));
      const response = saved
        ? await updateContractRecord(saved.id, { contract, assets: library.chosen, version: saved.version, ...(salaryChanged ? { salaryReason: salaryReason.trim() } : {}) })
        : await createContractRecord({ partyType, partyId: employee.id, contract, isRenewal, assets: library.chosen });
      setSaved(response.data.data);
      setSalaryReason("");
      onSaved?.(response.data.data);
      toast.success("Contract form saved", { theme: "dark" });
    } catch (error) {
      if (isReauthRequired(error)) setAskPassword(true);
      else setSaveError(error.response?.data?.message || "The contract form could not be saved.");
    } finally {
      setIsSaving(false);
    }
    return undefined;
  };

  // Moving keeps the saved contents, so unsaved typing is saved first.
  const unsaved = isContract && saved && Object.keys(create(employee, settings.company)).some((key) => String(letter[key] ?? "") !== String(saved.contract[key] ?? ""));

  const move = async () => {
    if (isMoving) return;
    setSaveError("");
    setIsMoving(true);
    try {
      const response = await setContractRenewal(saved.id, { isRenewal: !saved.isRenewal, version: saved.version, reason: moveReason });
      setSaved(response.data.data);
      setIsRenewal(response.data.data.isRenewal);
      onSaved?.(response.data.data);
      setMoveReason(null);
      toast.success(response.data.data.isRenewal ? "Moved to Contract Renewals" : "Moved to original contracts", { theme: "dark" });
    } catch (error) {
      setSaveError(error.response?.data?.message || "The contract could not be moved.");
    } finally {
      setIsMoving(false);
    }
  };

  const print = () => {
    if (!readyToIssue()) return;
    if (!previewUrl || isRendering) {
      toast.info("Wait for the latest letter preview before printing.", { theme: "dark" });
      return;
    }
    if (!window.open(previewUrl, "_blank")) {
      toast.error("Allow pop-ups for this site to print the letter.", { theme: "dark" });
    } else recordIssue();
  };

  return (
    <div {...panelProps} className="fixed inset-0 z-[70] flex bg-slate-900/60 sm:p-4" role="dialog" aria-modal="true" aria-label={label}>
      <div className="app-bg mx-auto flex h-full w-full max-w-[1500px] flex-col overflow-hidden bg-slate-100 shadow-2xl sm:rounded-2xl">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-bold text-slate-800">
              {label} · {employee.name}
            </h2>
            <p className="text-xs text-slate-500">Edit the details on the left; the preview shows the exact PDF.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-xl border border-slate-200 p-1 lg:hidden">
              {[
                ["edit", "Edit", PencilLine],
                ["preview", "Preview", Eye],
              ].map(([value, text, Icon]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setMobileView(value)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold ${
                    mobileView === value ? "bg-teal-700 text-white" : "text-slate-600"
                  }`}
                >
                  <Icon size={15} />
                  {text}
                </button>
              ))}
            </div>
            {isContract && (
              <button type="button" onClick={save} disabled={isSaving} className="inline-flex items-center gap-2 rounded-xl border border-teal-700 px-4 py-2.5 text-sm font-semibold text-teal-800 hover:bg-teal-50 disabled:cursor-wait disabled:opacity-60">
                {isSaving ? <Loader2 className="animate-spin" size={17} /> : <Save size={17} />}
                Save
              </button>
            )}
            <label className={`hidden items-center gap-2 text-sm text-slate-600 ${isContract ? "" : "md:flex"}`} title="Saves title, designation, address, national ID and dates to the employee record">
              <input
                type="checkbox"
                checked={saveToProfile}
                onChange={(event) => setSaveToProfile(event.target.checked)}
                className="h-4 w-4 accent-teal-700"
              />
              Save details to employee profile
            </label>
            <button
              type="button"
              onClick={download}
              disabled={isDownloading}
              className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:cursor-wait disabled:opacity-60"
            >
              {isDownloading ? <Loader2 className="animate-spin" size={17} /> : <Download size={17} />}
              Download PDF
            </button>
            <button
              type="button"
              onClick={print}
              disabled={!previewUrl || isRendering}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Printer size={17} />
              Print
            </button>
            <button
              type="button"
              onClick={close}
              className="rounded-xl p-2.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              aria-label="Close letter editor"
            >
              <X size={20} />
            </button>
          </div>
        </header>

        <div className="grid min-h-0 flex-1 lg:grid-cols-2">
          <form
            onSubmit={(event) => event.preventDefault()}
            className={`min-h-0 space-y-4 overflow-y-auto p-4 sm:p-6 ${mobileView === "edit" ? "block" : "hidden"} lg:block`}
          >
            {isOffer && (issues.missing.length > 0 || issues.check.length > 0) && (
              <div role="status" className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
                {issues.missing.length > 0 && <p><span className="font-semibold">Needed before this letter can be downloaded:</span> {issues.missing.join(", ")}.</p>}
                {issues.check.length > 0 && (
                  <>
                    <p className="mt-1 font-semibold">Please check:</p>
                    <ul className="list-disc pl-5">{issues.check.map((item) => <li key={item}>{item}</li>)}</ul>
                  </>
                )}
              </div>
            )}
            <LetterLibraryPanel
              type={type}
              letter={letter}
              library={library}
              onUseTemplate={(template) => {
                setLetter((current) => applyTemplate(current, template));
                for (const kind of ["logo", "signature", "stamp"]) library.choose(kind, template.assets?.[`${kind}Id`] || "");
              }}
              onUseIssued={(item) => { setLetter((current) => ({ ...current, ...item.fields })); library.useSnapshot(item.snapshot); }}
            />
            {isContract && (
              <ContractClauses
                letter={letter}
                onToggle={(id) => updateField("includedClauses", toggleClause(letter, id))}
                onUseStandard={() => setLetter((current) => {
                  const fresh = create(employee, settings.company);
                  return { ...current, ...Object.fromEntries(Object.entries(fresh).filter(([key]) => !current[key])), format: "standard" };
                })}
              />
            )}
            {sections.filter((section) => !section.standard || letter.format === "standard").map((section) => (
              <fieldset key={section.title} className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/70">
                <legend className="sr-only">{section.title}</legend>
                <h3 className="mb-4 text-sm font-bold uppercase tracking-wide text-teal-700">{section.title}</h3>
                <div className="grid gap-4 sm:grid-cols-2">
                  {section.fields.map((field) => (
                    <Field key={field.key} field={field} letter={letter} onChange={updateField} />
                  ))}
                </div>
                {isOffer && section.title === "4. Job Responsibilities" && (
                  <DutyTemplatePicker position={letter.designation} duties={letter.responsibilities} onUse={(duties) => updateField("responsibilities", duties)} />
                )}
              </fieldset>
            ))}
            {isContract && partyType === "employee" && (
              <div className="rounded-2xl bg-white p-4 text-sm text-slate-700 shadow-sm ring-1 ring-slate-200/70">
                {!saved ? (
                  <label className="flex items-start gap-2">
                    <input type="checkbox" checked={isRenewal} onChange={(event) => setIsRenewal(event.target.checked)} className="mt-0.5 h-4 w-4 accent-teal-700" />
                    <span><span className="font-semibold">This is a contract renewal</span><span className="block text-xs text-slate-500">Saved under Contract Renewals. Its start date is not a new joining date.</span></span>
                  </label>
                ) : (
                  <div className="space-y-2">
                    <p><span className="font-semibold">{saved.isRenewal ? "Contract renewal" : "Original contract"}</span></p>
                    {moveReason === null ? (
                      <button type="button" className="action-btn" disabled={unsaved} onClick={() => setMoveReason("")}>
                        {saved.isRenewal ? "Move to original contracts" : "Move to Contract Renewals"}
                      </button>
                    ) : (
                      <div className="space-y-2">
                        <label className="block text-sm font-semibold">
                          Reason for moving (at least 10 characters)
                          <input type="text" value={moveReason} maxLength={500} onChange={(event) => setMoveReason(event.target.value)} className={inputClassName} />
                        </label>
                        <div className="flex gap-2">
                          <button type="button" className="action-btn" disabled={isMoving || moveReason.trim().length < 10} onClick={move}>Confirm move</button>
                          <button type="button" className="action-btn" disabled={isMoving} onClick={() => setMoveReason(null)}>Cancel</button>
                        </div>
                      </div>
                    )}
                    {unsaved && <p className="text-xs text-slate-500">Save your changes before moving this contract.</p>}
                  </div>
                )}
              </div>
            )}
            {salaryChanged && (
              <label className="block rounded-2xl bg-white p-4 text-sm font-semibold text-slate-700 shadow-sm ring-1 ring-slate-200/70">
                Reason for changing the salary (at least 10 characters)
                <input type="text" value={salaryReason} maxLength={500} onChange={(event) => setSalaryReason(event.target.value)} className={inputClassName} />
              </label>
            )}
            {saveError && <p role="alert" className="alert alert-error">{saveError}</p>}
            <label className={`items-center gap-2 rounded-2xl bg-white p-4 text-sm text-slate-600 ring-1 ring-slate-200/70 md:hidden ${isContract ? "hidden" : "flex"}`}>
              <input
                type="checkbox"
                checked={saveToProfile}
                onChange={(event) => setSaveToProfile(event.target.checked)}
                className="h-4 w-4 accent-teal-700"
              />
              Save details to employee profile
            </label>
          </form>

          <div className={`relative min-h-0 border-slate-200 bg-slate-50 p-3 sm:p-4 lg:border-l ${mobileView === "preview" ? "block" : "hidden"} lg:block`}>
            {previewUrl && (
              <iframe
                title={`${label} preview`}
                src={`${previewUrl}#toolbar=0&navpanes=0&view=FitH`}
                className="h-full w-full rounded-xl border border-slate-200 bg-white"
              />
            )}
            {(isRendering || previewError) && (
              <div className="absolute right-6 top-6 flex items-center gap-2 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 shadow ring-1 ring-slate-200/70">
                {previewError ? (
                  <span className="text-red-600">{previewError}</span>
                ) : (
                  <>
                    <Loader2 className="animate-spin text-teal-600" size={14} />
                    Updating preview…
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
      {askPassword && (
        <PasswordConfirmDialog
          title="Confirm your password to save"
          description="A contract's salary needs your password again."
          onConfirmed={async () => { setAskPassword(false); await save(); }}
          onClose={() => setAskPassword(false)}
        />
      )}
    </div>
  );
}

export default LetterEditor;
