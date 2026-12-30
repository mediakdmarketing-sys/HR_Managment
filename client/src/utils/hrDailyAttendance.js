// HR's attendance sheet: nine columns, in this order. Date, Day, Clock In, Clock Out and Status
// must be present; Leave, Hours, Break and Productivity may be left out entirely. "Productive",
// the heading in HR's earlier sample, is read as Productivity. A Daily sheet covers several
// employees, so it also names each one by Employee ID or Email. Values are sent as written;
// working hours and lagging are calculated by the server.
import { normalizeCsvHeader, parseDelimitedText } from "./csvImport.js";

export const HR_COLUMNS = ["Date", "Day", "Clock In", "Clock Out", "Status", "Leave", "Hours", "Break", "Productivity"];
export const REQUIRED_COLUMNS = HR_COLUMNS.slice(0, 5);
// Headings that mean the same column. Nothing else is renamed.
const ALIASES = { productive: "productivity" };
export const IDENTIFIER_COLUMNS = ["Employee ID", "Email"];
export const ATTENDANCE_STATUSES = ["Present", "Half day", "Absent", "Leave", "No clock out"];

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const CLOCK = /^(?:(?:[01]?\d|2[0-3]):[0-5]\d|(?:0?[1-9]|1[0-2]):[0-5]\d\s?(?:AM|PM)|(?:0?[1-9]|1[0-2])\.[0-5]\d\s?(?:AM|PM))$/i;
const DURATION = /^(?:\d+(?:\.\d+)?|\d{1,3}:[0-5]\d|\d+\s*h(?:\s*\d+\s*m)?|\d+\s*m|\d+\s*s)$/i;
const key = (header) => {
  const plain = normalizeCsvHeader(header);
  return ALIASES[plain] || plain;
};
const squash = (value) => String(value ?? "").toLowerCase().replace(/\s+/g, "");

export const canonicalStatus = (value) => ATTENDANCE_STATUSES.find((status) => squash(status) === squash(value)) || null;

// Fictitious template rows, dated in 2000 so they cannot be mistaken for real days.
export const EXAMPLE_ROWS = [
  ["03-01-00", "Mon", "8:00 AM", "6:00 PM", "Present", "", "9.00", "1.00", "9.00"],
  ["04-01-00", "Tue", "", "", "Leave", "Personal Leave", "", "", ""],
];
export const EXAMPLE_EMPLOYEE_ID = "EXAMPLE-REMOVE";

/** "01-12-26" (day-month-year, as HR writes it) or "2026-12-01" -> "2026-12-01"; otherwise null. */
export const parseHrDate = (value) => {
  const text = String(value || "").trim();
  const short = /^(\d{2})-(\d{2})-(\d{2})$/.exec(text);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!short && !iso) return null;
  const [year, month, day] = short ? [`20${short[3]}`, short[2], short[1]] : [iso[1], iso[2], iso[3]];
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  const real = date.getUTCFullYear() === Number(year) && date.getUTCMonth() === Number(month) - 1 && date.getUTCDate() === Number(day);
  return real ? `${year}-${month}-${day}` : null;
};

export const weekdayName = (isoDate) => WEEKDAYS[new Date(`${isoDate}T00:00:00Z`).getUTCDay()];

/**
 * Why a file's columns cannot be imported, or "". `requireIdentifier`: the Daily sheet.
 * Columns are never renamed, reordered or dropped to make a file fit.
 */
export const attendanceHeaderProblem = (headers, { requireIdentifier = false } = {}) => {
  const found = headers.map((header) => String(header).trim()).filter(Boolean);
  const keys = found.map(key);
  if (keys.includes(key("Days Present")) || keys.includes(key("workingHours"))) {
    return `This is a monthly totals file, which Attendance does not import. Use the columns: ${HR_COLUMNS.join(", ")}.`;
  }
  const repeated = found.filter((header, index) => keys.indexOf(keys[index]) !== index);
  if (repeated.length) return `More than one column means the same thing: ${repeated.join(", ")}. Keep only one.`;
  const known = [...IDENTIFIER_COLUMNS, ...HR_COLUMNS].map(key);
  const unexpected = found.filter((header) => !known.includes(key(header)));
  if (unexpected.length) return `Unexpected column(s): ${unexpected.join(", ")}. The approved columns are: ${HR_COLUMNS.join(", ")}.`;
  const missing = REQUIRED_COLUMNS.filter((header) => !keys.includes(key(header)));
  if (missing.length) return `Missing required column(s): ${missing.join(", ")}.`;
  const order = keys.filter((item) => !IDENTIFIER_COLUMNS.map(key).includes(item));
  const approved = HR_COLUMNS.map(key).filter((item) => order.includes(item));
  if (order.join() !== approved.join()) return `The columns are in the wrong order. Use this order: ${HR_COLUMNS.join(", ")}.`;
  if (requireIdentifier && !IDENTIFIER_COLUMNS.some((header) => keys.includes(key(header)))) {
    return "This sheet has no Employee ID or Email column, so its rows cannot be matched to employees. Add one, or import one employee's sheet under Monthly Attendance.";
  }
  return "";
};

/** What was read differently from the official template, so nothing is mapped silently. */
export const attendanceHeaderNotes = (headers) => {
  const plain = headers.map(normalizeCsvHeader);
  if (!plain.includes("date")) return [];
  return [
    ...(plain.includes("productive") ? ['The "Productive" column is read as Productivity.'] : []),
    ...(plain.includes("leave") ? [] : ["There is no Leave column, so Leave is left blank."]),
  ];
};

