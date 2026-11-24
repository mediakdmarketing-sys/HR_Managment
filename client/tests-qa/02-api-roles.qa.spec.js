import process from "node:process";
import { test } from "@playwright/test";
import { tc, expect, resetData, tokenFor, idTokenFor, api } from "./support.js";

test.beforeAll(async () => { if (!process.env.QA_SKIPS_ONLY) await resetData(); });

const M = "Security & Permissions";
// What each account may do, from server/utils/permissions.js and the route guards.
const ACCOUNTS = [
  { name: "HR (full access)", perms: null, token: () => tokenFor("hana@example.test") },
  { name: "HR (reports only)", perms: ["reports"], token: () => tokenFor("hugo@example.test") },
  { name: "HR (employees + reports)", perms: ["employees", "reports"], token: () => tokenFor("hilda@example.test") },
  { name: "Finance", perms: "none", token: () => idTokenFor("fiona@example.test") },
  { name: "Employee", perms: "none", token: () => idTokenFor("quin@example.test") },
  { name: "Inactive HR", perms: "none", token: () => idTokenFor("ian@example.test") },
  { name: "Signed out", perms: "none", token: async () => null },
  { name: "Forged token", perms: "none", token: async () => "abc.def.ghi" },
];

// [id, feature, method, path, body, permission required (or null for any active HR)]
const GROUPS = [
  ["API-001", "Employee list", "GET", "/users/all", undefined, null],
  ["API-002", "Add employee", "POST", "/users", {}, "employees"],
  ["API-003", "Leave requests", "GET", "/leaves", undefined, null],
  ["API-004", "Attendance records", "GET", "/attendance", undefined, null],
  ["API-005", "Expenses", "GET", "/expenses", undefined, "payroll"],
  ["API-006", "Payroll month", "GET", "/payroll?period=2026-12", undefined, "payroll"],
  ["API-007", "Salary terms", "GET", "/salary/employees/EMP001", undefined, "payroll"],
  ["API-008", "Letter templates", "GET", "/templates/contracts", undefined, null],
  ["API-009", "Monthly work reports", "GET", "/work-reports", undefined, null],
  ["API-010", "Notifications", "GET", "/notifications", undefined, null],
  ["API-011", "Mailboxes", "GET", "/mailboxes", undefined, null],
  ["API-012", "Recruitment data (jobs)", "GET", "/recruitment/data/recruitmentJobs", undefined, null],
  ["API-013", "Assessments overview", "GET", "/recruitment/assessments", undefined, null],
  ["API-014", "Assessment settings (change)", "PUT", "/recruitment/assessments/settings", {}, "settings"],
  ["API-015", "Identity documents", "GET", "/users/EMP001/identity", undefined, "identity"],
  ["API-016", "Employee bank account number", "GET", "/users/EMP001/account-number", undefined, "payroll"],
];

for (const [id, feature, method, path, body, needs] of GROUPS) {
  tc(id, {
    module: M, feature: `API authorization: ${feature}`, role: "All roles", severity: needs === "payroll" || needs === "identity" ? "Critical" : "High",
    scenario: `${method} ${path} is allowed only to the right accounts`,
    pre: "Fictional accounts for every role exist (HR full, HR limited, Finance, Employee, inactive HR)",
    steps: `For each account: send ${method} /api${path} with that account's token (none for Signed out, a made-up token for Forged)`,
    data: "Accounts: hana (HR full), hugo (HR: reports only), hilda (HR: employees+reports), fiona (Finance), quin (Employee), ian (inactive HR), no token, forged token",
    expected: needs ? `Only HR accounts holding the "${needs}" permission get past the guard; everyone else gets 401/403` : "Every active HR account gets past the guard; Finance, Employee, inactive HR, signed-out and forged tokens get 401/403",
  }, async ({ note }) => {
    const lines = [];
    const wrong = [];
    for (const account of ACCOUNTS) {
      const reply = await api(await account.token(), method, `/api${path}`.replace(/^\/api/, ""), body);
      const isHr = account.perms === null || Array.isArray(account.perms);
      const allowed = isHr && (!needs || account.perms === null || account.perms.includes(needs));
      const ok = allowed ? ![401, 403].includes(reply.status) && reply.status < 500 : [401, 403].includes(reply.status);
      lines.push(`${account.name}: ${reply.status}${ok ? "" : "  <-- UNEXPECTED"}`);
      if (!ok) wrong.push(`${account.name} got ${reply.status}`);
    }
    note(lines.join("; "));
    expect(wrong, wrong.join("; ")).toEqual([]);
  });
}

