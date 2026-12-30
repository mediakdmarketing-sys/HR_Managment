// The confirmed salary of Salary Terms that applies to the month, as the server read it. Only HR receives it.
import { Link } from "react-router-dom";
import { formatMoney, formatPeriod } from "../../payslips/payslipData";
import { salaryTermsPath } from "../../utils/attendanceReview";

export default function ConfirmedSalary({ salary, employeeId, compact = false }) {
  if (!salary) return null;
  if (!salary.confirmed) {
    return (
      <div data-testid="confirmed-salary" className="text-xs">
        <span className="font-semibold text-amber-700">Salary Not Confirmed</span>
        {!compact && <span className="block text-slate-500">{salary.note} <Link to={salaryTermsPath(employeeId)} className="font-semibold text-teal-700 underline">Open Salary Terms</Link></span>}
      </div>
    );
  }
  return (
    <div data-testid="confirmed-salary" className="text-xs text-slate-500">
      Confirmed salary <strong className="text-slate-800">{formatMoney(Number(salary.amount), salary.currency)}</strong> a month, from {formatPeriod(salary.effectiveFromMonth)}
      {!compact && salary.note && <span className="block text-amber-700">{salary.note} <Link to={salaryTermsPath(employeeId)} className="font-semibold text-teal-700 underline">Open Salary Terms</Link></span>}
    </div>
  );
}
