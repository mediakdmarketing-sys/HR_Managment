// Column definitions for the exported reports. No bank, ID document or salary fields.

const EMPLOYEE_COLUMNS = [
  ["Employee ID", "id"], ["Name", "name"], ["Email", "email"], ["Phone", "phone"], ["Role", "role"],
  ["Designation", "designation"], ["Department", "department"], ["Status", "status"],
  ["Joining Date", "joiningDate"], ["Country of Employment", "countryOfEmployment"],
];

// Monthly attendance report: imported source figures only, with no Status column.
const ATTENDANCE_COLUMNS = [
  ["Employee ID", "employeeId"], ["Employee", "employeeName"], ["Email", "employeeEmail"], ["Department", "department"],
  ["Month", "month"], ["Days Present", "daysPresent"], ["Total Hours (source)", "totalHoursSource"], ["Worked", "worked"],
  ["Break", "breakSource"], ["Idle", "idle"], ["Flagged Days", "flaggedDays"], ["Full Days", "fullDays"],
  ["Half Days", "halfDays"], ["Other Days", "otherDays"], ["Other Hours (source)", "otherHoursSource"],
  ["Base Pay (USD)", "basePayUsd"], ["Bonus (USD)", "bonusUsd"], ["Net Pay (USD)", "netPayUsd"], ["Days Without Rate", "daysWithoutRate"],
];

const table = (columns, records) => ({
  headers: columns.map(([label]) => label),
  rows: records.map((record) => columns.map(([, key]) => record[key] ?? "")),
});

export const employeeReport = (employees) => table(EMPLOYEE_COLUMNS, employees);

export const attendanceMonths = (summaries) =>
  [...new Set((summaries || []).map((record) => record.month).filter(Boolean))].sort().reverse();

export const monthlyAttendanceReport = (summaries, month) =>
  table(
    ATTENDANCE_COLUMNS,
    (summaries || [])
      .filter((record) => record.month === month)
      .sort((a, b) => String(a.employeeName || "").localeCompare(String(b.employeeName || ""))),
  );