tc("API-017", { module: M, feature: "Data visibility", role: "HR (reports only)", severity: "High", scenario: "A limited HR user sees no full bank account numbers or credentials in the employee list",
  pre: "Employees exist; hugo has only the reports permission", steps: "1. GET /api/users/all as hugo\n2. Look for account numbers, uid, tokens or passwords in the reply", data: "-", expected: "Only masked account numbers; no uid, password or token fields" }, async ({ note }) => {
  const reply = await api(await tokenFor("hugo@example.test"), "GET", "/users/all");
  expect(reply.status).toBe(200);
  const text = JSON.stringify(reply.json);
  expect(text).not.toMatch(/"password"|"uid"|accountNumber"\s*:/i);
  note(`${reply.data.users.length} employees returned; no password, uid or full account number fields present.`);
});

tc("API-018", { module: M, feature: "Public routes", role: "Signed out", severity: "High", scenario: "Only the intended routes are public; everything else under /api needs a sign-in",
  pre: "Not signed in", steps: "Send an unauthenticated GET to a list of /api routes", data: "-", expected: "401 for HR routes; public routes (health, shared payslip with an unknown code, assessment with an unknown link) answer without data" }, async ({ note }) => {
  const results = [];
  for (const path of ["/users/all", "/leaves", "/attendance", "/expenses", "/payroll?period=2026-12", "/salary/employees/EMP001", "/templates/contracts", "/work-reports", "/notifications", "/mailboxes", "/recruitment/data/recruitmentJobs", "/recruitment/assessments", "/recruitment/data/recruitmentCandidates", "/users/EMP001/identity"]) {
    const reply = await api(null, "GET", path);
    results.push(`${path}: ${reply.status}`);
    expect(reply.status, path).toBe(401);
  }
  const health = await api(null, "GET", "/health");
  expect(health.status).toBe(200);
  note(`${results.length} HR routes returned 401 without a token; /health is public (200).`);
});

tc("API-019", { module: M, feature: "Candidate links", role: "Candidate", severity: "Critical", scenario: "A made-up assessment link gives nothing away",
  pre: "No assessment assigned", steps: "1. POST /api/assessment/open with a made-up token\n2. POST /api/assessment/start with a made-up token", data: "token: 'x'.repeat(40)", expected: "A generic \"link not valid\" answer; no application or candidate data" }, async ({ note }) => {
  const token = "x".repeat(40);
  for (const action of ["open", "start", "save", "submit"]) {
    const reply = await api(null, "POST", `/assessment/${action}`, { token, answers: {} });
    expect([400, 401, 403, 404, 410]).toContain(reply.status);
    expect(JSON.stringify(reply.json)).not.toMatch(/@|candidate|application/i);
  }
  note("open/start/save/submit with a made-up token all refused with no data leaked.");
});

tc("API-020", { module: M, feature: "Employee API surface", role: "Employee", severity: "Critical", scenario: "An Employee has no API access to any HR module even with a valid sign-in token",
  pre: "quin@example.test is an active Employee with a real Firebase token", steps: "1. Obtain the Firebase ID token of the employee\n2. Call every HR route group with it", data: "-", expected: "Every call is refused (403)" }, async ({ note }) => {
  const token = await idTokenFor("quin@example.test");
  const statuses = [];
  for (const [, , method, path, body] of GROUPS) statuses.push((await api(token, method, path, body)).status);
  expect(statuses.every((status) => status === 403)).toBe(true);
  note(`All ${statuses.length} HR routes answered 403 to the employee token.`);
});

tc.skip("API-021", { module: M, feature: "Finance role", role: "Finance", severity: "Medium", scenario: "Finance can use the payroll module (route lists Finance)", pre: "A Finance account", steps: "1. Try the payroll month as Finance", data: "-", expected: "Per the payroll route's authorization list, Finance would be allowed" }, "Finance cannot sign in or authenticate at all (see API-006: 403), so the Finance branch in payroll.route.js is unreachable. Recorded as a finding; no product decision to test.", "Blocked");
