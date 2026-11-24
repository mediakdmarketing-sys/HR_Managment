// The company's working-hours rule as the screens show it. The server's calculation (server/utils/
// attendanceCalculation.js) is the one that decides; this copy only labels and pre-fills forms, and
// a server test fails if the two figures ever differ.
//
// Shift: 10 hours, with a 1-hour break. Required productive hours: 9. Pay is reduced only for
// productive hours below 9; hours above 9 earn nothing extra (no overtime).
export const REQUIRED_PRODUCTIVE_HOURS = 9;
export const SHIFT_HOURS = 10;
export const BREAK_HOURS = 1;
export const WORK_RULE_SUMMARY = `Monday to Saturday need ${REQUIRED_PRODUCTIVE_HOURS} productive hours (a ${SHIFT_HOURS}-hour shift with a ${BREAK_HOURS}-hour break). Less is shown as Short, with the shortfall. Sunday is the weekly day off.`;

// The first month the server calculates payroll itself; earlier months are typed in.
export const SYSTEM_PAYROLL_FROM = "2027-01";
