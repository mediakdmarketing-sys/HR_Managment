import { test, expect } from "@playwright/test";
import { confirmWithPassword, fakePasswordCheck } from "./support.payroll.js";

// Payroll attendance link, report exports and module notification styles against a fake API.

const install = async (page) => {
  const saved = [];
  await page.addInitScript(() => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["xhr", "fetch"].includes(request.resourceType()) || url.pathname.startsWith("/src/") || url.pathname.startsWith("/node_modules/") || url.pathname.startsWith("/@")) {
      return route.continue();
    }
    if (url.host !== "localhost:5000") return route.abort();
    const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
    const path = url.pathname;
    if (request.method() === "PUT" && path.includes("/payroll")) {
      saved.push(request.postDataJSON());
      return json({});
    }
    if (path.endsWith("/api/payroll")) {
      return json({
        period: url.searchParams.get("period"),
        employees: [{
          id: "e1", name: "Test One", email: "one@example.test", department: "Design", status: "Active", record: null, payslipNumber: "",
          attendanceSummary: { fullDays: 20, halfDays: 2, daysPresent: 22 },
          attendanceSheet: null, draftPay: null,
          suggested: { fullDayRate: null, increment: 0, rateFrom: "" },
        }],
      });
    }
    if (path.endsWith("/attendance/monthly") || path.includes("monthly")) {
      return json([{ id: "e1_2026-11", employeeId: "e1", employeeName: "Test One", department: "Design", month: "2026-11", fullDays: 20, halfDays: 2 }]);
    }
    if (path.endsWith("/api/notifications")) {
      return json([
        { id: "n1", source: "hrms", type: "leave_approved", title: "Leave request approved", isRead: false, createdAt: "2026-11-30T09:00:00.000Z" },
        { id: "recruitment:n2", source: "recruitment", type: "new_cv", title: "New CV Received", candidateId: "ann", isRead: true, createdAt: "2026-11-29T09:00:00.000Z" },
      ]);
    }
    if (path.endsWith("/api/users/options")) return json({ countries: [], banksByCountry: {}, departments: [], roles: [], statuses: [], assignedTeamLeads: [] });
    return json([]);
  });
  return saved;
};

test("with no daily attendance or configured rate, nothing is assumed and nothing can be saved", async ({ page }) => {
  const saved = await install(page);
  await fakePasswordCheck(page);
  await page.goto("/payslip");
  await page.getByRole("button", { name: "Add", exact: true }).click({ timeout: 20000 });
  await confirmWithPassword(page);
  await expect(page.getByTestId("rate-missing")).toBeVisible();
  await expect(page.getByTestId("configured-rate")).toContainText("Rate not set");
  await expect(page.getByLabel(/Payable hours/)).toHaveValue("");
  await page.getByLabel(/Payable hours/).fill("18.5");
  await expect(page.getByTestId("figure-amount")).toHaveText("Not set");
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  expect(saved).toEqual([]);
});

// Requirement change: payroll totals and their export were removed from the Attendance screen.
test("Attendance shows no payroll totals or payroll export", async ({ page }) => {
  await install(page);
  await page.goto("/attendance");
  await page.getByRole("tab", { name: "Monthly Attendance" }).click({ timeout: 20000 });
  await expect(page.getByLabel("Month", { exact: true })).toBeVisible();
  await expect(page.getByText(/Previously imported monthly totals|Payroll Monthly Summary/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Export/ })).toHaveCount(0);
});

test("notifications show their module and open the related candidate", async ({ page }) => {
  await install(page);
  await page.goto("/notifications");
  await expect(page.locator('article[data-module="leave"]')).toContainText("Leave", { timeout: 20000 });
  await page.locator('article[data-module="recruitment"]').getByRole("button").first().click();
  await expect(page).toHaveURL(/\/recruitment\/candidates\/ann$/);
});
