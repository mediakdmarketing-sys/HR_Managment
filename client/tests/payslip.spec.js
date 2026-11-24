import { rowAction } from "./support/rowAction.js";
import fs from "node:fs";
import { test, expect } from "@playwright/test";

// The payslip preview, its PDF and printed pages, Share and Close, against a fake API. All data is
// made up; nothing is sent anywhere.

const LOGO = fs.readFileSync(new URL("../public/kd-logo-mark.png", import.meta.url)).toString("base64");
const COMPANY = "Fictional Company (Private) Limited";
const many = (count, build) => Array.from({ length: count }, (_, index) => build(String(index + 1).padStart(2, "0")));

const record = (n) => ({
  period: "2026-11", payslipNumber: `PS-2026-11-00${n}`, fullDays: 20, halfDays: 2, laggingHours: 3, fullDayRate: 1000, halfDayRate: 500, laggingHourRate: 100,
  increment: 2500, total: 23200, currency: "LKR", legacyCurrency: "LKR", paymentStatus: "Unpaid",
  workbookBreakdown: { currency: "LKR", basicSalary: 80000, allowance: 10000, incentive: 5000, grossSalary: 90000, noPayLeaveDays: 1, noPayLeaveDeduction: 3636.36, missingLeadsHours: 2, missingLeadsDeduction: 909.09, netPay: 85454.55 },
});
const employees = many(14, (n) => ({
  id: `EMP9${n}`, name: `Fictional Employee ${n}`, email: `fictional${n}@example.test`, phone: "0000000000", department: "Operations", designation: "Analyst",
  countryCode: "LK", countryOfEmployment: "Sri Lanka", payslipNumber: `PS-2026-11-00${n}`, record: record(n),
  attendanceSummary: { daysPresent: 22, totalHoursSource: "176:00", worked: "160:00", breakSource: "11:00", idle: "05:00", flaggedDays: 1, fullDays: 20, halfDays: 2, otherDays: 0, otherHoursSource: "00:00", daysWithoutRate: 0, synced: true },
}));

const install = async (page) => {
  const state = { errors: [], writes: [] };
  page.on("pageerror", (error) => state.errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error" && !/Failed to load resource|ERR_FAILED/.test(message.text())) state.errors.push(message.text()); });
  await page.addInitScript(() => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
    // Stands in for the device's share menu.
    window.__shared = [];
    window.__shareMode = "ok";
    navigator.canShare = (data) => window.__shareMode !== "unsupported" && Boolean(data.files?.length);
    navigator.share = async (data) => {
      if (window.__shareMode === "closed") throw new DOMException("closed", "AbortError");
      const [file] = data.files;
      window.__shared.push({ name: file.name, type: file.type, size: file.size, keys: Object.keys(data).sort() });
    };
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["xhr", "fetch"].includes(request.resourceType()) || url.pathname.startsWith("/src/") || url.pathname.startsWith("/node_modules/") || url.pathname.startsWith("/@")) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const at = url.pathname.replace(/^\/api/, "");
    if (request.method() !== "GET") state.writes.push(`${request.method()} ${at}`);
    const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
    if (at === "/payroll") return json({ employees });
    if (at === "/templates/letterhead") return json({ company: { name: COMPANY, address: "1 Fictional Road, Example Town", phone: "000 000 0000", email: "hello@example.test" }, logo: { mime: "image/png", data: LOGO }, signature: null, appearance: {} });
    return json([]);
  });
  return state;
};

const pages = (buffer) => (buffer.toString("latin1").match(/\/Type\s*\/Page(?![a-zA-Z])/g) || []).length;
const keep = (testInfo, name) => (process.env.PAYSLIP_OUT ? `${process.env.PAYSLIP_OUT}/${name}` : testInfo.outputPath(name));

const openFirst = async (page) => {
  await (await rowAction(page, "View & print")).click();
  const dialog = page.getByRole("dialog", { name: "Payslip preview" });
  await expect(dialog.getByText(COMPANY)).toBeVisible();
  return dialog;
};

for (const [label, viewport] of [["short desktop", { width: 1280, height: 560 }], ["tablet", { width: 768, height: 1024 }], ["phone", { width: 375, height: 667 }]]) {
  test(`${label}: the preview starts at the top of the payslip, with every action on screen`, async ({ page }, testInfo) => {
    test.setTimeout(90000); // the first PDF of a run is slow to build on a small computer
    await page.setViewportSize(viewport);
    const state = await install(page);
    await page.goto("/payslip");
    const dialog = await openFirst(page);
    const start = await dialog.locator(".ps-sheet").evaluate((sheet) => ({ scrolled: sheet.parentElement.scrollTop, gap: sheet.getBoundingClientRect().top - sheet.parentElement.getBoundingClientRect().top }));
    expect(start.scrolled).toBe(0);
    expect(start.gap).toBeGreaterThanOrEqual(0);
    await expect(dialog.getByText(COMPANY)).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole("img", { name: COMPANY })).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole("heading", { name: "Payslip", exact: true })).toBeInViewport({ ratio: 1 });
    for (const name of ["Download PDF", "Share", "Print payslip"]) await expect(dialog.getByRole("button", { name })).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByTestId("payslip-close")).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: keep(testInfo, `preview-${label.replace(" ", "-")}.png`) });
    // The end of the payslip is reachable too.
    await dialog.getByText("This is a computer-generated payslip").scrollIntoViewIfNeeded();
    await expect(dialog.getByText("This is a computer-generated payslip")).toBeInViewport();
    expect(state.errors).toEqual([]);
  });
}

