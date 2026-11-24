import { test, expect } from "@playwright/test";

// The employee leave page and HR's link controls. The API is a fake; nobody is emailed and no data is real.
const TOKEN = "t".repeat(43);
const reply = (route, data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(status < 400 ? { success: true, data } : data) });

const portal = async (page) => {
  const state = { posts: [], requests: [], expired: false };
  await page.route("**/api/leave-portal/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace("/api/leave-portal", "");
    const body = route.request().method() === "POST" ? route.request().postDataJSON() : null;
    if (body) state.posts.push({ path, body, session: route.request().headers()["x-leave-session"] });
    if (path === "/request-code") return reply(route, { message: "If this link is valid, a code has been sent to the company email address on record." });
    if (path === "/verify") return body.code === "123456" ? reply(route, { session: "s".repeat(43) }) : reply(route, { message: "The code is not valid or has expired. Ask for a new code." }, 401);
    if (state.expired) return reply(route, { code: "SESSION_ENDED", message: "Your session has ended. Open the link from your email and verify again." }, 401);
    if (path === "/me") return reply(route, { name: "Nila Fictional", today: "2027-03-01", types: [{ id: "personal", name: "Personal Leave", description: "Always unpaid." }, { id: "cultural", name: "Cultural holiday", description: "Two paid days a year." }], requests: state.requests });
    state.requests.push({ leaveNumber: "LV-0001", type: body.type, startDate: body.startDate, endDate: body.endDate, days: 2, status: "Pending" });
    return reply(route, { leaveNumber: "LV-0001", status: "Pending" }, 201);
  });
  return state;
};

for (const [label, viewport] of [["desktop", { width: 1366, height: 900 }], ["phone", { width: 390, height: 844 }]]) {
  test(`an employee verifies with a code and requests leave (${label})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const state = await portal(page);
    await page.goto(`/leave-request#t=${TOKEN}`);
    await page.getByRole("button", { name: "Email me a code" }).click();
    await page.getByLabel("6-digit code").fill("000000");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("alert")).toContainText("not valid or has expired");
    await page.getByLabel("6-digit code").fill("123456");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByTestId("leave-request")).toContainText("Nila Fictional");
    await expect(page.getByTestId("leave-request")).not.toContainText(/salary|payroll/i);
    await expect(page.getByLabel("Type of leave").locator("option")).toHaveCount(2);
    await expect(page.getByLabel("First day")).toHaveAttribute("min", "2027-03-02");
    await page.getByLabel("First day").fill("2027-03-10");
    await page.getByLabel("Last day").fill("2027-03-11");
    await page.getByLabel("Reason").fill("Fictional family matter");
    await page.getByRole("button", { name: "Send request" }).click();
    await expect(page.getByTestId("my-leave")).toContainText("Pending");
    expect(state.posts.at(-1)).toMatchObject({ path: "/requests", session: "s".repeat(43), body: { type: "Personal Leave", startDate: "2027-03-10" } });
    expect(state.posts.at(-1).body.employeeId).toBeUndefined();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    state.expired = true;
    await page.reload();
    await expect(page.getByRole("alert")).toContainText("session has ended");
    await expect(page.getByRole("button", { name: "Email me a code" })).toBeVisible();
  });
}

test("without a link the page asks for nothing", async ({ page }) => {
  await portal(page);
  await page.goto("/leave-request");
  await expect(page.getByTestId("leave-request")).toContainText("Open this page from the link");
  await expect(page.getByRole("button")).toHaveCount(0);
});

test("HR creates, regenerates and revokes a leave link from the employee page", async ({ page }) => {
  const calls = [];
  let status = "none";
  await page.addInitScript(() => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["xhr", "fetch"].includes(request.resourceType())) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    if (url.pathname.startsWith("/api/leaves/portal-links/")) {
      if (request.method() === "POST") {
        calls.push(url.pathname.replace("/api/leaves/portal-links/", ""));
        status = url.pathname.endsWith("/revoke") ? "revoked" : "active";
      }
      return reply(route, { status, eligible: true, reason: "", email: "nila@example.test", createdAt: status === "none" ? "" : "2027-03-01T10:00:00Z", history: [], emailed: true, ...(request.method() === "POST" && !url.pathname.endsWith("/revoke") ? { message: "The leave link was emailed." } : {}) });
    }
    if (url.pathname === "/api/users/EX-1") return reply(route, { id: "EX-1", name: "Nila Fictional", email: "nila@example.test", role: "Employee", status: "Active", department: "Design" });
    return reply(route, []);
  });
  await page.goto("/employees/EX-1");
  const section = page.getByTestId("leave-link");
  await expect(section.getByTestId("leave-link-status")).toHaveText("No link", { timeout: 25000 });
  await section.getByRole("button", { name: "Create Leave Link" }).click();
  await expect(section.getByTestId("leave-link-status")).toHaveText("Active");
  await section.getByRole("button", { name: "Regenerate and Send" }).click();
  await section.getByRole("button", { name: "Revoke Link" }).click();
  await expect(section.getByTestId("leave-link-status")).toHaveText("Revoked");
  expect(calls).toEqual(["EX-1", "EX-1/regenerate", "EX-1/revoke"]);
});

const signInHr = (page) => page.addInitScript(() => {
  localStorage.setItem("token", "playwright-fake-token");
  localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
  localStorage.setItem("sessionStartedAt", String(Date.now()));
});
// Every request to any API is answered here; nothing reaches a server.
const fakeApi = (page, handle) => page.route("**/*", async (route) => {
  if (!["xhr", "fetch"].includes(route.request().resourceType())) return route.continue();
  const url = new URL(route.request().url());
  if (url.host !== "localhost:5000") return route.abort();
  return handle(route, url.pathname, route.request().method());
});
const person = (employeeId, name, status, reason = "") => ({ employeeId, name, email: `${employeeId.toLowerCase()}@example.test`, status, eligible: !reason, reason, emailedAt: "" });

