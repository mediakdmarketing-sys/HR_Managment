// HR's nine-column sheet and the month view. All ids and names are made up.
import assert from "node:assert/strict";
import { test } from "node:test";
import { attendanceHeaderNotes, attendanceHeaderProblem, joinClock, parseHrAttendance, parseHrDate, shortDay, splitClock, validateAttendanceRow, weekdayName } from "../src/utils/hrDailyAttendance.js";
import { buildMonth, dayRanges, isSunday, leaveDayDates, monthDates, summariseDays } from "../src/utils/attendanceMonth.js";
import { excelNumberText, excelTimeToClock } from "../src/utils/xlsxRead.js";
import { validateAttendanceRecord } from "../../server/utils/attendanceValidation.js";
import { calculateAttendance } from "../../server/utils/attendanceCalculation.js";
import { normalizeCsvHeader } from "../src/utils/csvImport.js";

const NINE = "Date,Day,Clock In,Clock Out,Status,Leave,Hours,Break,Productivity";
const parse = (rows, header = NINE, options = { employeeId: "EX-1" }) => parseHrAttendance([header, ...rows].join("\r\n"), options);
const rowOf = (values, header = NINE) => Object.fromEntries(header.split(",").map((name, index) => [normalizeCsvHeader(name), values.split(",")[index] ?? ""]));

test("all nine columns: values are kept as written and accepted by the server", () => {
  const [record] = parse(["01-12-26,Tue,7:08 AM,1:21 PM,half  DAY,,6.22,0.63,5.58"]);
  assert.deepEqual(
    [record.date, record.clockIn, record.clockOut, record.attendanceStatus, record.hoursSource, record.breakSource, record.productiveSource],
    ["2026-12-01", "7:08 AM", "1:21 PM", "Half day", "6.22", "0.63", "5.58"],
  );
  const { value, error } = validateAttendanceRecord(record);
  assert.equal(error, undefined);
  assert.deepEqual(Object.keys(value).filter((key) => /overtime|salary|pay|workingHours/i.test(key)), []);
});

test("optional columns may be missing entirely, partly present or blank", () => {
  const six = "Date,Day,Clock In,Clock Out,Status,Leave";
  for (const [header, values] of [
    [six, "01-12-26,Tue,8:00 AM,5:00 PM,Present,"],
    [`${six},Break`, "01-12-26,Tue,8:00 AM,5:00 PM,Present,,0"],
    [`${six},Hours,Productivity`, "01-12-26,Tue,8:00 AM,5:00 PM,Present,,9,9"],
    [NINE, "01-12-26,Tue,8:00 AM,5:00 PM,Present,,,,"],
  ]) {
    assert.equal(attendanceHeaderProblem(header.split(",")), "", header);
    assert.deepEqual(validateAttendanceRow(rowOf(values, header)), [], header);
    const [record] = parse([values], header);
    assert.equal(validateAttendanceRecord(record).error, undefined);
  }
  const [bare] = parse(["01-12-26,Tue,8:00 AM,5:00 PM,Present,"], six);
  assert.deepEqual([bare.hoursSource, bare.breakSource, bare.productiveSource], ["", "", ""], "no value is invented");
});

// HR's earlier sheet, as supplied: no Leave column, and "Productive" for Productivity.
const SAMPLE = "Date,Day,Clock In,Clock Out,Status,Hours,Break,Productive";
const SAMPLE_ROWS = ["01-12-26,Tue,7:08 AM,1:21 PM,Half day,6.22,0.63,5.58", "02-12-26,Wed,7:01 AM,12:45 PM,Half day,5.72,0.50,5.22"];

