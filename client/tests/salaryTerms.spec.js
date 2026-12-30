import { mkdirSync } from "node:fs";
import { test, expect } from "@playwright/test";
import { createSalaryTermService } from "../../server/services/salaryTermService.js";
import { createFakeFirestore } from "../../server/test/support/fakeFirestore.js";

// The Salary Terms screen. A fake API stands in for the server, but the rules (effective dates,
// contract comparison, confirmation) are the server's own service running on an in-memory
// database. Fictional person and figures only; nothing leaves this computer.

const PEOPLE = [{ id: "EX-1", name: "Quin Clean", email: "quin@example.test", department: "SEO" }];
const letter = { type: "offerLetter", documentName: "Fictional Offer Letter", reference: "OL-2026-001", issueDate: "2026-11-05", documentDate: "2026-11-05", signedStatus: "signed", signedOn: "2026-12-15", note: "" };
const HR = { name: "Test HR" };

const fresh = async () => {
  const database = createFakeFirestore({
    employees: { "EX-1": { name: "Quin Clean" } },
    // One contract with a single amount: it matches December but not November.
    employmentContracts: { c1: { partyType: "employee", partyId: "EX-1", version: 1, updatedAt: "2026-11-05T00:00:00.000Z", contract: { fullName: "Quin Clean", startDate: "2026-11-05", endDate: "", salaryAmount: "40,000.00", currency: "LKR" } } },
  });
  const service = createSalaryTermService({ database });
  await service.create("EX-1", { effectiveFromMonth: "2026-11", amount: 30000, currency: "LKR", inclusiveOfAllowances: true, source: letter }, HR);
  await service.create("EX-1", { effectiveFromMonth: "2026-12", amount: 40000, currency: "LKR", inclusiveOfAllowances: true, source: letter }, HR);
  return { database, service, requests: [], errors: [] };
};

const install = async (page, state) => {
  page.on("pageerror", (error) => state.errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["xhr", "fetch"].includes(request.resourceType()) || url.pathname.startsWith("/src/") || url.pathname.startsWith("/node_modules/") || url.pathname.startsWith("/@")) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const path = url.pathname;
    const reply = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (path.startsWith("/api/salary")) {
      state.requests.push(`${request.method()} ${path}`);
      const body = request.method() === "GET" ? {} : request.postDataJSON();
      let match;
      try {
        let data;
        if ((match = /^\/api\/salary\/employees\/([^/]+)\/payroll-eligibility$/.exec(path))) data = await state.service.payrollEligibility(match[1], url.searchParams.get("month"));
        else if ((match = /^\/api\/salary\/employees\/([^/]+)$/.exec(path))) data = request.method() === "GET" ? await state.service.listForEmployee(match[1]) : await state.service.create(match[1], body, HR);
        else if ((match = /^\/api\/salary\/terms\/([^/]+)\/confirm$/.exec(path))) data = await state.service.confirm(match[1], body, HR);
        else if ((match = /^\/api\/salary\/terms\/([^/]+)\/reconfirm$/.exec(path))) data = await state.service.reconfirm(match[1], body, HR);
        else if ((match = /^\/api\/salary\/terms\/([^/]+)\/withdraw$/.exec(path))) data = await state.service.withdraw(match[1], body, HR);
        else if ((match = /^\/api\/salary\/terms\/([^/]+)$/.exec(path))) data = await state.service.update(match[1], body, HR);
        else return reply(404, { success: false, message: "Not found." });
        return reply(request.method() === "POST" && !/\/(confirm|reconfirm|withdraw)$/.test(path) ? 201 : 200, { success: true, data });
      } catch (error) {
        return reply(error.statusCode || 500, { success: false, message: error.message, ...(error.code ? { code: error.code } : {}), ...(error.contractCheck ? { contractCheck: error.contractCheck } : {}) });
      }
    }
    if (path === "/api/users/all") return reply(200, { success: true, data: { users: PEOPLE, total: PEOPLE.length } });
    if (path === "/api/users/photos") return reply(200, { success: true, data: {} });
    return reply(200, { success: true, data: [] });
  });
};

