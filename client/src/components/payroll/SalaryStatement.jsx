// One month's statement, as HR previews it and as the employee reads it.
import { formatMoney, formatPeriod } from "../../payslips/payslipData";

const Item = ({ label, value }) => (
  <div className="rounded-lg bg-slate-50 p-3">
    <dt className="text-xs text-slate-500">{label}</dt>
    <dd className="mt-0.5 break-words text-sm font-bold text-slate-800">{value === null || value === undefined || value === "" ? "—" : value}</dd>
  </div>
);
const Heading = ({ children }) => <h3 className="mb-2 text-sm font-bold uppercase tracking-wide text-slate-600">{children}</h3>;
const hours = (value) => (value === null || value === undefined ? "—" : `${value} h`);

export default function SalaryStatement({ statement }) {
  const { employee, attendance, salary, days, currency } = statement;
  const money = (value) => formatMoney(value, currency);
  const lines = (title, rows, total, testId) => (
    <div className="rounded-xl border border-slate-200 p-3" data-testid={testId}>
      <p className="text-sm font-bold text-slate-800">{title}</p>
      <ul className="mt-2 space-y-1 text-sm text-slate-700">
        {rows.length === 0 && <li className="text-slate-500">None</li>}
        {rows.map((row) => <li key={row.label} className="flex justify-between gap-3"><span>{row.label}</span><span className="tabular-nums">{money(row.amount)}</span></li>)}
      </ul>
      <p className="mt-2 flex justify-between gap-3 border-t border-slate-100 pt-2 text-sm font-bold text-slate-800"><span>Total</span><span className="tabular-nums">{money(total)}</span></p>
    </div>
  );
  return (
    <div className="space-y-5" data-testid="salary-statement">
      <section>
        <Heading>Employee</Heading>
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Item label="Name" value={employee.name} />
          <Item label="Employee ID" value={employee.id} />
          <Item label="Payroll month" value={formatPeriod(statement.period)} />
          <Item label="Designation" value={employee.designation} />
          <Item label="Department" value={employee.department} />
          <Item label="Employment country" value={employee.employmentCountry} />
        </dl>
      </section>
      <section>
        <Heading>Attendance summary</Heading>
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Item label="Scheduled working days" value={attendance.scheduledWorkingDays} />
          <Item label="Recorded days" value={attendance.recordedDays} />
          <Item label="Full working days" value={attendance.fullDays} />
          <Item label="Short days" value={attendance.shortDays} />
          <Item label="Half days (marked by HR)" value={attendance.halfDays} />
          <Item label="Absent days" value={attendance.absentDays} />
          <Item label="Paid leave and holidays" value={attendance.paidLeaveDays} />
          <Item label="Unpaid leave days" value={attendance.unpaidLeaveDays} />
          <Item label="Missing attendance days" value={attendance.missingDays} />
          <Item label="Productive hours" value={hours(attendance.productiveHours)} />
          <Item label="Break hours" value={hours(attendance.breakHours)} />
          <Item label="Shortfall hours" value={hours(attendance.shortfallHours)} />
          <Item label="Days needing HR review" value={attendance.daysNeedingReview} />
        </dl>
      </section>
      <section>
        <Heading>Salary calculation</Heading>
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Item label="Salary basis" value={salary.basis} />
          {salary.monthlySalary !== null && <Item label="Monthly salary" value={money(salary.monthlySalary)} />}
          {salary.fullDayRate !== null && <Item label="Full Day Rate" value={money(salary.fullDayRate)} />}
          <Item label="Hourly rate" value={money(salary.hourlyRate)} />
          <Item label="Full days worked" value={salary.fullDaysPaid} />
          <Item label="Payable hours" value={hours(salary.payableHours)} />
        </dl>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {lines("Earnings", salary.earnings, salary.totalEarnings, "statement-earnings")}
          {lines("Deductions", salary.deductions, salary.totalDeductions, "statement-deductions")}
        </div>
        <p className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-teal-50 px-4 py-3 font-bold text-teal-900" data-testid="statement-net">
          <span>Expected net salary</span><span className="text-lg tabular-nums">{money(salary.netPay)}</span>
        </p>
      </section>
      <section>
        <Heading>Day by day</Heading>
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500">
              <tr>{["Date", "Day", "Attendance", "Clock in", "Clock out", "Break", "Productive", "Notes"].map((label) => <th key={label} scope="col" className="whitespace-nowrap px-2 py-2 font-semibold">{label}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {days.length === 0 && <tr><td colSpan={8} className="px-2 py-4 text-center text-slate-500">No attendance is recorded for this month.</td></tr>}
              {days.map((day, index) => (
                <tr key={`${day.date}-${index}`}>
                  <th scope="row" className="whitespace-nowrap px-2 py-1.5 font-semibold">{day.date}</th>
                  <td className="px-2 py-1.5">{day.day}</td>
                  <td className="px-2 py-1.5">{day.result}</td>
                  <td className="whitespace-nowrap px-2 py-1.5">{day.clockIn || "—"}</td>
                  <td className="whitespace-nowrap px-2 py-1.5">{day.clockOut || "—"}</td>
                  <td className="px-2 py-1.5">{hours(day.breakHours)}</td>
                  <td className="px-2 py-1.5">{hours(day.productiveHours)}</td>
                  <td className="min-w-40 px-2 py-1.5 text-slate-500">{day.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