test("HR's original sample imports unchanged, and says how its headings were read", () => {
  const header = SAMPLE.split(",");
  assert.equal(attendanceHeaderProblem(header), "");
  assert.deepEqual(attendanceHeaderNotes(header), ['The "Productive" column is read as Productivity.', "There is no Leave column, so Leave is left blank."]);
  assert.deepEqual(attendanceHeaderNotes(NINE.split(",")), []);
  for (const values of SAMPLE_ROWS) assert.deepEqual(validateAttendanceRow(rowOf(values, SAMPLE)), []);
  const records = parse(SAMPLE_ROWS, SAMPLE);
  assert.deepEqual(
    records.map((r) => [r.date, r.dateSource, r.day, r.clockIn, r.clockOut, r.attendanceStatus, r.leave, r.hoursSource, r.breakSource, r.productiveSource]),
    [
      ["2026-12-01", "01-12-26", "Tue", "7:08 AM", "1:21 PM", "Half day", "", "6.22", "0.63", "5.58"],
      ["2026-12-02", "02-12-26", "Wed", "7:01 AM", "12:45 PM", "Half day", "", "5.72", "0.50", "5.22"],
    ],
  );
  for (const record of records) {
    const { value, error } = validateAttendanceRecord(record);
    assert.equal(error, undefined);
    const result = calculateAttendance(value);
    assert.equal(result.result, "short", "a half day is measured by its hours");
    assert.equal(value.attendanceStatus, "Half day");
    assert.deepEqual(result.review, []);
    assert.doesNotMatch(result.review.join(), /could also be/, "the Day column rules out the month-first reading");
  }
});

test("typed rows need both clock times for a worked day; blank is fine otherwise", () => {
  const manual = (values) => validateAttendanceRow(rowOf(values), { requireClocks: true });
  assert.match(manual("01-12-26,Tue,8:00 AM,,Present,").join(), /set Status to No clock out/);
  assert.match(manual("01-12-26,Tue,,,Half day,").join(), /required for Half day/);
  for (const status of ["No clock out", "Absent", "Leave"]) assert.deepEqual(manual(`01-12-26,Tue,,,${status},`), [], status);
});

test("the time and date pickers keep what was chosen and show what is incomplete", () => {
  assert.deepEqual(splitClock("7:08 AM"), { hour: "7", minute: "08", period: "AM" });
  assert.deepEqual(splitClock("13:21"), { hour: "1", minute: "21", period: "PM" });
  assert.deepEqual(splitClock("00:05"), { hour: "12", minute: "05", period: "AM" });
  assert.deepEqual(splitClock(""), { hour: "", minute: "", period: "" });
  assert.equal(joinClock({ hour: "", minute: "", period: "" }), "");
  assert.equal(joinClock({ hour: "6", minute: "00", period: "PM" }), "6:00 PM");
  const partial = joinClock({ hour: "7", minute: "", period: "" });
  assert.equal(partial, "7:-- --");
  assert.deepEqual(splitClock(partial), { hour: "7", minute: "", period: "" });
  assert.match(validateAttendanceRow(rowOf(`01-12-26,Tue,${partial},,No clock out,`)).join(), /Clock In must be a time/);
  assert.equal(shortDay("2026-12-01"), "Tue");
  assert.equal(shortDay(""), "");
  assert.equal(dayRanges(["2026-11-01", "2026-11-04", "2026-11-05", "2026-11-06", "2026-11-09"]), "1, 4–6, 9");
});

test("wrong columns are explained and never renamed or reordered to fit", () => {
  const problem = (header, options) => attendanceHeaderProblem(header.split(","), options);
  assert.match(problem("Date,Day,Clock In,Clock Out"), /Missing required column\(s\): Status/);
  assert.match(problem(`${NINE},Productive`), /means the same thing: Productive\. Keep only one/);
  assert.match(problem("Date,Day,Clock In,Clock Out,Status,Productive hours"), /Unexpected column\(s\): Productive hours/);
  assert.match(problem(`${NINE},Overtime`), /Unexpected column\(s\): Overtime/);
  assert.match(problem("Day,Date,Clock In,Clock Out,Status,Leave"), /wrong order/);
  assert.match(problem("Date,Day,Clock In,Clock Out,Status,Leave,Break,Hours"), /wrong order/);
  assert.match(problem("Employee,Email,Department,Month,Days Present,Total Hours"), /monthly totals file/);
  assert.match(problem(NINE, { requireIdentifier: true }), /no Employee ID or Email column/);
  assert.equal(problem(`Employee ID,${NINE}`, { requireIdentifier: true }), "");
  assert.equal(problem(`Email,${NINE}`, { requireIdentifier: true }), "");
  assert.equal(problem(NINE.toUpperCase()), "");
});