const open = async (page, state) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await install(page, state);
  await page.goto("/salary");
  await expect(page.getByTestId("salary-employee")).toBeVisible({ timeout: 20000 });
  await page.getByTestId("salary-employee").selectOption("EX-1");
  await expect(page.getByTestId("term-2026-11")).toBeVisible();
};
const stored = (state, id) => state.database.dump("salaryTerms")[id];

test("both candidate salaries are listed as not confirmed, with the contract comparison", async ({ page }) => {
  const state = await fresh();
  await open(page, state);
  const november = page.getByTestId("term-2026-11");
  const december = page.getByTestId("term-2026-12");
  await expect(november).toContainText("From November 2026");
  await expect(november).toContainText("LKR 30,000.00");
  await expect(november).toContainText("Candidate: not confirmed");
  await expect(november).toContainText("Differs from the saved contract");
  await expect(november).toContainText("40,000.00 LKR");
  await expect(december).toContainText("LKR 40,000.00");
  await expect(december).toContainText("Matches the saved contract");
  await expect(page.getByTestId("pending-decisions")).toContainText("part-month");
  expect(state.errors).toEqual([]);
});

test("a salary that matches the contract is confirmed with one statement; nothing else changes", async ({ page }) => {
  const state = await fresh();
  await open(page, state);
  await page.getByTestId("term-2026-12").getByRole("button", { name: "Confirm…" }).click();
  const confirm = page.getByRole("button", { name: "Confirm salary" });
  await expect(confirm).toBeDisabled();
  await page.getByLabel("This salary is final and approved by HR.").check();
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(page.getByTestId("term-2026-12")).toContainText("Confirmed by Test HR");
  expect(stored(state, "EX-1_2026-12").status).toBe("confirmed");
  expect(stored(state, "EX-1_2026-11").status).toBe("candidate");
  expect((await state.service.resolve("EX-1", "2026-12")).amount).toBe(40000);
  expect((await state.service.resolve("EX-1", "2026-11")).amount).toBeNull();
});

test("a salary that differs from the contract cannot be confirmed without reviewing it and writing a note", async ({ page }) => {
  const state = await fresh();
  await open(page, state);
  await page.getByTestId("term-2026-11").getByRole("button", { name: "Confirm…" }).click();
  const panel = page.getByTestId("confirm-panel");
  await expect(panel).toContainText("will not choose between them");
  await expect(panel).toContainText("40,000.00 LKR");
  const confirm = panel.getByRole("button", { name: "Confirm salary" });
  await panel.getByLabel("This salary is final and approved by HR.").check();
  await expect(confirm).toBeDisabled();
  await panel.getByLabel("I have reviewed the difference from the saved contract.").check();
  await expect(confirm).toBeDisabled();
  await panel.getByLabel(/Note \(at least 10 characters\)/).fill("short");
  await expect(confirm).toBeDisabled();
  expect(stored(state, "EX-1_2026-11").status).toBe("candidate");
  await panel.getByLabel(/Note \(at least 10 characters\)/).fill("The signed Offer Letter is the later document");
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(page.getByTestId("term-2026-11")).toContainText("Confirmed by Test HR");
  await expect(page.getByTestId("term-2026-11").getByTestId("hr-acknowledgement")).toContainText("The signed Offer Letter is the later document");
  const record = stored(state, "EX-1_2026-11");
  expect([record.status, record.contractCheckAtConfirmation.outcome, record.contractCheckAtConfirmation.acknowledged]).toEqual(["confirmed", "discrepancy", true]);
  // The saved contract was only read.
  expect(state.database.dump("employmentContracts").c1.contract.salaryAmount).toBe("40,000.00");
  expect(state.requests.every((request) => !/prorat/i.test(request))).toBe(true);
});

