import { useCallback, useEffect, useRef, useState } from "react";
import PageHeader from "../components/ui/PageHeader";
import { ChevronLeft, ChevronRight, Download, Users } from "lucide-react";
import { toast } from "../utils/toast";
import UserLayout from "../layouts/UserLayout";
import BackButton from "../components/ui/BackButton";
import { getLetterhead } from "../api/templateApi";
import {
  confirmPayrollPayment,
  getInternalBankExport,
  getPayroll,
  savePayrollRecord,
  sharePayslip,
  sharedPayslipUrl,
} from "../api/payrollApi";
import PayrollEntryDialog from "../components/PayrollEntryDialog";
import ReadinessPanel from "../components/payroll/ReadinessPanel";
import CalculationDialog from "../components/payroll/CalculationDialog";
import PayrollDetails from "../components/payroll/PayrollDetails";
import PayrollRow, { ROW_GRID } from "../components/payroll/PayrollRow";
import SalaryConfirmationDialog from "../components/payroll/SalaryConfirmationDialog";
import { EmptyState, FilterChips, SearchBox, SelectBox, StatCard, StatGrid } from "../components/ui/Kit";
import { PAYMENT_FILTERS, reviewNeeded, rowState } from "../utils/payrollRow";
import { SYSTEM_PAYROLL_FROM } from "../utils/workRules";
import { getRole } from "../utils/auth";
import PasswordConfirmDialog from "../components/PasswordConfirmDialog";
import { serializeCsv } from "../utils/csvImport";
import { DEFAULT_COMPANY } from "../letters/companyDefaults";
import PayslipPreview from "../payslips/PayslipPreview";
import { buildPayslip, formatMoney, formatPeriod } from "../payslips/payslipData";
import { payslipMessage, whatsappWebUrl } from "../payslips/whatsapp";
import Pagination from "../components/ui/Pagination";
import { usePagination } from "../utils/usePagination";
import { useSessionState } from "../utils/useSessionState";
import { Loading } from "../components/ui/Loader";
import { userToday } from "../utils/userTime.js";

const DEFAULT_APPEARANCE = {
  themeColor: "#3b7a2f",
  preset: "classic",
  headerStyle: "rule",
  footerStyle: "rule",
};
const inputClassName =
  "mt-1 w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700 outline-none transition focus:border-teal-500 focus:ring-2 focus:ring-teal-100";
const stepButton = "rounded-lg p-2 text-slate-600 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500";

// The month before or after "YYYY-MM".
const shiftMonth = (value, by) => {
  const [year, month] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 + by, 1)).toISOString().slice(0, 7);
};

const blobToBase64 = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