test("row problems are named, including the wrong day, month, date or employee", () => {
  const good = "01-12-26,Tue,7:08 AM,1:21 PM,Half day,,6,0,6";
  assert.deepEqual(validateAttendanceRow(rowOf(good)), []);
  for (const [values, message] of [
    ["31-02-26,Tue,,,Absent,", /Date must be a real date/],
    ["01-12-26,Mon,,,Absent,", /does not match the date 2026-12-01, which is a Tuesday/],
    ["01-12-26,Tue,25:00,1:21 PM,Present,", /Clock In must be a time/],
    ["01-12-26,Tue,7:08 AM,later,Present,", /Clock Out must be a time/],
    ["01-12-26,Tue,,,Full day,", /Status must be one of: Present, Half day, Absent, Leave, No clock out/],
    ["01-12-26,Tue,,,,", /Status must be one of/],
    ["01-12-26,Tue,,,Present,,six,0,6", /Hours must be a number/],
    ["01-12-26,Tue,,,Present,,6,-1,6", /Break must be a number/],
    ["01-12-26,Tue,,,Present,,6,1,much", /Productivity must be a number/],
  ]) assert.match(validateAttendanceRow(rowOf(values)).join(" "), message, values);
  assert.match(validateAttendanceRow(rowOf(good), { date: "2026-12-02" }).join(), /not the selected date/);
  assert.match(validateAttendanceRow(rowOf(good), { month: "2026-11" }).join(), /not in the selected month/);
  const named = rowOf(`EX-2,${good}`, `Employee ID,${NINE}`);
  assert.match(validateAttendanceRow(named, { employee: { id: "EX-1", name: "Quin" } }).join(), /names another employee/);
  assert.match(validateAttendanceRow(rowOf(`,${good}`, `Employee ID,${NINE}`), { requireIdentifier: true }).join(), /Employee ID or Email is required/);
});

test("a Daily sheet keeps each row's own employee; a Monthly sheet uses the selected one", () => {
  const rows = ["EX-1,01-12-26,Tue,,,Absent,", "EX-2,01-12-26,Tue,,,Leave,Sick"];
  assert.deepEqual(parse(rows, `Employee ID,${NINE}`, {}).map((record) => record.employeeId), ["EX-1", "EX-2"]);
  assert.deepEqual(parse(["01-12-26,Tue,,,Absent,"], NINE, { employeeId: "EX-9" }).map((record) => record.employeeId), ["EX-9"]);
});

test("dates and Excel cells", () => {
  assert.equal(parseHrDate("01-12-26"), "2026-12-01");
  assert.equal(parseHrDate("2026-12-01"), "2026-12-01");
  for (const bad of ["31-02-26", "1-12-26", "01/12/2026", "12-31-26", "", "01-12-2026"]) assert.equal(parseHrDate(bad), null, bad);
  assert.equal(weekdayName("2026-12-01"), "Tuesday");
  assert.equal(excelTimeToClock(String((7 * 60 + 8) / 1440)), "7:08 AM");
  assert.equal(excelNumberText("5.5800000000000001"), "5.58");
});

