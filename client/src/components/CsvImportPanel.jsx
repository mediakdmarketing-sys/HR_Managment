import { useMemo, useRef, useState, useCallback, useEffect } from "react";
import { scrollToSection } from "../utils/scrollToSection";
import { Download, FileDown, Plus, Trash2, X } from "lucide-react";
import { normalizeCsvHeader, parseDelimitedText, serializeCsv } from "../utils/csvImport";
import { buildXlsx } from "../utils/tableExport";
import { excelNumberText, excelSerialToIso, excelTimeToClock, readXlsx } from "../utils/xlsxRead";
import { excelDateQuestion } from "../utils/excelDates";
import ExcelDateReview from "./ExcelDateReview";

const inputClassName =
  "w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100";

const countResult = (result, key, fallback) =>
  Number.isInteger(result?.[key]) ? result[key] : fallback;

function CsvImportPanel({
  title,
  description,
  columns,
  requiredHeaderGroups = [],
  validateRow,
  sampleRow,
  templateName,
  // Optional: the template button's text (default "Download CSV template").
  templateLabel = "Download CSV template",
  // Optional: (headers) => message. A non-empty message is shown as a blocking validation error,
  // e.g. when the file belongs to a different import type.
  headerProblem,
  disabled = false,
  onImport,
  // Optional: Excel (.xlsx) files and templates, Excel date numbers for these columns, and a
  // server check (duplicates, validation) that must run before the import is confirmed.
  excel = false,
  dateColumns = [],
  // Optional: { columnKey: [allowed values] }; the Excel template shows each as a dropdown.
  columnLists = {},
  onPreview,
  // Optional: Excel clock times / decimal columns, several example rows in the templates, one
  // template button with a file type choice, and every checked row listed (not only problems).
  timeColumns = [],
  numberColumns = [],
  sampleRows,
  singleTemplateButton = false,
  listAllRows = false,
  // Optional: the input method shown first; custom manual-entry controls for a cell
  // ({ header, value, label, disabled, set(patch) } -> element or null); notes about the headings.
  // onPreview and onImport receive { manual } as a third argument.
  initialMethod = "file",
  renderManualCell,
  headerNotes,
  // Optional: changes when saved records are edited or deleted. The earlier check and result then no
  // longer describe what is saved, so they are dropped.
  revision,
  // Optional: called after rows were saved. The panel then clears itself and shows no result of its own.
  onFinished,
  // Optional: a choice that belongs to the check (rendered above it), why the check cannot run yet,
  // and a value whose change makes an earlier check stale.
  checkOptions,
  checkBlocked,
  checkKey = "",
  // Optional: more about a finished check, and a statement HR must tick before importing.
  checkDetails,
  confirmCheck,
  // Optional: values a typed row starts with, by column header. A row left like that counts as empty.
  manualDefaults,
}) {
  const startRow = (names, rowNumber) => ({ cells: names.map((name) => manualDefaults?.[name] ?? ""), rowNumber });
  const fileInput = useRef(null);
  const [method, setMethod] = useState(initialMethod);
  const [pasteText, setPasteText] = useState("");
  const manualStart = initialMethod === "manual";
  const [headers, setHeaders] = useState(() => (manualStart ? columns.map((column) => column.header) : []));
  const [rows, setRows] = useState(() => (manualStart ? [startRow(columns.map((column) => column.header), 2)] : []));
  // Whether the rows were typed here; only typed rows get the manual-entry controls.
  const [origin, setOrigin] = useState(initialMethod);
  const [fileName, setFileName] = useState(templateName || "import.csv");
  const [parseError, setParseError] = useState("");
  const [importError, setImportError] = useState("");
  const [result, setResult] = useState(null);
  const [isImporting, setIsImporting] = useState(false);
  const [templateType, setTemplateType] = useState("csv");
  const [check, setCheck] = useState(null); // { csv, key, result } from the server preview
  const [acknowledged, setAcknowledged] = useState(null); // the check HR ticked the statement for
  // The data already imported: the same rows are not sent a second time.
  const [importedCsv, setImportedCsv] = useState("");
  const submitting = useRef(false);
  // Excel date cells HR has not confirmed yet (utils/excelDates.js).
  const [dateQuestions, setDateQuestions] = useState([]);
  // A loaded file or pasted data is scrolled into view, so the next step is on screen.
  const [loads, setLoads] = useState(0);
  const loadedSection = useRef(null);
  useEffect(() => { if (loads) scrollToSection(loadedSection.current); }, [loads]);
  const [seenRevision, setSeenRevision] = useState(revision);
  if (seenRevision !== revision) {
    setSeenRevision(revision);
    setCheck(null);
    setResult(null);
    setImportedCsv("");
    setImportError("");
  }

  // A row nothing was typed into. It is neither checked nor sent.
  const isUntouched = useCallback((row) => row.cells.every((cell, index) => !String(cell).trim()
    || (origin === "manual" && cell === manualDefaults?.[headers[index]])), [headers, manualDefaults, origin]);
  const { errors, badRows } = useMemo(() => {
    const marked = new Set();
    if (!headers.length) return { errors: [], badRows: marked };
    const normalizedHeaders = headers.map(normalizeCsvHeader);
    const missingGroups = requiredHeaderGroups.filter(
      (group) => !group.some((header) => normalizedHeaders.includes(normalizeCsvHeader(header))),
    );
    const output = [];
    const problem = headerProblem?.(headers);
    if (problem) output.push(problem);
    if (missingGroups.length) {
      output.push(`Missing required column(s): ${missingGroups.map((group) => group.join(" or ")).join("; ")}.`);
    }
    rows.forEach((row, index) => {
      const rowNumber = row.rowNumber ?? index + 2;
      if (row.cells.length !== headers.length) {
        output.push(`Row ${rowNumber}: expected ${headers.length} columns, found ${row.cells.length}.`);
        marked.add(row.rowNumber);
        return;
      }
      if (isUntouched(row)) return;
      const values = Object.fromEntries(headers.map((header, cellIndex) => [normalizeCsvHeader(header), row.cells[cellIndex]]));
      const rowErrors = validateRow?.(values, { manual: origin === "manual" }) || [];
      rowErrors.forEach((message) => output.push(`Row ${rowNumber}: ${message}`));
      if (rowErrors.length) marked.add(row.rowNumber);
    });
    return { errors: output, badRows: marked };
  }, [headerProblem, headers, isUntouched, origin, requiredHeaderGroups, rows, validateRow]);

  // Clears everything about the current attempt (file, preview, messages, server check). It only
  // touches this panel's state; records that were already imported are not affected.
  const resetAttempt = () => {
    setHeaders([]);
    setRows([]);
    setFileName(templateName || "import.csv");
    setParseError("");
    setImportError("");
    setResult(null);
    setCheck(null);
    setImportedCsv("");
    setDateQuestions([]);
    setPasteText("");
    if (fileInput.current) fileInput.current.value = "";
    if (method === "manual") prepareManualEntry();
  };

  const applyRecords = (records, name) => {
    if (records.length < 2) throw new Error("Provide a header and at least one data row.");
    setDateQuestions([]);
    setOrigin("file");
    setHeaders(records[0].cells);
    setRows(records.slice(1).map(({ cells, line }) => ({ cells, rowNumber: line })));
    setFileName(name || templateName || "import.csv");
    setParseError("");
    setImportError("");
    setResult(null);
    setCheck(null);
    setLoads((count) => count + 1);
  };

  const failLoad = (error, fallback) => {
    setHeaders([]);
    setRows([]);
    setImportError("");
    setResult(null);
    setCheck(null);
    setParseError(error.userMessage || error.message || fallback);
  };

  const loadContent = (content, name) => {
    try {
      if (new Blob([content]).size > 2 * 1024 * 1024) {
        throw new Error("CSV content must be 2 MB or smaller.");
      }
      applyRecords(parseDelimitedText(content).records, name);
    } catch (error) {
      failLoad(error, "The delimited content could not be read.");
    }
  };

  // Excel: the first worksheet becomes the same header + rows as a CSV file.
  const loadWorkbook = async (file) => {
    try {
      const sheetRows = await readXlsx(await file.arrayBuffer());
      const header = sheetRows[0] || [];
      const indexesOf = (names) => header
        .map((cell, index) => (names.map(normalizeCsvHeader).includes(normalizeCsvHeader(cell)) ? index : -1))
        .filter((index) => index >= 0);
      const dateColumnIndexes = indexesOf(dateColumns);
      const timeColumnIndexes = indexesOf(timeColumns);
      const numberColumnIndexes = indexesOf(numberColumns);
      const dayColumn = indexesOf(["Day"])[0];
      const whoColumn = indexesOf(["Employee ID", "employeeId", "Name", "Email"])[0];
      const questions = [];
      const records = sheetRows
        .map((cells, index) => ({
          cells: Array.from({ length: Math.max(header.length, cells.length) }, (_, column) => {
            const value = cells[column] ?? "";
            if (!index) return value;
            if (dateColumnIndexes.includes(column)) {
              const date = excelSerialToIso(value);
              const day = dayColumn === undefined ? "" : String(cells[dayColumn] ?? "");
              const question = date !== value && excelDateQuestion(date, day);
              if (question) questions.push({ ...question, column, header: header[column], rowNumber: index + 1, day, who: whoColumn === undefined ? "" : String(cells[whoColumn] ?? "") });
              return date;
            }
            if (timeColumnIndexes.includes(column)) return excelTimeToClock(value);
            return numberColumnIndexes.includes(column) ? excelNumberText(value) : value;
          }),
          line: index + 1,
        }))
        .filter((record) => record.cells.some((cell) => String(cell).trim()));
      applyRecords(records, file.name);
      setDateQuestions(questions);
    } catch (error) {
      failLoad(error, "The Excel file could not be read.");
    }
  };

  const addRow = () => setRows((current) => [...current, startRow(origin === "manual" ? headers : headers.map(() => ""), Math.max(1, ...current.map((row) => row.rowNumber)) + 1)]);

  const prepareManualEntry = () => {
    setOrigin("manual");
    setCheck(null);
    setHeaders(columns.map((column) => column.header));
    setRows([startRow(columns.map((column) => column.header), 2)]);
    setFileName(templateName || "manual-entry.csv");
    setParseError("");
    setImportError("");
    setResult(null);
  };

  // `patch`: { column index: value } for one row.
  const updateCells = (rowIndex, patch) => {
    setRows((current) =>
      current.map((row, index) =>
        index === rowIndex
          ? { ...row, cells: Array.from({ length: headers.length }, (_, cellIndex) => (cellIndex in patch ? patch[cellIndex] : row.cells[cellIndex] || "")) }
          : row,
      ),
    );
    setResult(null);
  };
  const updateCell = (rowIndex, columnIndex, value) => updateCells(rowIndex, { [columnIndex]: value });
  const customCell = (row, rowIndex, header, columnIndex) => (origin !== "manual" ? null : renderManualCell?.({
    header,
    value: row.cells[columnIndex] ?? "",
    label: `Row ${row.rowNumber} ${header}`,
    disabled: disabled || isImporting,
    set: (patch) => updateCells(rowIndex, Object.fromEntries(Object.entries(patch).map(([name, value]) => [headers.indexOf(name), value]))),
  }));

  const exampleRows = () => (sampleRows || [sampleRow]).map((row) => columns.map((column) => row?.[column.key] ?? ""));
  const saveFile = (blob, name) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
  };

  const downloadExcelTemplate = () => saveFile(
    new Blob([buildXlsx(columns.map((column) => column.header), exampleRows(), "Import template", { raw: true, lists: Object.fromEntries(columns.flatMap((column, index) => (columnLists[column.key] ? [[index, columnLists[column.key]]] : []))) })], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
    (templateName || "import-template.csv").replace(/\.csv$/i, ".xlsx"),
  );

  const downloadTemplate = () => saveFile(
    new Blob([serializeCsv(columns.map((column) => column.header), exampleRows())], { type: "text/csv;charset=utf-8" }),
    templateName || "import-template.csv",
  );

  const currentCsv = useMemo(() => (headers.length ? serializeCsv(headers, rows.map((row) => (isUntouched(row) ? headers.map(() => "") : row.cells))) : ""), [headers, isUntouched, rows]);
  // The server check only counts while the data is exactly what was checked.
  const activeCheck = check && check.csv === currentCsv && check.key === checkKey ? check.result : null;
  const manual = origin === "manual";
  const blocked = checkBlocked?.({ manual }) || "";
  const statement = activeCheck ? confirmCheck?.(activeCheck) || "" : "";
  const unticked = Boolean(statement) && acknowledged !== activeCheck;

  const startOverLabel = manual ? "Clear rows and start over" : `Remove ${method === "paste" ? "pasted data" : "file"} and start over`;
  // A question ends when HR answers it, retypes the cell or removes the row.
  const openQuestions = dateQuestions.filter((question) => rows.some((row) => row.rowNumber === question.rowNumber && row.cells[question.column] === question.stored));
  const answerDates = (answers) => {
    const same = (a, b) => a.rowNumber === b.rowNumber && a.column === b.column;
    setRows((current) => current.map((row) => {
      const mine = answers.filter(({ question }) => question.rowNumber === row.rowNumber);
      return mine.length ? { ...row, cells: row.cells.map((cell, column) => mine.find(({ question }) => question.column === column)?.date ?? cell) } : row;
    }));
    setDateQuestions((current) => current.filter((question) => !answers.some((answer) => same(answer.question, question))));
    setResult(null);
  };
  const holdReason = errors.length ? `Fix ${errors.length} problem${errors.length === 1 ? "" : "s"} first.`
    : openQuestions.length ? `Confirm ${openQuestions.length} Excel date${openQuestions.length === 1 ? "" : "s"} first.` : blocked;

  const submit = async () => {
    // A second click before the screen updates does nothing.
    if (submitting.current || blocked || unticked || openQuestions.length) return;
    setImportError("");
    setResult(null);
    if (!headers.length || rows.every(isUntouched)) {
      setImportError("Add at least one non-empty data row.");
      return;
    }
    if (errors.length) {
      setImportError("Correct the listed format and required-field errors before importing.");
      return;
    }
    submitting.current = true;
    setIsImporting(true);
    let importing = false;
    try {
      if (onPreview && !activeCheck) {
        setCheck({ csv: currentCsv, key: checkKey, result: await onPreview(currentCsv, fileName, { manual: origin === "manual" }) });
        return;
      }
      importing = true;
      const importResult = await onImport(currentCsv, fileName, { manual: origin === "manual" });
      setCheck(null);
      if (onFinished) {
        if (countResult(importResult, "imported", 0)) {
          resetAttempt();
          onFinished(importResult);
        } else {
          const why = (importResult?.rows || []).slice(0, 3).map((row) => `Row ${row.rowNumber}: ${row.reason || row.message}`).join(" ");
          setImportError(`No records were imported. ${why}`.trim());
        }
        return;
      }
      setResult(importResult);
      if (!countResult(importResult, "failed", 0)) setImportedCsv(currentCsv);
    } catch (error) {
      // After a failed import the earlier check no longer says what is saved: check again.
      if (importing) setCheck(null);
      setImportError(error.response?.data?.message || error.message || "The import could not be completed.");
    } finally {
      submitting.current = false;
      setIsImporting(false);
    }
  };

  const importedRows = result?.rows || result?.results || [];
  const imported = countResult(result, "imported", 0);
  const duplicates = countResult(result, "duplicates", countResult(result, "duplicated", 0));
  const skipped = countResult(result, "skipped", 0);
  const failed = countResult(result, "failed", 0);

  return (
    <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/70">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-800">{title}</h2>
          <p className="mt-1 text-sm text-slate-500">{description}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {excel && singleTemplateButton && (
            <select aria-label="Template file type" value={templateType} onChange={(event) => setTemplateType(event.target.value)} disabled={disabled || isImporting} className="rounded-xl border border-slate-200 bg-white px-2 py-2 text-sm text-slate-700">
              <option value="csv">CSV</option>
              <option value="xlsx">Excel (.xlsx)</option>
            </select>
          )}
          <button type="button" onClick={excel && singleTemplateButton && templateType === "xlsx" ? downloadExcelTemplate : downloadTemplate} disabled={disabled || isImporting} className="action-btn !rounded-xl !px-3 !py-2 !text-sm">
            <Download size={16} aria-hidden="true" /> {templateLabel}
          </button>
          {excel && !singleTemplateButton && (
            <button type="button" onClick={downloadExcelTemplate} disabled={disabled || isImporting} className="action-btn !rounded-xl !px-3 !py-2 !text-sm">
              <Download size={16} aria-hidden="true" /> Download Excel template
            </button>
          )}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="CSV input method">
        {[
          ["file", excel ? "Upload CSV or Excel file" : "Upload CSV file"],
          ["paste", "Paste CSV content"],
          ["manual", "Enter records manually"],
        ].map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={method === value}
            disabled={disabled || isImporting}
            onClick={() => {
              setMethod(value);
              // With manual controls, typed entry starts fresh; a loaded file stays text.
              if (value === "manual" && (!headers.length || (renderManualCell && origin !== "manual"))) prepareManualEntry();
            }}
            className={`rounded-lg px-3 py-2 text-sm font-semibold ${method === value ? "bg-teal-700 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {method === "file" && (
        <label className="mt-4 flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-600 hover:border-teal-500">
          <FileDown size={19} className="text-teal-700" />
          <span>{fileName === templateName ? (excel ? "Choose a CSV or Excel (.xlsx) file" : "Choose a CSV file") : `Selected: ${fileName}`}</span>
          <input
            ref={fileInput}
            type="file"
            accept={excel ? ".csv,.xlsx,text/csv,text/tab-separated-values,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : ".csv,text/csv,text/tab-separated-values"}
            className="hidden"
            disabled={disabled || isImporting}
            onChange={async (event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              // A newly chosen file replaces the previous attempt: no stale preview or messages.
              failLoad({ message: "" }, "");
              if (file.size > 2 * 1024 * 1024) {
                setParseError("The file must be 2 MB or smaller.");
                return;
              }
              if (excel && /\.xlsx$/i.test(file.name)) {
                await loadWorkbook(file);
              } else if (/\.xls$/i.test(file.name)) {
                setParseError("Old .xls files are not supported. Save the sheet as an Excel Workbook (.xlsx) or CSV and try again.");
              } else {
                loadContent(await file.text(), file.name);
              }
            }}
          />
        </label>
      )}

      {method === "paste" && (
        <div className="mt-4 space-y-3">
          <textarea
            value={pasteText}
            onChange={(event) => setPasteText(event.target.value)}
            rows={5}
            disabled={disabled || isImporting}
            placeholder="Paste comma-separated CSV or tab-separated spreadsheet cells here."
            className={inputClassName}
          />
          <button type="button" disabled={disabled || isImporting || !pasteText.trim()} onClick={() => loadContent(pasteText, "pasted-data.csv")} className="rounded-lg bg-slate-800 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
            Preview pasted data
          </button>
        </div>
      )}

      {method === "manual" && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-slate-600">Fields marked required are validated before submission.</p>
        </div>
      )}

      {columns.length > 0 && (
        <details className="mt-4 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
          <summary className="cursor-pointer font-semibold">{excel ? "File format: required and optional columns (in order)" : "CSV format: required and optional columns (in order)"}</summary>
          <div className="mt-2 overflow-x-auto">
            <table className="min-w-full text-left">
              <thead><tr>{columns.map((column) => <th key={column.key} className="whitespace-nowrap px-2 py-1 font-semibold">{column.header}</th>)}</tr></thead>
              <tbody><tr>{columns.map((column) => <td key={column.key} className={`px-2 py-1 ${column.required ? "font-bold text-teal-800" : ""}`}>{column.required ? "Required" : column.requiredNote || "Optional"}</td>)}</tr></tbody>
              <tbody><tr>{columns.map((column) => <td key={column.key} className="max-w-40 px-2 py-1">{sampleRow?.[column.key] || "—"}</td>)}</tr></tbody>
            </table>
          </div>
          <p className="mt-2">Example row only; it is fictitious and should be replaced. The template includes the header and this safe sample.</p>
        </details>
      )}

      {parseError && (
        <div className="alert alert-error mt-3 flex flex-wrap items-start justify-between gap-3" role="alert">
          <p>{parseError}</p>
          <button type="button" onClick={resetAttempt} disabled={isImporting} aria-label="Close and reset import" className="inline-flex shrink-0 items-center gap-1 rounded-md border border-current px-2 py-1 text-xs font-semibold">
            <X size={13} aria-hidden="true" /> Close
          </button>
        </div>
      )}

      <div ref={loadedSection} className="scroll-mt-20" />
      {checkOptions && method !== "manual" && !manual && <div className="mt-4">{checkOptions({ disabled: disabled || isImporting })}</div>}

      {headers.length > 0 && <ExcelDateReview questions={openQuestions} disabled={disabled || isImporting} onAnswer={answerDates} />}

      {headers.length > 0 && (
        <>
          <div className="mt-4 flex items-center justify-between gap-2">
            <h3 className="font-semibold text-slate-800">Editable data preview ({rows.length} row(s))</h3>
            <button type="button" onClick={addRow} disabled={disabled || isImporting} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600">
              <Plus size={14} /> Add row
            </button>
          </div>
          {headerNotes?.(headers).map((note) => <p key={note} className="mt-2 text-xs font-medium text-slate-600" data-testid="import-header-note">{note}</p>)}
          {errors.length > 0 && (
            <div className="alert alert-warning mt-2 text-xs" role="status" data-testid="import-validation">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="max-h-32 min-w-[12rem] flex-1 overflow-y-auto">
                  {errors.slice(0, 20).map((error, index) => <p key={`${index}-${error}`}>{error}</p>)}
                  {errors.length > 20 && <p>And {errors.length - 20} more validation issue(s).</p>}
                </div>
                <button type="button" onClick={resetAttempt} disabled={isImporting} className="inline-flex shrink-0 items-center gap-1 rounded-md border border-current px-2 py-1 font-semibold">
                  <X size={13} aria-hidden="true" /> {startOverLabel}
                </button>
              </div>
            </div>
          )}
          <div className="mt-3 max-h-80 overflow-auto rounded-xl border border-slate-200">
            <table className="min-w-full text-left text-xs">
              <thead className="sticky top-0 z-20 bg-slate-50 text-slate-600">
                <tr>
                  <th className="sticky left-0 z-10 w-12 min-w-12 bg-slate-50 px-2 py-2">Row</th>
                  {headers.map((header, index) => <th key={`${header}-${index}`} className={`whitespace-nowrap px-2 py-2 ${index === 0 ? "sticky left-12 z-10 bg-slate-50" : ""}`}>{header}</th>)}
                  {method === "manual" && <th className="px-2 py-2">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.slice(0, 100).map((row, rowIndex) => (
                  <tr key={`${row.rowNumber}-${rowIndex}`} className={badRows.has(row.rowNumber) ? "bg-red-50" : ""} data-invalid={badRows.has(row.rowNumber) || undefined}>
                    <td className={`sticky left-0 z-10 w-12 min-w-12 px-2 py-1 ${badRows.has(row.rowNumber) ? "bg-red-50 font-bold text-red-700" : "bg-white text-slate-500"}`}>{row.rowNumber}</td>
                    {headers.map((header, columnIndex) => {
                      const definition = columns.find((column) => normalizeCsvHeader(column.header) === normalizeCsvHeader(header));
                      return (
                        <td key={`${header}-${columnIndex}`} className={`min-w-36 px-1 py-1 ${columnIndex === 0 ? `sticky left-12 z-10 ${badRows.has(row.rowNumber) ? "bg-red-50" : "bg-white"}` : ""}`}>
                          {customCell(row, rowIndex, header, columnIndex) || <input
                            type={definition?.sensitive ? "password" : "text"}
                            autoComplete="off"
                            value={row.cells[columnIndex] ?? ""}
                            onChange={(event) => updateCell(rowIndex, columnIndex, event.target.value)}
                            disabled={disabled || isImporting}
                            aria-label={`Row ${row.rowNumber} ${header}`}
                            className={inputClassName}
                          />}
                        </td>
                      );
                    })}
                    {method === "manual" && (
                      <td className="px-2 py-1">
                        <button type="button" aria-label={`Remove row ${row.rowNumber}`} onClick={() => setRows((current) => current.filter((_, index) => index !== rowIndex))} className="rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-700">
                          <Trash2 size={15} />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > 100 && <p className="mt-1 text-xs text-slate-500">Showing the first 100 rows; all rows will be imported.</p>}
        </>
      )}

      {importError && (
        <div className="alert alert-error mt-3 flex flex-wrap items-start justify-between gap-3" role="alert">
          <p>{importError}</p>
          <button type="button" onClick={resetAttempt} disabled={isImporting} className="inline-flex shrink-0 items-center gap-1 rounded-md border border-current px-2 py-1 text-xs font-semibold">
            <X size={13} aria-hidden="true" /> {startOverLabel}
          </button>
        </div>
      )}
      {activeCheck && !result && (
        <div className="mt-4 rounded-xl border border-slate-200 p-4" data-testid="import-check">
          <p className="mb-3 text-sm font-semibold text-slate-800">Check complete. Nothing has been saved yet.</p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[["Ready to import", activeCheck.ready, "text-emerald-700"], ["Duplicate (skipped)", activeCheck.duplicates, "text-amber-700"], ["Invalid (skipped)", activeCheck.failed, "text-red-700"], ["Blank", activeCheck.skipped, "text-slate-600"]]
              .map(([label, count, color]) => <div key={label} className="rounded-lg bg-slate-50 p-3"><p className="text-xs text-slate-500">{label}</p><p className={`mt-1 text-lg font-bold ${color}`}>{count ?? 0}</p></div>)}
          </div>
          <div className="mt-3 max-h-48 space-y-1 overflow-y-auto" aria-live="polite">
            {(() => {
              const problemRows = (activeCheck.rows || []).filter((row) => row.status !== "ready" || row.warning);
              const readyRows = (activeCheck.rows || []).filter((row) => row.status === "ready");
              const showAllRows = listAllRows || activeCheck.rows.length <= 8;
              const displayRows = showAllRows ? activeCheck.rows : problemRows;
              
              if (displayRows.length === 0 && readyRows.length > 0) {
                return (
                  <p className="alert alert-success text-xs">
                    All {readyRows.length} row{readyRows.length === 1 ? "" : "s"} passed validation and {readyRows.length === 1 ? "is" : "are"} ready to import.
                  </p>
                );
              }
              
              return displayRows.map((row, index) => (
                <p key={`${row.rowNumber}-${index}`} className={`alert text-xs ${row.status === "failed" ? "alert-error" : row.status === "ready" && !row.warning ? "alert-success" : "alert-warning"}`}>
                  Row {row.rowNumber}: {row.status === "failed" ? "invalid" : row.status} — {row.message}
                </p>
              ));
            })()}
          </div>
          {checkDetails?.(activeCheck)}
          {statement && (
            <label className="mt-3 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm font-semibold text-amber-900">
              <input type="checkbox" className="mt-0.5 h-4 w-4" checked={!unticked} onChange={(event) => setAcknowledged(event.target.checked ? activeCheck : null)} />
              <span>{statement}</span>
            </label>
          )}
          <p className="mt-2 text-xs text-slate-500">Only the ready rows are imported. Fix the others in the table above and check again, or import the ready rows now.</p>
        </div>
      )}
      {result && (
        <div className="mt-4 rounded-xl border border-slate-200 p-4">
          <div className="mb-3 flex justify-end">
            <button type="button" onClick={resetAttempt} className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2 py-1 text-xs font-semibold text-slate-600" aria-label="Close import results">
              <X size={13} aria-hidden="true" /> Close
            </button>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ["Imported", imported, "text-emerald-700"],
              ["Duplicate", duplicates, "text-amber-700"],
              ["Skipped", skipped, "text-slate-600"],
              ["Failed", failed, "text-red-700"],
            ].map(([label, count, color]) => <div key={label} className="rounded-lg bg-slate-50 p-3"><p className="text-xs text-slate-500">{label}</p><p className={`mt-1 text-lg font-bold ${color}`}>{count}</p></div>)}
          </div>
          {importedRows.length > 0 && (
            <div className="mt-3 max-h-48 space-y-1 overflow-y-auto" aria-live="polite">
              {importedRows.map((row, index) => (
                <p key={`${row.rowNumber}-${index}`} className={`alert text-xs ${row.status === "failed" ? "alert-error" : row.warning ? "alert-warning" : row.status === "imported" ? "alert-success" : "alert-info"}`}>
                  Row {row.rowNumber}: {row.status} — {row.message || row.reason || "No details returned."}
                </p>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
        {holdReason && headers.length > 0 && <p className="text-xs font-semibold text-amber-700" data-testid="import-hold">{holdReason}</p>}
        <button type="button" onClick={submit} disabled={disabled || isImporting || !headers.length || Boolean(holdReason) || unticked || (activeCheck && !activeCheck.ready) || (importedCsv !== "" && importedCsv === currentCsv)} className="rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-50">
          {isImporting ? (activeCheck ? "Importing…" : "Checking…") : importedCsv !== "" && importedCsv === currentCsv ? "Import complete" : onPreview ? (activeCheck ? `Import ${activeCheck.ready} ready record${activeCheck.ready === 1 ? "" : "s"}` : "Check records") : "Validate and import"}
        </button>
      </div>
    </section>
  );
}

export default CsvImportPanel;
