// Shared helpers for the full-application QA audit. Every test is declared with tc(): the test's
// ID, module, role, steps and expected result travel with it into the JSON report, from which the
// tracker workbook is built, so the tracker can only show what a test really did.
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { test, expect } from "@playwright/test";

export { expect };
export const PASSWORD = "QA-pass-12345";
// The ports are the defaults; QA_API_PORT, QA_RESET_PORT and the Firebase emulator host variables move them
// when something else (for example a developer's own isolated session) already uses the defaults.
export const API = `http://localhost:${process.env.QA_API_PORT || "5055"}/api`;
// QA_EVIDENCE_DIR lets a separate run (for example the departments run) keep its screenshots in its own folder.
export const EVIDENCE_DIR = process.env.QA_EVIDENCE_DIR ? path.resolve(process.env.QA_EVIDENCE_DIR) : path.resolve(import.meta.dirname, "../../QA_FULL_AUDIT_EVIDENCE_2026-12-22");
fs.mkdirSync(EVIDENCE_DIR, { recursive: true });

export const VIEWPORTS = {
  Desktop: { width: 1440, height: 900 },
  Tablet: { width: 820, height: 1180 },
  Mobile: { width: 390, height: 844 },
};

/** Declares one executed test case. `fn` receives { page, browser, note, shot }. */
export const tc = (id, meta, fn) => {
  test(`${id} | ${meta.feature}: ${meta.scenario}`, async ({ page, browser }, testInfo) => {
    testInfo.annotations.push({ type: "meta", description: JSON.stringify({ id, ...meta }) });
    const ctx = {
      page,
      browser,
      note: (text) => testInfo.annotations.push({ type: "actual", description: String(text).slice(0, 1500) }),
      shot: async (target, name, options = {}) => {
        const file = `${id}-${name}.png`.replace(/[^A-Za-z0-9._-]/g, "_");
        await target.screenshot({ path: path.join(EVIDENCE_DIR, file), ...options });
        testInfo.annotations.push({ type: "evidence", description: `${path.basename(EVIDENCE_DIR)}/${file}` });
        return file;
      },
    };
    await fn(ctx);
  });
};

/** A case that was not executed, with the plain reason. kind: "Not Run" | "Blocked". */
tc.skip = (id, meta, reason, kind = "Not Run") => {
  // eslint-disable-next-line no-empty-pattern -- Playwright requires the fixtures argument to be destructured
  test(`${id} | ${meta.feature}: ${meta.scenario}`, async ({}, testInfo) => {
    testInfo.annotations.push({ type: "meta", description: JSON.stringify({ id, ...meta }) });
    testInfo.annotations.push({ type: /^blocked$/i.test(kind) ? "blocked" : "notrun", description: reason });
    test.skip(true, reason);
  });
};

export const resetData = async () => {
  tokens.clear();
  const reply = await fetch(`http://127.0.0.1:${process.env.QA_RESET_PORT || "5056"}/reset`, { method: "POST" });
  if (!reply.ok) throw new Error(`reset failed: ${reply.status}`);
};

const tokens = new Map();
export const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || "127.0.0.1:9099";
const AUTH = `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`;
export const idTokenFor = async (email, password = PASSWORD) => {
  const reply = await (await fetch(AUTH, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password, returnSecureToken: true }) })).json();
  return reply.idToken;
};
/** The application's token for an HR account (as the browser would hold it). */
export const tokenFor = async (email) => {
  if (tokens.has(email)) return tokens.get(email);
  const idToken = await idTokenFor(email);
  const reply = await fetch(`${API}/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ idToken }) });
  const body = await reply.json();
  if (!reply.ok) throw new Error(`${email} cannot sign in: ${reply.status} ${body.message}`);
  tokens.set(email, body.data.token);
  return body.data.token;
};
export const api = async (token, method, route, body) => {
  const reply = await fetch(`${API}${route}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  let json = null;
  try { json = await reply.json(); } catch { /* not JSON */ }
  return { status: reply.status, json, data: json?.data };
};
export const hrApi = async (method, route, body) => api(await tokenFor("hana@example.test"), method, route, body);

export const signIn = async (page, email = "hana@example.test", password = PASSWORD) => {
  await page.goto("/login");
  await page.getByPlaceholder("Email Address").fill(email);
  await page.getByPlaceholder("Password").fill(password);
  await page.getByRole("button", { name: "Login", exact: true }).click();
};
export const signInAs = async (page, email = "hana@example.test") => {
  await signIn(page, email);
  await expect(page).toHaveURL(/dashboard/, { timeout: 30000 });
};

/** Collects what a page does wrong while it is used. */
export const watch = (page) => {
  const seen = { errors: [], failed: [], pageErrors: [] };
  page.on("console", (message) => { if (message.type() === "error") seen.errors.push(message.text().slice(0, 200)); });
  page.on("pageerror", (error) => seen.pageErrors.push(String(error.message).slice(0, 200)));
  page.on("response", (response) => {
    if (response.status() >= 400 && !/\/api\/auth\/login|identitytoolkit/.test(response.url())) seen.failed.push(`${response.status()} ${response.request().method()} ${response.url().replace(/^https?:\/\/[^/]+/, "")}`);
  });
  page.on("requestfailed", (request) => { if (!/ERR_ABORTED/.test(request.failure()?.errorText || "") && !/\/api\/.*\/stream|favicon/.test(request.url())) seen.failed.push(`FAILED ${request.method()} ${request.url().replace(/^https?:\/\/[^/]+/, "")}`); });
  return seen;
};

/** A valid employee for the API (the same fields the Add employee form sends). */
export const employeeBody = (n, extra = {}) => ({
  name: `QA Person ${n}`, email: `qa.person${n}@example.test`, phone: "+94771234567", role: "Employee", department: "SEO", status: "Active",
  countryCode: "LK", designation: "Analyst", joiningDate: "2026-02-02", address: "1 Test Road", city: "Colombo", country: "Sri Lanka", postalCode: "00100",
  bankName: "People's Bank", accountHolderName: `QA Person ${n}`, accountNumber: "1234567890",
  joiningDateSource: { type: "offer_letter", reference: `Offer QA-${n}`, documentDate: "2026-01-02" }, ...extra,
});
export const addEmployee = async (n, extra) => {
  const reply = await hrApi("POST", "/users", employeeBody(n, extra));
  if (reply.status !== 201) throw new Error(`could not add employee ${n}: ${reply.status} ${JSON.stringify(reply.json)}`);
  return reply.data;
};
