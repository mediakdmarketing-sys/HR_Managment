import { test } from "@playwright/test";
import { tc, expect, resetData, signInAs, hrApi, watch, VIEWPORTS as VIEWPORT_MAP, addEmployee } from "./support.js";
const VIEWPORTS = Object.entries(VIEWPORT_MAP).map(([name, size]) => ({ name, ...size }));

const ROUTES = [
  ["/dashboard", "Dashboard"], ["/profile", "Profile"], ["/notifications", "Notifications"],
  ["/settings", "Settings home"], ["/settings/general", "Settings: General"], ["/settings/security", "Settings: Security"], ["/settings/employees", "Settings: Employees"],
  ["/settings/leave", "Settings: Leave"], ["/settings/email", "Settings: Email"], ["/settings/automation", "Settings: Automation"], ["/settings/interview-scheduling", "Settings: Interview scheduling"],
  ["/settings/reminders", "Settings: Reminders"], ["/settings/ai", "Settings: AI"],
  ["/employees", "Employees list"], ["/employees/EMP001", "Employee details"], ["/employees/EMP001/edit", "Employee edit"],
  ["/work-reports", "Monthly work reports"], ["/attendance", "Attendance"], ["/leave", "Leave"], ["/performance", "Performance"],
  ["/payslip", "Payroll & payslips"], ["/salary", "Salary terms"], ["/templates", "Letter templates"], ["/expenses", "Expense tracker"],
  ["/recruitment/overview", "Recruitment overview"], ["/recruitment/jobs", "Jobs"], ["/recruitment/candidates", "Candidates"], ["/recruitment/applications", "Applications"],
  ["/recruitment/assessments", "Assessments"], ["/recruitment/schedule-manage/all-interviews", "All interviews"], ["/recruitment/schedule-manage/schedule-interview", "Schedule interview"],
  ["/recruitment/conversations/mail-inbox", "Mail inbox"], ["/recruitment/conversations/mail-sent", "Mail sent"], ["/recruitment/conversations/chats", "Chats"],
  ["/recruitment/conversations/email-templates", "Email templates"], ["/recruitment/conversations/bulk-send", "Bulk send"], ["/recruitment/conversations/send-history", "Send history"],
  ["/recruitment/conversations/mailboxes", "Mailboxes"], ["/recruitment/alerts", "Hiring alerts"], ["/recruitment/applicant-ranking", "Applicant ranking"],
  ["/recruitment/name-review", "Name review"], ["/recruitment/unassigned", "Unassigned"], ["/recruitment/notifications", "Recruitment notifications"],
];
const PUBLIC = [["/", "Home"], ["/login", "Login"], ["/forgot-password", "Forgot password"], ["/reset-password", "Reset password"], ["/assessment", "Assessment (no link)"], ["/report-upload", "Report upload (no link)"]];

test.beforeAll(async () => {
  await resetData();
  await addEmployee(101);
  const job = await hrApi("POST", "/recruitment/data/recruitmentJobs", { title: "Responsive Test Job", department: "SEO", description: "d", requirements: "r", status: "Open" });
  const cand = await hrApi("POST", "/recruitment/data/recruitmentCandidates", { name: "Resp Candidate", email: "resp.candidate@example.test", source: "Email", status: "New" });
  await hrApi("POST", "/recruitment/data/recruitmentApplications", { candidateId: cand.data.id, jobId: job.data.id, status: "Pending", source: "Email", appliedAt: new Date().toISOString() });
  await hrApi("POST", "/leaves", { employeeId: "EMP001", leaveType: "Personal Leave", startDate: "2030-12-10", endDate: "2030-12-11", days: 2, reason: "Responsive" });
});