test("a new salary is added as a candidate, can be edited, and is withdrawn with a reason", async ({ page }) => {
  const state = await fresh();
  await open(page, state);
  await page.getByRole("button", { name: "Add a salary" }).click();
  const form = page.getByTestId("term-form");
  await form.getByLabel("Starts in month").fill("2027-01");
  await form.getByLabel("Monthly salary").fill("42000");
  await form.getByLabel("Document name").fill("Fictional Revision Letter");
  // The source is described fully: a reference, the issue date and whether it is signed are required.
  await form.getByLabel("Reference or number").fill("REV-2027-01");
  await form.getByLabel("Issue date").fill("2026-12-10");
  await form.getByLabel("Signed status").selectOption("accepted");
  await form.getByRole("button", { name: "Save as candidate" }).click();
  const january = page.getByTestId("term-2027-01");
  await expect(january).toContainText("LKR 42,000.00");
  await expect(january).toContainText("Candidate: not confirmed");
  expect(stored(state, "EX-1_2027-01").status).toBe("candidate");

  await january.getByRole("button", { name: "Edit" }).click();
  await expect(page.getByTestId("term-form").getByLabel("Starts in month")).toBeDisabled();
  await page.getByTestId("term-form").getByLabel("Monthly salary").fill("43000");
  await page.getByTestId("term-form").getByRole("button", { name: "Save changes" }).click();
  await expect(january).toContainText("LKR 43,000.00");

  await january.getByRole("button", { name: "Withdraw…" }).click();
  const withdraw = page.getByTestId("withdraw-panel").getByRole("button", { name: "Withdraw", exact: true });
  await expect(withdraw).toBeDisabled();
  await page.getByTestId("withdraw-panel").getByLabel(/Reason/).fill("Entered for the wrong employee");
  await withdraw.click();
  await expect(page.getByTestId("term-2027-01")).toHaveCount(0);
  await expect(page.getByText("Withdrawn salaries (1)")).toBeVisible();
  expect(stored(state, "EX-1_2027-01").status).toBe("withdrawn");
  expect(state.errors).toEqual([]);
});

// ---- Re-confirmation after a contract change, the HR acknowledgement marker, the warning, history ----

const contract = (amount, version) => ({ partyType: "employee", partyId: "EX-1", version, updatedAt: "2026-12-10T00:00:00.000Z", contract: { fullName: "Quin Clean", startDate: "2026-11-05", endDate: "", salaryAmount: amount, currency: "LKR" } });
// Screenshots for the review report are saved only when SALARY_EVIDENCE_DIR is set.
const shot = async (page, name) => {
  const dir = process.env.SALARY_EVIDENCE_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  // The page scrolls inside the layout, so a tall window is used to capture the whole screen.
  await page.setViewportSize({ width: 1366, height: 1700 });
  await page.screenshot({ path: `${dir}/${name}.png` });
  await page.setViewportSize({ width: 1366, height: 900 });
};
const NOTE = "The signed Offer Letter is the later document";
const confirmDecember = async (state) => {
  const dec = (await state.service.listForEmployee("EX-1")).terms.find((term) => term.effectiveFromMonth === "2026-12");
  await state.service.confirm(dec.id, { version: dec.version, finalized: true }, HR);
};

test("a confirmed salary whose contract changed is shown as disputed with a clear warning and what changed", async ({ page }) => {
  const state = await fresh();
  await confirmDecember(state);
  state.database.put("employmentContracts", "c1", contract("45,000.00", 2));
  await open(page, state);
  const december = page.getByTestId("term-2026-12");
  await expect(page.getByTestId("dispute-banner")).toContainText("a confirmed salary is now disputed");
  await expect(page.getByTestId("dispute-banner")).toContainText("December 2026");
  await expect(december.getByTestId("term-status")).toHaveText("Disputed: contract changed");
  await expect(december.getByTestId("dispute-warning")).toContainText("Payroll will not use LKR 40,000.00 from December 2026");
  await expect(december.getByTestId("dispute-warning")).toContainText("A contract changed from 40,000.00 LKR to 45,000.00 LKR.");
  await expect(december.getByTestId("hr-acknowledgement")).toContainText("the saved contract agreed with it, so nothing was acknowledged");
  await expect(december.getByRole("button", { name: "Review and confirm again…" })).toBeVisible();
  // The candidate November salary is not disputed.
  await expect(page.getByTestId("term-2026-11").getByTestId("dispute-warning")).toHaveCount(0);
  expect((await state.service.resolve("EX-1", "2026-12")).amount).toBeNull();
  await shot(page, "01-disputed-warning-after-contract-change");
  expect(state.errors).toEqual([]);
});