function Payslip() {
  const [period, setPeriod] = useState(() => userToday().slice(0, 7));
  const [employees, setEmployees] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [searchTerm, setSearchTerm] = useSessionState("payroll.search", "");
  const [departmentFilter, setDepartmentFilter] = useSessionState("payroll.department", "All departments");
  const [countryFilter, setCountryFilter] = useSessionState("payroll.country", "All countries");
  const [paymentFilter, setPaymentFilter] = useSessionState("payroll.payment", "All payment statuses");
  const [editing, setEditing] = useState(null);
  const [calculating, setCalculating] = useState(null);
  const [detailing, setDetailing] = useState(null);
  // From January 2027 the server calculates; the same cut-over it enforces.
  const systemMonth = period >= SYSTEM_PAYROLL_FROM;
  const [selectedPayslip, setSelectedPayslip] = useState(null);
  const [sendingId, setSendingId] = useState(null);
  const [paymentTarget, setPaymentTarget] = useState(null);
  const [paymentReference, setPaymentReference] = useState("");
  const [actualPaymentConfirmed, setActualPaymentConfirmed] = useState(false);
  const [exportCountry, setExportCountry] = useState("");
  const [showExportReauth, setShowExportReauth] = useState(false);
  const [isPreparingExport, setIsPreparingExport] = useState(false);
  const [isConfirmingPayment, setIsConfirmingPayment] = useState(false);
  // Same logo and company details as the letters; defaults are used until they load.
  const [letterhead, setLetterhead] = useState({
    logo: null,
    company: DEFAULT_COMPANY,
    appearance: DEFAULT_APPEARANCE,
  });

  useEffect(() => {
    let active = true;
    getLetterhead()
      .then((response) => {
        if (!active) return;
        const { logo, company, appearance } = response.data.data;
        setLetterhead({
          logo,
          company: { ...DEFAULT_COMPANY, ...company },
          appearance: { ...DEFAULT_APPEARANCE, ...appearance },
        });
      })
      .catch(() => {
        // Keep the default company details; the payslip still works without a logo.
      });
    return () => {
      active = false;
    };
  }, []);

  // Only the newest read is applied: a slower, older answer never replaces it.
  const latestRead = useRef(0);
  // Reads the month again and returns its employees, or null when a newer read overtook this one.
  const readMonth = useCallback(async () => {
    const read = ++latestRead.current;
    const response = await getPayroll(period);
    if (read !== latestRead.current) return null;
    const list = Array.isArray(response.data?.data?.employees) ? response.data.data.employees : [];
    setEmployees(list);
    setError("");
    return list;
  }, [period]);

  useEffect(() => {
    let active = true;
    const latest = latestRead;
    readMonth()
      .catch((requestError) => {
        if (!active) return;
        // Another month's figures must never stay on screen under this month.
        setEmployees([]);
        setError(requestError.response?.data?.message || "Unable to load payroll.");
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
      latest.current += 1;
    };
  }, [readMonth, reload]);

  // Attendance may have been corrected in another tab or by a colleague: coming back reads it again.
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") readMonth().catch(() => {}); };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [readMonth]);

  // Anything opened from a row starts from what is saved now, not from what the list showed earlier.
  const openFresh = async (employee, open) => {
    let list;
    try {
      list = await readMonth();
    } catch (requestError) {
      toast.error(requestError.response?.data?.message || "Unable to load the latest payroll figures.", { theme: "dark" });
      return;
    }
    open(list?.find((item) => item.id === employee.id) || employee);
  };

  const changePeriod = (value) => {
    if (!value) return;
    setIsLoading(true);
    setPeriod(value);
  };

  // A saved calculation changes what may be paid, so the month is read again.
  const calculationSaved = async () => {
    toast.success(`Payroll saved for ${calculating.name}.`, { theme: "dark" });
    setCalculating(null);
    await readMonth();
  };

  // Editing figures starts with the password; the server refuses a save without a recent check.
  const [unlocking, setUnlocking] = useState(null);
  const [confirming, setConfirming] = useState(null);

  const saveEntry = async (entry) => {
    let response;
    try {
      response = await savePayrollRecord(editing.id, period, entry);
    } catch (saveError) {
      // Attendance or the saved record changed under the editor: reopen it on the latest figures.
      if (saveError.response?.status === 409) {
        const fresh = (await readMonth().catch(() => null))?.find((item) => item.id === editing.id);
        if (fresh && fresh.record?.paymentStatus !== "Paid") {
          setEditing(fresh);
          toast.error(`${saveError.response.data?.message || "The figures changed."} The latest figures are shown now.`, { theme: "dark" });
          return;
        }
      }
      throw saveError;
    }
    const record = response.data.data;
    setEmployees((current) =>
      current.map((employee) =>
        employee.id === editing.id ? { ...employee, record, payslipNumber: record.payslipNumber, attendanceChanged: false, paymentHold: "", review: null } : employee,
      ),
    );
    setEditing(null);
    toast.success(`Payroll saved for ${editing.name}.`, { theme: "dark" });
    // What holds a payment is decided by the server, so the month is read again.
    readMonth().catch(() => {});
  };

  const confirmPayment = async () => {
    if (!paymentTarget || !actualPaymentConfirmed || isConfirmingPayment) return;
    setIsConfirmingPayment(true);
    try {
      const response = await confirmPayrollPayment(paymentTarget.id, period, {
        confirmActualPayment: true,
        reference: paymentReference,
      });
      const record = response.data.data;
      setEmployees((current) =>
        current.map((employee) => employee.id === paymentTarget.id ? { ...employee, record } : employee),
      );
      setPaymentTarget(null);
      setPaymentReference("");
      setActualPaymentConfirmed(false);
      toast.success(`Payment marked Paid for ${paymentTarget.name}.`, { theme: "dark" });
    } catch (paymentError) {
      toast.error(paymentError.response?.data?.message || "Unable to confirm payment.", { theme: "dark" });
    } finally {
      setIsConfirmingPayment(false);
    }
  };

  const downloadInternalExport = async () => {
    if (!exportCountry || isPreparingExport) return;
    setIsPreparingExport(true);
    try {
      const response = await getInternalBankExport(period, exportCountry);
      const { rows, label, workflow, excluded = [] } = response.data.data;
      const headers = [
        "Export Classification", "Workflow",
        "Employee ID", "Employee", "Employment Country", "Period", "Currency", "Amount",
        "Payment Status", "Bank", "Branch", "Bank Code", "Branch Code", "IFSC",
        "Account Holder", "Account Number", "Validation Status", "Validation Errors", "Payment Reference",
      ];
      const protectText = (value) => {
        const text = String(value ?? "");
        return /^\s*[=+\-@]/.test(text) ? `'${text}` : text;
      };
      const csvRows = rows.map((row) => [
        label, workflow,
        protectText(row.employeeId), protectText(row.employeeName), protectText(row.employmentCountry),
        row.period, row.currency, row.amount, row.paymentStatus, protectText(row.bankName),
        protectText(row.bankBranch), protectText(row.bankCode), protectText(row.branchCode),
        protectText(row.ifscCode), protectText(row.accountHolderName), row.accountNumber,
        row.validationStatus, protectText(row.validationErrors.join(" ")), row.paymentReference,
      ]);
      const blob = new Blob([serializeCsv(headers, csvRows)], {
        type: "text/csv;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `INTERNAL-DRAFT-NOT-BANK-READY-${exportCountry}-${period}.csv`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      const needsReview = rows.filter((row) => row.validationErrors.length).length;
      toast.info(`${rows.length} unpaid rows exported; ${needsReview} need review. Internal draft only.`, { theme: "dark" });
      if (excluded.length) {
        toast.error(`Not in either export, because no Sri Lanka or India employment country is set: ${excluded.map((item) => item.employeeName || item.employeeId).join(", ")}.`, { theme: "dark" });
      }
      setShowExportReauth(false);
      setExportCountry("");
    } catch (exportError) {
      toast.error(exportError.response?.data?.message || "Unable to prepare internal payroll export.", { theme: "dark" });
    } finally {
      setIsPreparingExport(false);
    }
  };

  // WhatsApp Web links can't carry files, so the PDF is uploaded behind a private link and the
  // link goes in the message: one press of Send delivers both.
  const sendOnWhatsApp = async (employee) => {
    const chatWindow = window.open("", "_blank");
    if (!chatWindow) {
      toast.error("Allow pop-ups for this site to open WhatsApp Web.", { theme: "dark" });
      return;
    }
    setSendingId(employee.id);
    try {
      const payslip = buildPayslip(employee, employee.record);
      const { renderPayslipPdf } = await import("../payslips/renderPayslipPdf");
      const blob = await renderPayslipPdf(payslip, letterhead);
      const response = await sharePayslip(employee.id, period, await blobToBase64(blob));
      const link = sharedPayslipUrl(response.data.data.token);
      chatWindow.location.href = whatsappWebUrl(employee.phone, payslipMessage(payslip, letterhead.company.name, link, response.data.data.expiresAt));
    } catch (sendError) {
      chatWindow.close();
      toast.error(sendError.response?.data?.message || "Unable to prepare the payslip for WhatsApp.", { theme: "dark" });
    } finally {
      setSendingId(null);
    }
  };

  const inFilters = employees.filter((employee) => {
    const search = searchTerm.trim().toLowerCase();
    return (
      (!search ||
        employee.name.toLowerCase().includes(search) ||
        employee.email.toLowerCase().includes(search) ||
        employee.id.toLowerCase().includes(search) ||
        employee.payslipNumber.toLowerCase().includes(search)) &&
      (departmentFilter === "All departments" || employee.department === departmentFilter) &&
      (countryFilter === "All countries" || (employee.countryCode || employee.countryOfEmployment) === countryFilter)
    );
  });
  const statusFilter = PAYMENT_FILTERS.find((filter) => filter.id === paymentFilter) || PAYMENT_FILTERS[0];
  const filteredEmployees = inFilters.filter(statusFilter.matches);
  const pagination = usePagination(filteredEmployees, { resetKey: JSON.stringify([period, searchTerm, departmentFilter, countryFilter, paymentFilter]), storageKey: "payroll" });
  const visibleEmployees = pagination.pageItems;
  const departments = [...new Set(employees.map((employee) => employee.department))].sort();
  const countries = [...new Set(employees.map((employee) => employee.countryCode || employee.countryOfEmployment).filter(Boolean))].sort();
  const completed = employees.filter((employee) => employee.record).length;
  const states = employees.map(rowState);
  const paidCount = states.filter((state) => state.paid).length;
  const attentionCount = states.filter((state) => state.needsAttention).length;
  const reviewCount = employees.filter(reviewNeeded).length;
  const monthTotals = employees.reduce((totals, employee) => {
    if (!employee.record) return totals;
    const currency = employee.record.legacyCurrency || "LKR";
    totals[currency] = (totals[currency] || 0) + (employee.record.total || 0);
    return totals;
  }, {});
  const filtersActive = Boolean(searchTerm.trim()) || departmentFilter !== "All departments" || countryFilter !== "All countries" || paymentFilter !== "All payment statuses";
  const clearFilters = () => {
    setSearchTerm("");
    setDepartmentFilter("All departments");
    setCountryFilter("All countries");
    setPaymentFilter("All payment statuses");
  };
  const ready = !isLoading && !error;

  return (
    <UserLayout>
      <div className="space-y-6">
        <BackButton />
        <PageHeader title="Payroll & Payslips" description="Pay is for verified hours worked. Check each month's details, then print or send the payslip.">
          <div className="flex items-center gap-1 rounded-xl bg-white p-1 shadow-sm ring-1 ring-slate-200/70">
            <button type="button" className={stepButton} onClick={() => changePeriod(shiftMonth(period, -1))} aria-label="Previous month"><ChevronLeft size={18} aria-hidden="true" /></button>
            <input
              type="month"
              value={period}
              onChange={(event) => changePeriod(event.target.value)}
              className="w-44 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-teal-300"
              aria-label="Pay period"
            />
            <button type="button" className={stepButton} onClick={() => changePeriod(shiftMonth(period, 1))} aria-label="Next month"><ChevronRight size={18} aria-hidden="true" /></button>
          </div>
        </PageHeader>

        <StatGrid label={`Payroll summary for ${formatPeriod(period)}`}>
          <div className="col-span-2 sm:col-span-1 [&>div]:h-full"><StatCard label={`Total for ${formatPeriod(period)}`} value={(ready && Object.entries(monthTotals).map(([currency, total]) => formatMoney(total, currency)).join(" · ")) || "—"} hint="Saved payroll only" tone="teal" /></div>
          <StatCard label="Payslips ready" value={ready ? `${completed} / ${employees.length}` : "—"} hint="Payroll saved this month" />
          <StatCard label="Paid" value={ready ? `${paidCount} / ${employees.length}` : "—"} hint="Payment confirmed" tone="green" />
          <div className="col-span-2 sm:col-span-1 [&>div]:h-full"><StatCard label="Needs attention" value={ready ? attentionCount : "—"} hint="On hold or rate missing" tone={attentionCount ? "red" : "slate"} /></div>
        </StatGrid>

        {ready && reviewCount > 0 && (
          <div role="status" data-testid="review-banner" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900 ring-1 ring-amber-200">
            <span>{reviewCount === 1 ? "1 saved payroll requires review." : `${reviewCount} saved payrolls require review.`}</span>
            <button type="button" className="action-btn" onClick={() => setPaymentFilter(statusFilter.id === "Review required" ? "All payment statuses" : "Review required")}>
              {statusFilter.id === "Review required" ? "Show everyone" : "Show only these"}
            </button>
          </div>
        )}

        <section className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200/70" aria-label="Employee payroll">
          <div className="space-y-3 border-b border-slate-100 p-4 sm:p-5">
            <div className="flex flex-wrap items-center gap-2 sm:gap-3">
              <SearchBox value={searchTerm} onChange={setSearchTerm} placeholder="Search by name, email or ID..." />
              <div className="grid w-full grid-cols-2 gap-2 sm:contents [&_select]:w-full">
              <SelectBox label={<span className="sr-only">Filter by department</span>} value={departmentFilter} onChange={setDepartmentFilter}>
                <option>All departments</option>
                {departments.map((department) => <option key={department}>{department}</option>)}
              </SelectBox>
              <SelectBox label={<span className="sr-only">Filter by employment country</span>} value={countryFilter} onChange={setCountryFilter}>
                <option>All countries</option>
                {countries.map((country) => <option key={country} value={country}>{country}</option>)}
              </SelectBox>
              </div>
              {filtersActive && <button type="button" onClick={clearFilters} className="action-btn">Clear filters</button>}
            </div>
            <FilterChips
              label="Filter by payment status"
              value={statusFilter.id}
              onChange={setPaymentFilter}
              options={PAYMENT_FILTERS.filter((filter) => !filter.onlyWhenPresent || reviewCount > 0 || statusFilter.id === filter.id).map(({ id, label, matches }) => ({ id, label, count: ready ? inFilters.filter(matches).length : undefined }))}
            />
          </div>

          {isLoading ? (
            <Loading variant="centre" label="Loading payroll..." />
          ) : error ? (
            <div role="alert" className="flex flex-col items-center gap-3 px-6 py-12 text-center">
              <p className="text-sm font-semibold text-red-700">{error}</p>
              <button type="button" onClick={() => { setIsLoading(true); setError(""); setReload((value) => value + 1); }} className="action-btn">Try again</button>
            </div>
          ) : visibleEmployees.length === 0 ? (
            <EmptyState icon={Users} title="No employees found." onClear={filtersActive ? clearFilters : undefined}>
              {filtersActive ? "No employee matches these filters." : `There are no employees to pay for ${formatPeriod(period)}.`}
            </EmptyState>
          ) : (
            <>
              <div aria-hidden="true" className={`hidden border-b border-slate-100 bg-slate-50 px-5 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500 ${ROW_GRID} border-l-4 border-l-transparent`}>
                <span>Employee</span><span>Payable hours</span><span>Amount</span><span>Status</span>
              </div>
              <ul className="divide-y divide-slate-100">
                {visibleEmployees.map((employee) => (
                  <PayrollRow
                    key={employee.id}
                    employee={employee}
                    systemMonth={systemMonth}
                    isHr={getRole() === "HR"}
                    sending={sendingId === employee.id}
                    onDetails={() => openFresh(employee, setDetailing)}
                    onEdit={() => (systemMonth ? openFresh(employee, setCalculating) : setUnlocking(employee))}
                    // A review opens on the comparison; the password is asked when it is saved.
                    onReview={() => openFresh(employee, setEditing)}
                    onConfirm={() => {
                      setPaymentTarget(employee);
                      setPaymentReference("");
                      setActualPaymentConfirmed(false);
                    }}
                    onPayslip={() => openFresh(employee, (fresh) => {
                      if (fresh.attendanceChanged) toast.error(`${reviewNeeded(fresh)?.reason || "Attendance changed"} after this payroll was saved. Review and save it before viewing the payslip.`, { theme: "dark" });
                      else if (fresh.record) setSelectedPayslip(buildPayslip(fresh, fresh.record));
                    })}
                    onWhatsApp={() => sendOnWhatsApp(employee)}
                    onConfirmation={() => setConfirming(employee)}
                  />
                ))}
              </ul>
            </>
          )}
          <Pagination pagination={pagination} noun="employees" always className="border-t border-slate-100 !px-5" />
        </section>

        {/* Salaries are shown, so the check is offered to HR only; the server enforces it. */}
        {getRole() === "HR" && <ReadinessPanel period={period} />}

        <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/70">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-lg font-semibold text-slate-900"><Download size={18} aria-hidden="true" />Internal unpaid export</h2>
              <p className="text-xs font-semibold text-red-700">INTERNAL DRAFT — NOT BANK-READY</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {[["LK", "Sri Lanka · BOC C Flex"], ["IN", "India · Wise"]].map(([country, label]) => (
                <button key={country} type="button" onClick={() => { setExportCountry(country); setShowExportReauth(true); }} className="action-btn">{label}</button>
              ))}
            </div>
          </div>
          <p className="mt-2 text-xs text-slate-500">Export includes full bank account numbers and requires password reauthentication. It does not initiate transfers, convert currency, or mark payroll Paid.</p>
        </section>
      </div>

      {unlocking && (
        <PasswordConfirmDialog
          description={`Enter your password to edit ${unlocking.name}'s payroll for ${formatPeriod(period)}.`}
          onConfirmed={() => { const chosen = unlocking; setUnlocking(null); openFresh(chosen, setEditing); }}
          onClose={() => setUnlocking(null)}
        />
      )}

      {editing && (
        <PayrollEntryDialog key={`${editing.id}|${editing.attendanceSheet?.fingerprint}|${editing.record?.updatedAt}`} employee={editing} period={period} onSave={saveEntry} onClose={() => setEditing(null)} />
      )}

      {detailing && (
        <PayrollDetails employee={detailing} period={period} systemMonth={systemMonth} onClose={() => setDetailing(null)} />
      )}

      {calculating && (
        <CalculationDialog employee={calculating} period={period} onSaved={calculationSaved} onClose={() => setCalculating(null)} />
      )}

      {confirming && (
        <SalaryConfirmationDialog employee={confirming} period={period} onChanged={readMonth} onClose={() => setConfirming(null)} />
      )}

      {selectedPayslip && (
        <PayslipPreview payslip={selectedPayslip} letterhead={letterhead} period={period} onClose={() => setSelectedPayslip(null)} />
      )}
      {paymentTarget && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 p-4">
          <form
            onSubmit={(event) => { event.preventDefault(); confirmPayment(); }}
            className="max-h-[94dvh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl"
            role="dialog"
            aria-modal="true"
            aria-labelledby="payment-confirm-title"
          >
            <h2 id="payment-confirm-title" className="text-lg font-bold text-slate-800">Confirm external payroll payment</h2>
            <p className="mt-2 text-sm text-slate-600">
              {paymentTarget.name} · {formatPeriod(period)} · This only records payment after successful external settlement; it does not transfer money.
            </p>
            <p className="mt-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
              Double-check that payment actually succeeded. A Paid record is locked against editing and duplicate confirmation.
            </p>
            <label className="mt-4 block text-sm font-semibold text-slate-700">
              Payment reference (optional)
              <input
                value={paymentReference}
                onChange={(event) => setPaymentReference(event.target.value)}
                maxLength={120}
                className={inputClassName}
              />
            </label>
            <label className="mt-4 flex items-start gap-3 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={actualPaymentConfirmed}
                onChange={(event) => setActualPaymentConfirmed(event.target.checked)}
                className="mt-1 h-4 w-4 accent-emerald-700"
              />
              I confirm the external payment has actually succeeded.
            </label>
            {paymentTarget.record?.paymentHistory?.length > 0 && (
              <div className="mt-4 max-h-36 overflow-auto rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
                <p className="mb-2 font-semibold">Payment audit history</p>
                {paymentTarget.record.paymentHistory.map((event, index) => (
                  <p key={`${event.confirmedAt}-${index}`} className="mb-1">
                    {event.status} · {event.confirmedAt} · {event.confirmedBy}
                    {event.reference ? ` · Ref: ${event.reference}` : ""}
                  </p>
                ))}
              </div>
            )}
            <div className="mt-6 flex justify-end gap-2">
              <button type="button" onClick={() => setPaymentTarget(null)} disabled={isConfirmingPayment} className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100">Cancel</button>
              <button type="submit" disabled={!actualPaymentConfirmed || isConfirmingPayment} className="rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">
                {isConfirmingPayment ? "Saving…" : "Mark Paid"}
              </button>
            </div>
          </form>
        </div>
      )}
      {showExportReauth && exportCountry && (
        <PasswordConfirmDialog
          title="Reauthenticate for bank account export"
          description="Full bank account numbers will be placed in a local CSV download. This is an internal reconciliation draft only, not a bank-ready file."
          onConfirmed={downloadInternalExport}
          onClose={() => {
            setShowExportReauth(false);
            setExportCountry("");
          }}
        />
      )}
    </UserLayout>
  );
}

export default Payslip;
