// F-09: the content security policy in firebase.json does not break the built app. The built
// files are served with the policy enforced, and the main screens, the PDF payslip and the print
// window must run without a single violation.
// Needs `npm run build` first (or CSP_DIST naming another build folder). API replies are made up; no request leaves this computer.
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { rowAction } from "./support/rowAction.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(process.env.CSP_DIST || path.join(here, "../dist"));
const hosting = JSON.parse(readFileSync(path.resolve(here, "../../firebase.json"), "utf8")).hosting;
const headers = Object.fromEntries(hosting.headers.find((entry) => entry.source === "**").headers.map(({ key, value }) => [key, value]));
const FULL_POLICY = headers["Content-Security-Policy"];
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff2": "font/woff2", ".wasm": "application/wasm", ".json": "application/json" };
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

let server;
let base;
test.beforeAll(async () => {
  expect(existsSync(path.join(dist, "index.html")), "run npm run build first").toBe(true);
  server = createServer((request, response) => {
    const wanted = path.join(dist, decodeURIComponent(new URL(request.url, "http://x").pathname));
    const file = wanted.startsWith(dist) && path.extname(wanted) && existsSync(wanted) ? wanted : path.join(dist, "index.html");
    response.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream", "Content-Security-Policy": FULL_POLICY });
    response.end(readFileSync(file));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.afterAll(() => new Promise((resolve) => server.close(resolve)));

const employee = { id: "EMP901", name: "Fictional Person", email: "fictional@example.test", phone: "0770000000", department: "Operations", designation: "Analyst", status: "Active", countryCode: "LK" };
const record = { period: new Date().toISOString().slice(0, 7), payslipNumber: "PS-TEST-1", fullDays: 20, halfDays: 0, laggingHours: 0, fullDayRate: 1000, halfDayRate: 500, laggingHourRate: 0, increment: 0, currency: "LKR", paymentStatus: "Unpaid" };

const prepare = async (context, page, violations) => {
  await context.exposeBinding("__violation", (_source, detail) => violations.push(detail));
  await context.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => window.__violation(`${event.violatedDirective} ${event.blockedURI}`));
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  });
  // Anything outside this test server is answered here.
  await context.route((url) => !url.href.startsWith(base), (route) => route.fulfill({ status: 200, contentType: "image/png", body: PIXEL }));
  await context.route(`${base}/api/**`, (route) => {
    const at = new URL(route.request().url()).pathname.replace(/^\/api/, "");
    const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
    if (at === "/templates/letterhead") return json({ company: { name: "Example Co", address: "1 Test Road", phone: "000", email: "hello@example.test" }, logo: { mime: "image/png", data: PIXEL.toString("base64") }, signature: null, appearance: {} });
    if (at === "/payroll") return json({ employees: [{ ...employee, record }] });
    return json([]);
  });
};

test("the main screens run under the full policy", async ({ page, context }) => {
  const violations = [];
  await prepare(context, page, violations);
  for (const route of ["/", "/login", "/forgot-password", "/reset-password?mode=resetPassword&oobCode=test", "/dashboard", "/employees", "/attendance", "/leave", "/payslip", "/expense-tracker", "/templates", "/recruitment", "/notifications", "/settings", "/profile", "/performance", "/work-reports", "/report-upload#t=test", "/recruitment/conversations/mailboxes"]) {
    await page.goto(`${base}${route}`);
    await expect(page.locator("#root")).not.toBeEmpty();
    await page.waitForLoadState("networkidle");
  }
  expect(violations).toEqual([]);
});

test("the payslip PDF and print window run under the full policy", async ({ page, context }) => {
  test.setTimeout(120_000); // the first PDF of a run is slow to build
  const violations = [];
  await prepare(context, page, violations);
  await page.goto(`${base}/payslip`);
  await (await rowAction(page, "View & print")).click();
  const downloading = page.waitForEvent("download", { timeout: 60000 });
  await page.getByRole("button", { name: "Download PDF" }).click();
  expect((await downloading).suggestedFilename()).toMatch(/\.pdf$/);
  const opened = context.waitForEvent("page");
  await page.getByRole("button", { name: "Print payslip" }).click();
  const popup = await opened;
  await popup.waitForLoadState();
  await page.waitForTimeout(1000);
  expect(violations).toEqual([]);
});

test("the policy that is enforced restricts scripts and connections", () => {
  for (const part of ["default-src 'self'", "script-src 'self'", "connect-src 'self'", "object-src 'none'", "frame-ancestors 'none'"]) {
    expect(FULL_POLICY).toContain(part);
  }
  expect(FULL_POLICY).not.toContain("'unsafe-eval'");
});

// Proves the two tests above would notice a violation, and that the policy does its job.
test("an injected inline script is blocked and reported", async ({ page, context }) => {
  const violations = [];
  await prepare(context, page, violations);
  await page.goto(`${base}/login`);
  await page.evaluate(() => {
    const script = document.createElement("script");
    script.textContent = "window.__injected = true";
    document.head.appendChild(script);
  });
  await expect.poll(() => violations.join(" ")).toContain("script-src");
  expect(await page.evaluate(() => window.__injected === true)).toBe(false);
});