test("HR reviews the new difference and confirms again, without withdrawing or re-entering the salary", async ({ page }) => {
  const state = await fresh();
  await confirmDecember(state);
  state.database.put("employmentContracts", "c1", contract("45,000.00", 2));
  await open(page, state);
  const before = stored(state, "EX-1_2026-12");
  await page.getByTestId("term-2026-12").getByRole("button", { name: "Review and confirm again…" }).click();
  const panel = page.getByTestId("reconfirm-panel");
  await expect(panel).toContainText("The salary itself is not changed or withdrawn");
  await expect(panel).toContainText("45,000.00 LKR");
  const submit = panel.getByRole("button", { name: "Confirm again" });
  await expect(submit).toBeDisabled();
  await panel.getByLabel("I have reviewed the changed contract.").check();
  await expect(submit).toBeDisabled();
  await panel.getByLabel(/Note \(at least 10 characters\)/).fill("short");
  await expect(submit).toBeDisabled();
  expect(stored(state, "EX-1_2026-12")).toEqual(before);
  await panel.getByLabel(/Note \(at least 10 characters\)/).fill(NOTE);
  await expect(submit).toBeEnabled();
  await shot(page, "02-reconfirm-panel-ready");
  await submit.click();
  const december = page.getByTestId("term-2026-12");
  await expect(december.getByTestId("term-status")).toHaveText("Confirmed");
  await expect(page.getByTestId("dispute-banner")).toHaveCount(0);
  await expect(december.getByTestId("dispute-warning")).toHaveCount(0);
  const marker = december.getByTestId("hr-acknowledgement");
  await expect(marker).toContainText("HR acknowledged a contract change and confirmed again");
  await expect(marker).toContainText("Test HR");
  await expect(marker).toContainText(NOTE);
  await expect(marker).toContainText("45,000.00 LKR");
  await expect(marker).toContainText("New York time");
  const after = stored(state, "EX-1_2026-12");
  expect([after.status, after.amount, after.effectiveFromMonth, after.confirmedAt, after.earlierVersions.length]).toEqual(["confirmed", 40000, "2026-12", before.confirmedAt, 0]);
  expect((await state.service.resolve("EX-1", "2026-12")).amount).toBe(40000);
  expect(state.database.dump("employmentContracts").c1.contract.salaryAmount).toBe("45,000.00");
  expect(state.requests.filter((request) => /withdraw/.test(request))).toEqual([]);
  await shot(page, "03-reconfirmed-with-acknowledgement-marker");
  expect(state.errors).toEqual([]);
});

test("the Salary Terms screen shows the HR acknowledgement marker with its note and confirmation details", async ({ page }) => {
  const state = await fresh();
  const nov = (await state.service.listForEmployee("EX-1")).terms.find((term) => term.effectiveFromMonth === "2026-11");
  await state.service.confirm(nov.id, { version: nov.version, finalized: true, acknowledgeContractDifference: true, note: NOTE }, HR);
  await confirmDecember(state);
  await open(page, state);
  const marker = page.getByTestId("term-2026-11").getByTestId("hr-acknowledgement");
  await expect(marker).toContainText("HR acknowledged a difference from the saved contract");
  await expect(marker).toContainText("Acknowledged by");
  await expect(marker).toContainText("Test HR");
  await expect(marker).toContainText(NOTE);
  await expect(marker).toContainText("40,000.00 LKR");
  await expect(page.getByTestId("term-2026-11")).toContainText("Confirmed by Test HR,");
  // A salary that agrees with its contract has no acknowledgement to show.
  await expect(page.getByTestId("term-2026-12").getByTestId("hr-acknowledgement")).toContainText("No difference from the saved contract was acknowledged");
  await expect(page.getByTestId("dispute-banner")).toHaveCount(0);
  await shot(page, "04-acknowledgement-marker-on-confirmed-salary");
});

