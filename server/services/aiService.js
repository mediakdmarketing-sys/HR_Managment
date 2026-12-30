import { timeZonePreferenceOf } from "../utils/timeZonePreference.js";
import { firestore } from "../config/firebase.js";
import { askChatModel, chatMaySendHrData, isChatConfigured } from "../utils/chatProvider.js";

const TIMEZONE = process.env.BIRTHDAY_TIMEZONE || "Asia/Colombo";
const MAX_TRANSACTIONS = 400;

export const isConfigured = isChatConfigured;

// "Today" for the assistant is today in the asking user's own time zone.
const today = (timeZone = TIMEZONE) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());

// One line per row, "|"-separated, so the snapshot stays compact.
const table = (title, columns, rows) =>
  `## ${title} (${rows.length})\n${columns.join(" | ")}\n${rows
    .map((row) => columns.map((column) => String(row[column] ?? "").replace(/[|\n]/g, " ")).join(" | "))
    .join("\n")}`;

// The data the assistant may use. Deliberately left out, because free-tier prompts may be
// read by Google: account numbers, bank names, national IDs, addresses, phone numbers,
// personal emails, passwords, leave reasons and attachments.
const buildSnapshot = async (timeZone) => {
  const [employeeSnapshot, leaveSnapshot, transactionSnapshot, payrollSnapshot] = await Promise.all([
    firestore.collection("employees").get(),
    firestore.collection("leaveRequests").get(),
    firestore.collection("transactions").get(),
    firestore.collection("payrollRecords").get(),
  ]);

  const employees = employeeSnapshot.docs.map((doc) => {
    const data = doc.data();
    return {
      id: doc.id,
      name: data.name,
      companyEmail: data.email,
      role: data.role,
      designation: data.designation || "",
      department: data.department,
      status: data.status,
      teamLead: data.assignedTeamLead || "",
      joiningDate: data.joiningDate || "",
      addedOn: String(data.createdAt || "").slice(0, 10),
      birthday: data.dateOfBirth ? data.dateOfBirth.slice(5) : "",
    };
  });
  const names = new Map(employees.map((employee) => [employee.id, employee.name]));

  const leaves = leaveSnapshot.docs
    .map((doc) => doc.data())
    .map((leave) => ({
      employee: names.get(leave.employeeId) || leave.employeeId,
      type: leave.type,
      from: leave.startDate,
      to: leave.endDate,
      days: leave.days,
      status: leave.status,
      reviewedBy: names.get(leave.reviewedBy) || "",
    }))
    .sort((a, b) => String(b.from).localeCompare(String(a.from)));

  const transactions = transactionSnapshot.docs
    .map((doc) => doc.data())
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .slice(0, MAX_TRANSACTIONS)
    .map((item) => ({
      date: item.date,
      type: item.type,
      name: item.name,
      description: item.description || "",
      amountLKR: item.amount,
    }));

  const payroll = payrollSnapshot.docs
    .map((doc) => doc.data())
    .sort((a, b) => b.period.localeCompare(a.period))
    .map((record) => ({
      month: record.period,
      employee: names.get(record.employeeId) || record.employeeId,
      payslipNo: record.payslipNumber,
      fullDays: record.fullDays,
      halfDays: record.halfDays,
      laggingHours: record.laggingHours,
      fullDayRate: record.fullDayRate,
      halfDayRate: record.halfDayRate,
      laggingHourRate: record.laggingHourRate,
      increment: record.increment,
      totalLKR: record.total,
    }));

  return [
    summary(employees, leaves, transactions, payroll, timeZone),
    table("Employees", ["id", "name", "companyEmail", "role", "designation", "department", "status", "teamLead", "joiningDate", "addedOn", "birthday"], employees),
    table("Leave requests", ["employee", "type", "from", "to", "days", "status", "reviewedBy"], leaves),
    table(
      `Expense tracker entries${transactions.length === MAX_TRANSACTIONS ? ` (latest ${MAX_TRANSACTIONS} only)` : ""}`,
      ["date", "type", "name", "description", "amountLKR"],
      transactions,
    ),
    table("Payroll records", ["month", "employee", "payslipNo", "fullDays", "halfDays", "laggingHours", "fullDayRate", "halfDayRate", "laggingHourRate", "increment", "totalLKR"], payroll),
  ].join("\n\n");
};