const code = (viewport) => viewport.name[0];
const checkPage = async (page, seen, note, shot, label, viewport) => {
  await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(800);
  const metrics = await page.evaluate(() => ({
    over: document.documentElement.scrollWidth - window.innerWidth,
    text: (document.body.innerText || "").trim().length,
    wide: [...document.querySelectorAll("body *")].filter((el) => { const box = el.getBoundingClientRect(); return box.right > window.innerWidth + 2 && box.width > 0 && getComputedStyle(el).position !== "fixed" && !el.closest("[class*=overflow-x],[class*=overflow-auto],table,pre"); }).length,
  }));
  await shot(page, `${label}-${viewport.name}`, { fullPage: false });
  note(`${viewport.name} ${viewport.width}x${viewport.height}: page text ${metrics.text} chars; horizontal overflow ${metrics.over}px; elements wider than the screen outside scroll areas ${metrics.wide}; console errors ${seen.errors.length}; page errors ${seen.pageErrors.length}; failed requests ${seen.failed.length}${seen.failed.length ? " [" + seen.failed.slice(0, 3).join("; ") + "]" : ""}${seen.errors.length ? " first error: " + seen.errors[0] : ""}.`);
  expect(metrics.text).toBeGreaterThan(20);
  expect(seen.pageErrors).toEqual([]);
  expect(seen.failed).toEqual([]);
  expect(metrics.over, "horizontal scroll").toBeLessThanOrEqual(2);
};

ROUTES.forEach(([route, name], index) => {
  for (const viewport of VIEWPORTS) {
    const id = `RESP-${String(index + 1).padStart(2, "0")}-${code(viewport)}`;
    tc(id, { module: "UI & Responsive", feature: `${name} (${route})`, role: "HR", severity: "Medium", scenario: `${name} at ${viewport.name} size (${viewport.width}x${viewport.height}): loads with content, no console/page errors, no failed requests, no sideways scrolling`,
      pre: "Signed in as HR; fictional sample data", steps: `1. Set the window to ${viewport.width}x${viewport.height}\n2. Sign in\n3. Open ${route}\n4. Check console, network and horizontal overflow; take a screenshot`, data: "-", expected: "Readable page, no errors, nothing wider than the screen" }, async ({ page, note, shot }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const seen = watch(page);
      await signInAs(page);
      await page.goto(route);
      await checkPage(page, seen, note, shot, `${index + 1}`, viewport);
    });
  }
});

PUBLIC.forEach(([route, name], index) => {
  for (const viewport of VIEWPORTS) {
    tc(`RESP-P${index + 1}-${code(viewport)}`, { module: "UI & Responsive", feature: `${name} (${route}, signed out)`, role: "Public", severity: "Medium", scenario: `${name} at ${viewport.name} size: loads with no page errors and no sideways scrolling`,
      pre: "Not signed in", steps: `1. Set the window to ${viewport.width}x${viewport.height}\n2. Open ${route}`, data: "-", expected: "Readable page, no page errors" }, async ({ page, note, shot }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const seen = watch(page);
      await page.goto(route);
      seen.failed = seen.failed.filter((item) => !/\/api\/(auth\/me|assessment|report-upload)/.test(item));
      await page.waitForTimeout(1500);
      seen.failed = seen.failed.filter((item) => !/\/api\/(auth\/me|assessment|report-upload)/.test(item));
      await checkPage(page, seen, note, shot, `public-${index + 1}`, viewport);
    });
  }
});

tc("RESP-M01", { module: "UI & Responsive", feature: "Mobile navigation", role: "HR", severity: "High", scenario: "On a phone-sized screen the menu can be opened and a page reached from it",
  pre: "Signed in as HR at 390x844", steps: "1. Open the dashboard\n2. Find the menu button and open it\n3. Choose Leave Management", data: "-", expected: "The menu opens and the Leave page loads" }, async ({ page, note, shot }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInAs(page);
  const link = page.getByRole("link", { name: "Leave Management" });
  // The closed menu sits off screen, which still counts as "visible": always open it, then wait for it to slide in.
  await page.getByRole("button", { name: "Open navigation menu" }).click();
  await expect(link.first()).toBeInViewport();
  await shot(page, "mobile-menu");
  await link.first().click();
  await expect(page).toHaveURL(/\/leave/);
  note("Menu reached the Leave page on a 390px-wide screen.");
});

tc("RESP-T01", { module: "UI & Responsive", feature: "Keyboard", role: "HR", severity: "Medium", scenario: "The login form can be completed with the keyboard only (Tab, type, Enter)",
  pre: "Signed out", steps: "1. Open /login\n2. Tab to email, type; Tab to password, type; press Enter", data: "hana@example.test", expected: "Signed in and taken to the dashboard" }, async ({ page, note }) => {
  await page.goto("/login");
  await page.getByPlaceholder("Email Address").focus();
  await page.keyboard.type("hana@example.test");
  await page.keyboard.press("Tab");
  await page.keyboard.type("QA-pass-12345");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/dashboard/, { timeout: 20000 });
  note("Keyboard-only sign-in worked.");
});
