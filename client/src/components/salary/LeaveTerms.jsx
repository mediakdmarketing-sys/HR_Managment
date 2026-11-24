import { useEffect, useState } from "react";
import { getLeaveTerms, withdrawLeaveTerms } from "../../api/salaryApi";
import { documentTypeLabel } from "../../utils/salaryDocuments";
import { cardClassName, fieldClassName } from "../attendance/shared";
import { Loading } from "../ui/Loader";

// Individual paid-leave records made before the company leave policy applied to everyone. They are kept as
// history: none can be added, and pay does not use them. A wrong record can still be withdrawn.
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const holidayLabel = (monthDay) => `${Number(monthDay.slice(3))} ${MONTHS[Number(monthDay.slice(0, 2)) - 1]}`;
const failureText = (error, fallback) => error.response?.data?.message || error.message || fallback;

function TermRow({ term, onWithdraw }) {
  const [reason, setReason] = useState(null);
  return (
    <li className="space-y-1 py-3 text-sm" data-testid="leave-term">
      <p className="font-semibold text-slate-800">
        From {term.effectiveFrom} · {documentTypeLabel(term.document.type)} {term.document.reference}
        {term.status === "withdrawn" && <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-500">Withdrawn</span>}
      </p>
      <p className="text-slate-600">Paid holidays: {term.fixedHolidays.map((item) => `${item.name} (${holidayLabel(item.monthDay)})`).join(", ") || "none"}</p>
      <p className="text-slate-600">Paid leave: {term.paidLeave.map((item) => `${item.leaveType}, ${item.daysPerYear} day(s) a year`).join("; ") || "none"}</p>
      <p className="text-xs text-slate-500">
        {term.eligibleAfterMonths ? `After ${term.eligibleAfterMonths} completed months from joining.` : "From the start date."} Recorded by {term.createdBy}.
        {term.status === "withdrawn" && ` Withdrawn by ${term.withdrawnBy}: ${term.withdrawalReason}`}
      </p>
      {term.status === "active" && (reason === null ? (
        <button type="button" className="action-btn" onClick={() => setReason("")}>Withdraw</button>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs font-semibold text-slate-600">
            Reason (at least 10 characters)
            <input className={fieldClassName} value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} />
          </label>
          <button type="button" className="action-btn" disabled={reason.trim().length < 10} onClick={() => onWithdraw(term, reason)}>Confirm withdraw</button>
          <button type="button" className="action-btn" onClick={() => setReason(null)}>Cancel</button>
        </div>
      ))}
    </li>
  );
}

export default function LeaveTerms({ employeeId }) {
  const [terms, setTerms] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let active = true;
    getLeaveTerms(employeeId)
      .then((response) => { if (active) setTerms(response.data.data); })
      .catch((failure) => { if (active) setError(failureText(failure, "Leave terms could not be loaded.")); })
      .finally(() => { if (active) setLoaded(true); });
    return () => { active = false; };
  }, [employeeId, version]);

  const withdraw = async (term, reason) => {
    setError("");
    try {
      await withdrawLeaveTerms(term.id, term.version, reason);
      setVersion((current) => current + 1);
    } catch (failure) {
      setError(failureText(failure, "The terms could not be withdrawn."));
    }
  };

  return (
    <section className={`${cardClassName} space-y-3 p-5`} aria-label="Leave terms">
      <div>
        <h2 className="text-lg font-bold text-slate-800">Leave policy</h2>
        <p className="text-sm text-slate-500">The same for everyone: after 3 completed months, 1 January, 4 July, 25 December and two cultural holidays approved beforehand are paid. All other leave is unpaid.</p>
      </div>
      {error && <p role="alert" className="alert alert-error">{error}</p>}
      {!loaded && <Loading label="Loading leave terms…" />}
      {terms.length > 0 && (
        <>
          <p className="text-sm font-semibold text-slate-700">Earlier individual records (kept for history, not used by payroll)</p>
          <ul className="divide-y divide-slate-100">
            {terms.map((term) => <TermRow key={term.id} term={term} onWithdraw={withdraw} />)}
          </ul>
        </>
      )}
    </section>
  );
}