const money = (amount) => `LKR ${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const countBy = (rows, key) =>
  Object.entries(rows.reduce((counts, row) => ({ ...counts, [row[key] || "Unassigned"]: (counts[row[key] || "Unassigned"] || 0) + 1 }), {}))
    .map(([name, count]) => `${name}: ${count}`)
    .join(", ");

// Totals calculated here so the model copies exact numbers instead of counting rows itself.
const summary = (employees, leaves, transactions, payroll, timeZone) => {
  const date = today(timeZone);
  const active = employees.filter((employee) => employee.status === "Active");
  const onLeaveToday = leaves.filter((leave) => leave.status === "Approved" && leave.from <= date && leave.to >= date);

  const byMonth = {};
  for (const item of transactions) {
    const month = String(item.date).slice(0, 7);
    byMonth[month] ||= { income: 0, expense: 0 };
    byMonth[month][item.type] += Number(item.amountLKR) || 0;
  }
  const income = transactions.filter((item) => item.type === "income").reduce((sum, item) => sum + item.amountLKR, 0);
  const expense = transactions.filter((item) => item.type === "expense").reduce((sum, item) => sum + item.amountLKR, 0);

  const payrollByMonth = {};
  for (const record of payroll) {
    payrollByMonth[record.month] ||= { total: 0, count: 0 };
    payrollByMonth[record.month].total += Number(record.totalLKR) || 0;
    payrollByMonth[record.month].count += 1;
  }

  return [
    "## Summary (pre-calculated: use these numbers for counts and totals)",
    `- Employees: ${employees.length} total, ${active.length} active, ${employees.length - active.length} not active`,
    `- Active employees by department: ${countBy(active, "department")}`,
    `- All employees by status: ${countBy(employees, "status")}`,
    `- Active employees by role: ${countBy(active, "role")}`,
    `- Leave requests by status: ${countBy(leaves, "status") || "none"}`,
    `- On approved leave today: ${onLeaveToday.map((leave) => `${leave.employee} (${leave.type})`).join(", ") || "nobody"}`,
    `- Expense tracker, all time: income ${money(income)}, expenses ${money(expense)}, net ${money(income - expense)}`,
    ...Object.keys(byMonth)
      .sort()
      .reverse()
      .map((month) => `- Expense tracker ${month}: income ${money(byMonth[month].income)}, expenses ${money(byMonth[month].expense)}, net ${money(byMonth[month].income - byMonth[month].expense)}`),
    ...Object.keys(payrollByMonth)
      .sort()
      .reverse()
      .map((month) => `- Payroll ${month}: ${payrollByMonth[month].count} payslips, total ${money(payrollByMonth[month].total)}`),
  ].join("\n");
};

const SYSTEM_GUIDE = `
The HR portal has these pages:
- Dashboard: headcount, active employees, new joiners (added in the last 14 days), departures, people on leave today, pending approvals.
- Employee Management (HR): add, view, edit and disable employees; bank details are masked and need the password to view.
- Leave Management: employees request leave; HR and the employee's team lead approve or reject; HR's own leave goes to Managers.
- Attendance & Work Hours: currently mock data.
- Payroll & Payslips: pick a month, Add/Edit full days, half days, lagging hours (count x rate) and an increment that carries into later months; View & print; send a payslip link on WhatsApp.
- Letter Templates: offer and service letters as PDF, using the letterhead logo and company details.
- Expense Tracker: income and expense entries with a date range; net balance = income - expenses.
- My profile (click your name in the sidebar): profile photo, read-only details, change password.
- Forgot password on the login page emails a reset link.
`;

const systemInstruction = (snapshot, user) => `You are the AI assistant inside the KD Marketing Group HR portal, talking to ${user.name || "an HR user"} (HR).
Today is ${today(timeZonePreferenceOf(user))} (${timeZonePreferenceOf(user)}). Money is in Sri Lankan rupees (LKR).

Rules:
- Answer questions about employees, leave, expenses/income, payroll and how to use the portal.
- Use only the data below for facts and numbers. Calculate totals carefully. If the data does not contain the answer, say so plainly; never invent records.
- Keep answers short and clear. Use bullet lists or small tables for several items. Format money like LKR 12,500.00.
- For actions (adding, editing, approving), explain where in the portal to do it; you cannot change data yourself.
- Politely decline requests unrelated to HR work or this portal.
${SYSTEM_GUIDE}
# Current data
${snapshot}`;

// Used when HR records may not be sent to the provider: portal help only, no data.
const helpOnlyInstruction = (user) => `You are the AI assistant inside the KD Marketing Group HR portal, talking to an HR user.
Today is ${today(timeZonePreferenceOf(user))} (${timeZonePreferenceOf(user)}).

Rules:
- Help only with how to use this portal and general HR questions.
- You have NO access to employee, leave, payroll or expense records. If asked for any figure or record, say that data access is not enabled for the assistant and name the page where HR can find it. Never invent records or numbers.
- Keep answers short and clear.
- Politely decline requests unrelated to HR work or this portal.
${SYSTEM_GUIDE}`;

// messages: [{ role: "user" | "assistant", text }], oldest first, last one from the user.
export const ask = async (messages, user) => {
  // The records are only read when they are allowed to leave the server.
  const system = chatMaySendHrData() ? systemInstruction(await buildSnapshot(timeZonePreferenceOf(user)), user) : helpOnlyInstruction(user);
  return askChatModel({ system, messages });
};
