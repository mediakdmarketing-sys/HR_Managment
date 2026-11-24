import { test, expect } from "@playwright/test";

// The company leave policy on screen, against a fake API. All data is made up.
const install = async (page) => {
  const state = { writes: [] };
  await page.addInitScript(() => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  });
  const request = { id: "l1", employeeId: "e1", employeeName: "Test One", type: "Personal Leave", startDate: "2030-03-04", endDate: "2030-03-04", days: 1, reason: "Made-up reason", status: "Pending", createdAt: "2030-01-01T00:00:00Z" };
  await page.route("**/*", async (route) => {
    const call = route.request();
    const url = new URL(call.url());
    if (!["xhr", "fetch"].includes(call.resourceType()) || /^\/(src|node_modules|@)/.test(url.pathname)) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
    const at = url.pathname.replace(/^\/api/, "");
    if (call.method() !== "GET") { state.writes.push({ at, body: call.postDataJSON() }); return json({ ...request, status: "Approved", paidDays: 0, unpaidDays: 1 }); }
    if (at === "/leaves") return json([request]);
    if (at === "/leaves/l1/allocation") return json({ requestId: "l1", employeeName: "Test One", leaveType: "Personal Leave", leaveYear: 2030, requestedDays: 1, paidDays: 0, unpaidDays: 1, dates: [{ date: "2030-03-04", fraction: 1, paid: false, reason: "Personal Leave leave is not paid under the company leave policy." }], terms: null, entitlements: [] });
    if (at === "/leaves/policies") return json([{ id: "personal", name: "Personal Leave", paid: false, description: "Every other leave. Always unpaid." }, { id: "cultural", name: "Cultural holiday", paid: true, description: "Two paid days a year." }]);
    return json([]);
  });
  return state;
};

test("Leave policies shows the two types, the fixed holidays and no balances or Add type", async ({ page }) => {
  await install(page);
  await page.goto("/leave?tab=policies");
  await expect(page.getByTestId("leave-type")).toHaveCount(2);
  await expect(page.getByTestId("fixed-holidays")).toContainText("1 January, 4 July and 25 December");
  await expect(page.getByRole("button", { name: "Add type" })).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(/Annual leave|Casual leave|Medical|Carry forward|accrued/);
});

test("approving Personal Leave shows and sends zero paid days", async ({ page }) => {
  const state = await install(page);
  await page.goto("/leave");
  await page.getByRole("button", { name: "Approve", exact: true }).click({ timeout: 25000 });
  await page.getByRole("button", { name: /Approve \(0 paid, 1 unpaid\)/ }).click();
  await expect.poll(() => state.writes.length).toBe(1);
  expect(state.writes[0].body).toMatchObject({ status: "Approved", expectedAllocation: { paidDays: 0, unpaidDays: 1 } });
});