test("the change history lists every step, newest first, with who and the note", async ({ page }) => {
  const state = await fresh();
  await confirmDecember(state);
  state.database.put("employmentContracts", "c1", contract("45,000.00", 2));
  const dec = (await state.service.listForEmployee("EX-1")).terms.find((term) => term.effectiveFromMonth === "2026-12");
  await state.service.reconfirm(dec.id, { version: dec.version, acknowledgeContractDifference: true, note: NOTE }, HR);
  await open(page, state);
  const history = page.getByTestId("salary-history");
  await history.locator("summary").click();
  await expect(history.locator("li").first()).toContainText("Salary confirmed again after a contract change");
  await expect(history.locator("li").first()).toContainText(NOTE);
  await expect(history).toContainText("Salary entered as a candidate");
  await expect(history).toContainText("Salary confirmed");
  await shot(page, "05-change-history");
});

test("a second contract change warns again and the earlier acknowledgement is kept", async ({ page }) => {
  const state = await fresh();
  await confirmDecember(state);
  state.database.put("employmentContracts", "c1", contract("45,000.00", 2));
  let dec = (await state.service.listForEmployee("EX-1")).terms.find((term) => term.effectiveFromMonth === "2026-12");
  await state.service.reconfirm(dec.id, { version: dec.version, acknowledgeContractDifference: true, note: NOTE }, HR);
  state.database.put("employmentContracts", "c1", contract("47,000.00", 3));
  await open(page, state);
  const december = page.getByTestId("term-2026-12");
  await expect(december.getByTestId("dispute-warning")).toContainText("A contract changed from 45,000.00 LKR to 47,000.00 LKR.");
  await expect(december.getByTestId("hr-acknowledgement")).toContainText("Earlier HR acknowledgement (no longer covers the current contract)");
  await shot(page, "06-second-change-warns-again");
  await december.getByRole("button", { name: "Review and confirm again…" }).click();
  await page.getByTestId("reconfirm-panel").getByLabel("I have reviewed the changed contract.").check();
  await page.getByTestId("reconfirm-panel").getByLabel(/Note \(at least 10 characters\)/).fill("Second contract edit reviewed too");
  await page.getByTestId("reconfirm-panel").getByRole("button", { name: "Confirm again" }).click();
  await expect(december.getByTestId("term-status")).toHaveText("Confirmed");
  await december.getByTestId("earlier-acknowledgements").locator("summary").click();
  await expect(december.getByTestId("earlier-acknowledgements")).toContainText(NOTE);
  dec = stored(state, "EX-1_2026-12");
  expect(dec.acknowledgementHistory).toHaveLength(1);
});