test("the PDF, the print window and printing the app each give one complete A4 page", async ({ page }, testInfo) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 1280, height: 720 });
  const state = await install(page);
  await page.goto("/payslip");
  const dialog = await openFirst(page);

  const downloading = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Download PDF" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^Payslip-PS-2026-11-0001-\d{4}-\d{2}\.pdf$/);
  await download.saveAs(keep(testInfo, "download.pdf"));
  expect(pages(fs.readFileSync(keep(testInfo, "download.pdf")))).toBe(1);
  await expect(page.getByText("Payslip downloaded successfully.")).toBeVisible();

  // Installed Chrome really starts printing on window.print(), which blocks popup.pdf(): count the call instead.
  await page.context().addInitScript(() => { window.print = () => { window.printCalls = (window.printCalls || 0) + 1; }; });
  const opening = page.waitForEvent("popup");
  await dialog.getByRole("button", { name: "Print payslip" }).click();
  const popup = await opening;
  await popup.locator(".ps-head").waitFor();
  await expect.poll(() => popup.evaluate(() => window.printCalls)).toBe(1);
  await popup.emulateMedia({ media: "print" });
  await popup.setViewportSize({ width: 703, height: 1032 });
  expect(await popup.locator(".ps-head").evaluate((node) => node.getBoundingClientRect().top)).toBeGreaterThanOrEqual(0);
  const printed = await popup.pdf({ path: keep(testInfo, "print-window.pdf"), preferCSSPageSize: true, printBackground: true });
  expect(pages(printed)).toBe(1);
  await popup.close();

  await page.emulateMedia({ media: "print" });
  await expect(page.locator("#root")).toBeHidden();
  const own = await page.pdf({ path: keep(testInfo, "print-app.pdf"), preferCSSPageSize: true, printBackground: true });
  expect(pages(own)).toBe(1);
  expect(state.errors).toEqual([]);
});

test("Share passes only the PDF file; without sharing it downloads; no link is created", async ({ page }) => {
  const state = await install(page);
  await page.goto("/payslip");
  const dialog = await openFirst(page);
  const share = dialog.getByRole("button", { name: "Share" });
  await expect(share).toBeEnabled({ timeout: 20000 });
  await share.click();
  await expect.poll(() => page.evaluate(() => window.__shared.length)).toBe(1);
  const [shared] = await page.evaluate(() => window.__shared);
  expect(shared.type).toBe("application/pdf");
  expect(shared.name).toMatch(/^Payslip-PS-2026-11-0001-/);
  expect(shared.size).toBeGreaterThan(1000);
  expect(shared.keys).toEqual(["files", "title"]);

  let downloads = 0;
  page.on("download", () => { downloads += 1; });
  await page.evaluate(() => { window.__shareMode = "closed"; });
  await share.click();
  await page.waitForTimeout(500);
  expect(downloads, "closing the share menu does nothing").toBe(0);

  await page.evaluate(() => { window.__shareMode = "unsupported"; });
  const downloading = page.waitForEvent("download");
  await share.click();
  await downloading;
  await expect(page.getByText("This browser can't share files, so the payslip was downloaded.")).toBeVisible();
  expect(state.writes).toEqual([]);
  expect(state.errors).toEqual([]);
});

test("Close and Escape return to the same search and page of the payroll list", async ({ page }) => {
  const state = await install(page);
  await page.goto("/payslip");
  const search = page.getByPlaceholder("Search by name, email or ID...");
  const range = page.getByTestId("page-range").first();
  await search.fill("Fictional");
  await page.getByRole("button", { name: "Next", exact: true }).first().click();
  await expect(range).toHaveText("Showing 11–14 of 14 employees");
  let dialog = await openFirst(page);
  await expect(dialog.getByText("Fictional Employee 11").first()).toBeVisible();
  await dialog.getByTestId("payslip-close").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(search).toHaveValue("Fictional");
  await expect(range).toHaveText("Showing 11–14 of 14 employees");
  await openFirst(page);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(range).toHaveText("Showing 11–14 of 14 employees");
  await expect(page).toHaveURL(/\/payslip$/);
  expect(state.writes).toEqual([]);
  expect(state.errors).toEqual([]);
});
