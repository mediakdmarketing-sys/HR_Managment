// The two Attendance imports. Both use HR's nine columns; the Daily sheet also has Employee ID in
// front, because one sheet covers several employees. Each has its own template and example rows.
import { serializeCsv } from "./csvImport.js";
import { EXAMPLE_EMPLOYEE_ID, EXAMPLE_ROWS, HR_COLUMNS, REQUIRED_COLUMNS } from "./hrDailyAttendance.js";

const KEYS = ["date", "day", "clockIn", "clockOut", "status", "leave", "hours", "break", "productivity"];
const MAY_BE_BLANK = ["clockIn", "clockOut"];

const hrColumns = HR_COLUMNS.map((header, index) => {
  const key = KEYS[index];
  if (!REQUIRED_COLUMNS.includes(header)) return { key, header };
  return MAY_BE_BLANK.includes(key) ? { key, header, requiredNote: "Column required; may be blank" } : { key, header, required: true };
});
const hrRows = EXAMPLE_ROWS.map((values) => Object.fromEntries(KEYS.map((key, index) => [key, values[index]])));

export const ATTENDANCE_IMPORT_FORMATS = {
  daily: {
    id: "daily",
    title: "Import the day's attendance sheet",
    templateName: "daily-attendance-template.csv",
    templateLabel: "Download Daily Attendance Template",
    columns: [{ key: "employeeId", header: "Employee ID", requiredNote: "Employee ID or Email is required" }, ...hrColumns],
    requiredHeaderGroups: [],
    sampleRows: hrRows.map((row) => ({ employeeId: EXAMPLE_EMPLOYEE_ID, ...row })),
  },
  monthly: {
    id: "monthly",
    title: "Import this employee's attendance sheet",
    templateName: "monthly-attendance-template.csv",
    templateLabel: "Download Monthly Attendance Template",
    columns: hrColumns,
    requiredHeaderGroups: [],
    sampleRows: hrRows,
  },
};

// The text of one template: its header row plus the fictitious example rows.
export const buildAttendanceTemplateCsv = (format) =>
  serializeCsv(
    format.columns.map((column) => column.header),
    format.sampleRows.map((row) => format.columns.map((column) => row[column.key] ?? "")),
  );