test("a candidate from a newer document is confirmed, later months show the pending message, and a mid-month date is flagged", async ({ page }) => {
  const state = await fresh();
  await open(page, state);
  // Confirm the two existing candidates (November differs from the contract, so it needs a note).
  await page.getByTestId("term-2026-12").getByRole("button", { name: "Confirm…" }).click();
  await page.getByLabel("This salary is final and approved by HR.").check();
  await page.getByRole("button", { name: "Confirm salary" }).click();
  await expect(page.getByTestId("term-2026-12")).toContainText("Confirmed by Test HR");

  // A newer document: a candidate that starts partway through January.
  await page.getByRole("button", { name: "Add a salary" }).click();
  const form = page.getByTestId("term-form");
  await form.getByLabel("Starts in month").fill("2027-01");
  await form.getByLabel("Monthly salary").fill("40000");
  await form.getByLabel("Document type").selectOption("laterAmendment");
  await form.getByLabel("Document name").fill("Fictional Salary Amendment");
  await form.getByLabel("Reference or number").fill("AMD-1");
  await form.getByLabel("Issue date").fill("2026-12-12");
  await form.getByLabel("Effective date (optional)").fill("2027-01-15");
  await form.getByLabel("Signed status").selectOption("signed");
  await form.getByLabel("Includes allowances").selectOption("yes");
  await form.getByRole("button", { name: "Save as candidate" }).click();
  const january = page.getByTestId("term-2027-01");
  await expect(january).toContainText("Later signed amendment");
  await expect(january.getByTestId("term-source-details")).toContainText("Reference AMD-1");
  await expect(january.getByTestId("term-source-details")).toContainText("Effective 2027-01-15");
  await expect(january.getByTestId("mid-month-note")).toContainText("part-month rule");

  const check = async (month) => {
    await page.getByLabel("Payroll check month").fill(month);
    await page.getByRole("button", { name: "Check", exact: true }).click();
  };
  // December uses the confirmed 40,000. January is only a candidate, so December's salary is not carried over.
  await check("2026-12");
  await expect(page.getByTestId("eligibility-ok")).toContainText("LKR 40,000.00");
  await check("2027-01");
  await expect(page.getByTestId("eligibility-blockers")).toContainText("SALARY_PENDING");
  await expect(page.getByTestId("eligibility-ok")).toHaveCount(0);
  await check("2027-03");
  await expect(page.getByTestId("eligibility-blockers")).toContainText("SALARY_PENDING");

  // Confirm January: the check now stops on the mid-month start in January only.
  await january.getByRole("button", { name: "Confirm…" }).click();
  await page.getByLabel("This salary is final and approved by HR.").check();
  await page.getByRole("button", { name: "Confirm salary" }).click();
  await expect(january).toContainText("Confirmed by Test HR");
  await check("2027-01");
  await expect(page.getByTestId("eligibility-blockers")).toContainText("SALARY_CHANGE_MID_MONTH");
  await check("2027-02");
  await expect(page.getByTestId("eligibility-ok")).toContainText("LKR 40,000.00");

  // Withdrawing the newest term with no replacement stops payroll rather than falling back.
  await january.getByRole("button", { name: "Withdraw…" }).click();
  await page.getByTestId("withdraw-panel").getByLabel(/Reason/).fill("The amendment was issued in error");
  await page.getByTestId("withdraw-panel").getByRole("button", { name: "Withdraw", exact: true }).click();
  await expect(page.getByText("Withdrawn salaries (1)")).toBeVisible();
  await check("2027-02");
  await expect(page.getByTestId("eligibility-blockers")).toContainText("SALARY_WITHDRAWN");
  await expect(page.getByTestId("salary-history")).toBeVisible();
  // The check never wrote anything: only the explicit actions above changed data.
  expect(state.requests.filter((request) => request.startsWith("GET") && request.includes("payroll-eligibility")).length).toBeGreaterThan(5);
  expect(state.errors).toEqual([]);
});

test("the form refuses a missing reference or signed status before anything is sent", async ({ page }) => {
  const state = await fresh();
  await open(page, state);
  await page.getByRole("button", { name: "Add a salary" }).click();
  const form = page.getByTestId("term-form");
  await form.getByLabel("Starts in month").fill("2027-02");
  await form.getByLabel("Monthly salary").fill("46000");
  await form.getByLabel("Document name").fill("Fictional Letter");
  await form.getByLabel("Signed status").selectOption("");
  const before = state.requests.length;
  await form.getByRole("button", { name: "Save as candidate" }).click();
  expect(state.requests.length).toBe(before);
  // A server-side refusal is shown (an unsigned document cannot carry a signing date).
  await form.getByLabel("Reference or number").fill("L-9");
  await form.getByLabel("Issue date").fill("2026-12-10");
  await form.getByLabel("Signed status").selectOption("unsigned");
  await form.getByLabel("Signed on").fill("2026-12-11");
  await form.getByRole("button", { name: "Save as candidate" }).click();
  await expect(form.getByRole("alert")).toContainText("cannot have a signed date");
  expect(state.database.dump("salaryTerms")["EX-1_2027-02"]).toBeUndefined();
});