test("a complete month: every date, totals per employee, and missing days are not Absent", () => {
  assert.equal(monthDates("2026-11").length, 30);
  assert.equal(monthDates("2028-02").length, 29);
  assert.deepEqual(monthDates("nonsense"), []);
  assert.deepEqual(["2026-11-01", "2026-11-07", "2026-11-08"].map(isSunday), [true, false, true]);

  const stored = (employeeId, date, attendanceStatus, extra = {}) => {
    const record = { id: `${employeeId}_${date}`, employeeId, date, attendanceStatus, recordType: "dailyDetailed", clockIn: "", clockOut: "", breakSource: "", ...extra };
    return { ...record, calculation: calculateAttendance(record) };
  };
  const worked = (clockOut, breakSource) => ({ clockIn: "8:00 AM", clockOut, breakSource });
  const records = [
    stored("EX1", "2026-11-02", "Present", worked("6:00 PM", "1")), // 9 h
    stored("EX1", "2026-11-03", "Present", worked("6:00 PM", "2")), // 8 h, 1 h short
    stored("EX1", "2026-11-04", "Half day", worked("12:30 PM", "0.5")), // 4 h, 5 h short
    stored("EX1", "2026-11-05", "Absent"),
    stored("EX1", "2026-11-06", "Leave"),
    stored("EX1", "2026-11-07", "Present", worked("6:00 PM", "1")), // Saturday, 9 h
    stored("EX1", "2026-11-08", "Present", worked("12:00 PM", "0")), // Sunday, 4 h, no shortfall
    stored("EX1", "2026-11-09", "No clock out", { clockIn: "8:00 AM" }),
    stored("EX1", "2026-11-10", "Present", worked("5:00 PM", "")), // break unknown
    stored("EX2", "2026-11-11", "Present", worked("6:00 PM", "1")),
    stored("EX1", "2026-12-01", "Present", worked("6:00 PM", "1")),
  ];
  const days = buildMonth(records, "EX1", "2026-11", "2026-11-20");
  assert.equal(days.length, 30);
  assert.deepEqual([days[0].date, days[0].day, days[0].record, days[29].upcoming], ["2026-11-01", "Sunday", null, true]);
  assert.equal(days[10].record, null, "another employee's day is not mixed in");
  assert.deepEqual(summariseDays(days), {
    workingDays: 8, fullDays: 2, shortDays: 2, halfDays: 1, absentDays: 1, conflictDays: 0, leaveDays: 1, noClockOutDays: 1,
    productiveHours: 34, sundayHours: 4, breakHours: 4.5, shortfallHours: 6,
    productiveSeconds: 122400, sundaySeconds: 14400, shortfallSeconds: 21600,
    // Of 1–20 November, Sundays 1 and 15 are not "missing"; the 8th has a record.
    uncalculatedDays: 2, reviewDays: 2, missingDays: 9,
  });
  const empty = summariseDays(buildMonth([], "EX1", "2026-11"));
  assert.deepEqual([empty.workingDays, empty.productiveHours, empty.shortfallHours], [0, null, null]);
});

test("an unresolved conflict is not counted as an ordinary Absent day", () => {
  const record = (date, conflict) => ({ employeeId: "EX1", date, attendanceStatus: "Absent", calculation: { result: "not_calculated", review: [] }, ...(conflict ? { conflict: { state: conflict } } : {}) });
  const summary = summariseDays(buildMonth([record("2026-11-02"), record("2026-11-03", "unresolved"), record("2026-11-04", "confirmed_absent")], "EX1", "2026-11", "2026-11-20"));
  assert.deepEqual([summary.absentDays, summary.conflictDays], [2, 1]);
});

test("a past working day without a record is a Leave Day; today, Sundays, earlier dates and paid holidays are not", () => {
  const days = buildMonth([], "EX1", "2027-01", "2027-01-09");
  // 1 January is a paid holiday for someone past three months; 3 is a Sunday; 9 is today.
  assert.deepEqual(leaveDayDates(days, { today: "2027-01-09", joiningDate: "2026-09-01" }), ["2027-01-02", "2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08"]);
  assert.deepEqual(leaveDayDates(days, { today: "2027-01-09", joiningDate: "2027-01-06", lastWorkingDate: "2027-01-07" }), ["2027-01-06", "2027-01-07"]);
  assert.equal(leaveDayDates(days, { today: "2027-01-09", joiningDate: "2026-11-05" })[0], "2027-01-01", "not yet eligible for the holiday");
});