for (const [label, viewport] of [["desktop", { width: 1366, height: 900 }], ["phone", { width: 390, height: 844 }]]) {
  test(`HR generates leave links for every employee and sees each result (${label})`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await signInHr(page);
    const people = [["EX1", "Asha Active", ""], ["EX2", "Ben Archived", "Archived"], ["EX3", "Cara Inactive", "Inactive"], ["EX4", "Dev Leaver", "Last Working Date Passed"], ["EX5", "Eli Bounce", ""]];
    let generated = false;
    let posts = 0;
    await fakeApi(page, (route, path, method) => {
      if (path === "/api/leaves/portal-links/bulk" && method === "POST") {
        generated = true;
        posts += 1;
        const rows = people.map(([employeeId, name, reason]) => ({ employeeId, name, reason, ...(employeeId === "EX5" ? { outcome: "failed", message: "The link was made but the email could not be sent." } : reason ? { outcome: "made", message: `The link was made but not emailed: ${reason}.` } : { outcome: "sent", message: "The leave link was emailed." }) }));
        return reply(route, { total: 5, sent: 1, made: 3, skipped: 0, failed: 1, rows });
      }
      if (path === "/api/leaves/portal-links") return reply(route, people.map(([id, name, reason]) => person(id, name, !generated ? "none" : reason ? "disabled" : id === "EX5" ? "unsent" : "active", reason)));
      return reply(route, []);
    });
    await page.goto("/leave?tab=links");
    const panel = page.getByTestId("leave-links");
    await expect(panel.getByTestId("leave-link-row")).toHaveCount(5, { timeout: 25000 });
    await expect(panel.getByText("Blocked: Archived")).toBeVisible();
    await expect(panel.getByText("Blocked: Inactive")).toBeVisible();
    await expect(panel.getByText("Blocked: Last Working Date Passed")).toBeVisible();

    await panel.getByRole("button", { name: "Generate links for all employees" }).click();
    const dialog = page.getByRole("alertdialog").or(page.getByRole("dialog"));
    await expect(dialog).toContainText("including inactive and archived");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    expect(posts).toBe(0);

    await panel.getByRole("button", { name: "Generate links for all employees" }).click();
    await dialog.getByRole("button", { name: "Generate and send" }).click();
    await expect(panel.getByTestId("leave-links-summary")).toContainText("1 emailed, 3 made but not emailed, 0 skipped, 1 failed");
    await expect(panel.getByTestId("leave-link-row").filter({ hasText: "Eli Bounce" })).toContainText("Made, not sent");
    await expect(panel.getByTestId("leave-link-row").filter({ hasText: "Ben Archived" })).toContainText("Made, not emailed");
    expect(posts).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`leave-links-${label}.png`), fullPage: true });
  });
}

for (const reason of ["Archived", "Inactive", "Last Working Date Passed"]) {
  test(`the employee page shows why access is blocked: ${reason}`, async ({ page }, testInfo) => {
    await signInHr(page);
    await fakeApi(page, (route, path) => {
      if (path === "/api/leaves/portal-links/EX-1") return reply(route, { status: "disabled", eligible: false, reason, email: "nila@example.test", createdAt: "2027-03-01T10:00:00Z", history: [] });
      if (path === "/api/users/EX-1") return reply(route, { id: "EX-1", name: "Nila Fictional", email: "nila@example.test", role: "Employee", status: "Active", department: "Design" });
      return reply(route, []);
    });
    await page.goto("/employees/EX-1");
    const section = page.getByTestId("leave-link");
    await expect(section.getByTestId("leave-link-status")).toHaveText(`Disabled: ${reason}`, { timeout: 25000 });
    await expect(section.getByTestId("leave-access")).toHaveText(`Portal access: blocked (${reason})`);
    await expect(section.getByRole("button", { name: "Regenerate and Send" })).toBeDisabled();
    await expect(section.getByRole("button", { name: "Revoke Link" })).toBeEnabled();
    await section.screenshot({ path: testInfo.outputPath("section.png") });
  });
}

test("the leave page does not allow dates after the last working date", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const sent = [];
  let lastWorkingDate = "2027-03-20";
  await page.addInitScript(() => sessionStorage.setItem("leaveSession", "s".repeat(43)));
  await fakeApi(page, (route, path, method) => {
    if (method === "POST") sent.push(path);
    return reply(route, { name: "Nila Fictional", today: "2027-03-01", lastWorkingDate, types: [{ id: "personal", name: "Personal Leave", description: "Always unpaid." }], requests: [] });
  });
  await page.goto("/leave-request");
  await expect(page.getByTestId("last-working-date")).toContainText("20 Mar 2027", { timeout: 25000 });
  await expect(page.getByLabel("First day")).toHaveAttribute("max", "2027-03-20");
  await page.getByLabel("First day").fill("2027-03-25");
  await page.getByLabel("Last day").fill("2027-03-26");
  await page.getByLabel("Reason").fill("Fictional");
  await page.getByRole("button", { name: "Send request" }).click();
  expect(await page.getByLabel("First day").evaluate((input) => input.validity.rangeOverflow)).toBe(true);
  expect(sent).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath("last-working-date.png"), fullPage: true });
  lastWorkingDate = "2027-03-01";
  await page.reload();
  await expect(page.getByTestId("last-working-date")).toContainText("No further leave can be requested");
  await expect(page.getByRole("button", { name: "Send request" })).toBeDisabled();
});