/** The weekday ("Tue") of an ISO or day-month-year date, or "". */
export const shortDay = (date) => {
  const iso = parseHrDate(date);
  return iso ? weekdayName(iso).slice(0, 3) : "";
};

// Pickers: a time as its three parts. A partly chosen time stays visibly incomplete ("7:-- --"),
// so it is reported on its row and never saved as something HR did not choose.
export const splitClock = (value) => {
  const text = String(value || "").trim();
  const match = /^(\d{1,2}|--)[:.](\d{2}|--)(?:\s?(AM|PM|--))?$/i.exec(text);
  if (!match) return { hour: "", minute: "", period: "" };
  const [, rawHour, rawMinute, rawPeriod] = match;
  const minute = rawMinute === "--" ? "" : rawMinute;
  if (rawPeriod) return { hour: rawHour === "--" ? "" : String(Number(rawHour)), minute, period: rawPeriod === "--" ? "" : rawPeriod.toUpperCase() };
  const hour = Number(rawHour);
  return { hour: String(hour % 12 || 12), minute, period: hour < 12 ? "AM" : "PM" };
};

export const joinClock = ({ hour, minute, period }) => (!hour && !minute && !period ? "" : `${hour || "--"}:${minute || "--"} ${period || "--"}`);

/**
 * Problems in one row; `row` is keyed by normalised header. `date` (Daily) or `month` (Monthly)
 * is what HR selected, and `employee` is the person a Monthly sheet is for.
 */
export const validateAttendanceRow = (row, { requireIdentifier = false, requireClocks = false, date: selectedDate, month, employee } = {}) => {
  const cells = Object.fromEntries(Object.entries(row).map(([header, cell]) => [key(header), cell]));
  const value = (header) => String(cells[key(header)] ?? "").trim();
  const exampleDate = EXAMPLE_ROWS.some((example) => example[0] === value("Date") && example[4] === value("Status") && example[2] === value("Clock In"));
  if (value("Employee ID") === EXAMPLE_EMPLOYEE_ID || exampleDate) {
    return ["This is the template's example row. Delete it or replace it with the real values."];
  }
  const errors = [];
  const id = value("Employee ID");
  const email = value("Email").toLowerCase();
  if (requireIdentifier && !id && !email) errors.push("Employee ID or Email is required.");
  if (employee && ((id && id !== employee.id) || (email && email !== String(employee.email || "").toLowerCase()))) {
    errors.push(`This row names another employee. The selected employee is ${employee.name} (${employee.id}).`);
  }
  const date = parseHrDate(value("Date"));
  if (!date) errors.push("Date must be a real date written DD-MM-YY (for example 01-12-26) or YYYY-MM-DD.");
  else if (selectedDate && date !== selectedDate) errors.push(`The date ${date} is not the selected date ${selectedDate}.`);
  else if (month && !date.startsWith(month)) errors.push(`The date ${date} is not in the selected month ${month}.`);
  const day = value("Day").toLowerCase();
  const weekday = date ? weekdayName(date) : "";
  if (!day) errors.push("Day is required.");
  else if (date && ![weekday.toLowerCase(), weekday.slice(0, 3).toLowerCase()].includes(day)) {
    errors.push(`Day "${value("Day")}" does not match the date ${date}, which is a ${weekday}. The date is read as day-month-year.`);
  }
  const status = canonicalStatus(value("Status"));
  if (!status) errors.push(`Status must be one of: ${ATTENDANCE_STATUSES.join(", ")}.`);
  if (requireClocks && ["Present", "Half day"].includes(status) && !(value("Clock In") && value("Clock Out"))) {
    errors.push(`Clock In and Clock Out are required for ${status}. If the person did not clock out, set Status to No clock out.`);
  }
  for (const header of ["Clock In", "Clock Out"]) {
    if (value(header) && !CLOCK.test(value(header))) errors.push(`${header} must be a time such as 7:08 AM or 13:21.`);
  }
  for (const header of ["Hours", "Break", "Productivity"]) {
    if (value(header) && !DURATION.test(value(header))) errors.push(`${header} must be a number such as 5.58 (or H:MM).`);
  }
  return errors;
};

/** The sheet's text -> records for the import endpoint. Missing optional values stay empty. */
export const parseHrAttendance = (content, { employeeId } = {}) => {
  const [header, ...rows] = parseDelimitedText(content).records;
  const index = new Map(header.cells.map((cell, position) => [key(cell), position]));
  return rows.map(({ cells, line }) => {
    const value = (name) => String(cells[index.get(key(name))] ?? "").trim();
    // A short date is kept as written too, so the server can say if it could be read two ways.
    const written = value("Date");
    return {
      recordType: "dailyDetailed",
      rowNumber: line,
      ...(/^\d{2}-\d{2}-\d{2}$/.test(written) ? { dateSource: written } : {}),
      employeeId: employeeId || value("Employee ID"),
      email: employeeId ? "" : value("Email"),
      name: "",
      department: "",
      date: parseHrDate(value("Date")) || value("Date"),
      day: value("Day"),
      clockIn: value("Clock In"),
      clockOut: value("Clock Out"),
      attendanceStatus: canonicalStatus(value("Status")) || value("Status"),
      leave: value("Leave"),
      hoursSource: value("Hours"),
      breakSource: value("Break"),
      productiveSource: value("Productivity"),
    };
  });
};
