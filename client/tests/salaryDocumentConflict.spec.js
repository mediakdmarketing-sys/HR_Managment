import { test, expect } from "@playwright/test";
import { createSalaryTermService } from "../../server/services/salaryTermService.js";
import { createSalaryDocumentService } from "../../server/services/salaryDocumentService.js";
import { createFakeFirestore } from "../../server/test/support/fakeFirestore.js";

// Salary document register and the discrepancy resolution (Phase 3A.3.2). A fake API stands in for the server, but
// the rules are the server's own services running on an in-memory database. Fictional person and figures only.

const PEOPLE = [{ id: "EX-1", name: "Quin Clean", email: "quin@example.test", department: "SEO" }];
const letter = { type: "offerLetter", documentName: "Fictional Offer Letter", reference: "OL-2026-001", issueDate: "2026-11-05", documentDate: "2026-11-05", signedStatus: "signed", signedOn: "2026-12-15", note: "" };
const HR = { name: "Test HR" };
const NOTE = "The signed Offer Letter is the later document";

const fresh = async ({ contractAmount = "45,000.00" } = {}) => {
  const database = createFakeFirestore({
    employees: { "EX-1": { name: "Quin Clean" } },
    employmentContracts: { c1: { partyType: "employee", partyId: "EX-1", version: 1, updatedAt: "2026-11-05T00:00:00.000Z", contract: { fullName: "Quin Clean", startDate: "2026-11-05", endDate: "", salaryAmount: contractAmount, currency: "LKR" } } },
  });
  const service = createSalaryTermService({ database });
  const documents = createSalaryDocumentService({ database });
  const created = await service.create("EX-1", { effectiveFromMonth: "2026-12", amount: 40000, currency: "LKR", inclusiveOfAllowances: true, source: letter }, HR);
  const acknowledgement = contractAmount === "40,000.00" ? {} : { acknowledgeContractDifference: true, note: NOTE };
  await service.confirm(created.id, { version: created.version, finalized: true, ...acknowledgement }, HR);
  return { database, service, documents, requests: [], errors: [] };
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
      const sub = path.replace("/api/salary", "");
      let match;
      try {
        let data;
        let status = 200;
        if ((match = /^\/employees\/([^/]+)\/payroll-eligibility$/.exec(sub))) data = await state.service.payrollEligibility(match[1], url.searchParams.get("month"));
        else if ((match = /^\/employees\/([^/]+)\/documents$/.exec(sub))) {
          if (request.method() === "GET") data = await state.documents.list(match[1], url.searchParams.get("month") || undefined);
          else { data = await state.documents.create(match[1], body, HR); status = 201; }
        } else if ((match = /^\/employees\/([^/]+)\/applicable$/.exec(sub))) data = await state.documents.applicable(match[1], url.searchParams.get("month"));
        else if ((match = /^\/employees\/([^/]+)$/.exec(sub))) {
          if (request.method() === "GET") data = await state.service.listForEmployee(match[1]);
          else { data = await state.service.create(match[1], body, HR); status = 201; }
        } else if (sub === "/terms/prepare-from-document") { data = await state.service.prepareFromDocument(body, HR); status = 201; }
        else if ((match = /^\/terms\/([^/]+)\/resolve-discrepancy$/.exec(sub))) data = await state.service.resolveDiscrepancy(match[1], body, HR);
        else if ((match = /^\/terms\/([^/]+)\/confirm$/.exec(sub))) data = await state.service.confirm(match[1], body, HR);
        else if ((match = /^\/terms\/([^/]+)\/reconfirm$/.exec(sub))) data = await state.service.reconfirm(match[1], body, HR);
        else if ((match = /^\/terms\/([^/]+)\/withdraw$/.exec(sub))) data = await state.service.withdraw(match[1], body, HR);
        else if ((match = /^\/terms\/([^/]+)$/.exec(sub))) data = await state.service.update(match[1], body, HR);
        else if ((match = /^\/documents\/([^/]+)\/supersede$/.exec(sub))) data = await state.documents.supersede(match[1], body, HR);
        else if ((match = /^\/documents\/([^/]+)\/withdraw$/.exec(sub))) data = await state.documents.withdraw(match[1], body, HR);
        else if ((match = /^\/documents\/([^/]+)$/.exec(sub))) data = await state.documents.update(match[1], body, HR);
        else return reply(404, { success: false, message: "Not found." });
        return reply(status, { success: true, data });
      } catch (error) {
        return reply(error.statusCode || 500, { success: false, message: error.message, ...(error.code ? { code: error.code } : {}) });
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
  await expect(page.getByTestId("term-2026-12")).toBeVisible();
};
const checkPayroll = async (page, month = "2026-12") => {
  await page.getByLabel("Payroll check month").fill(month);
  await page.getByTestId("payroll-check").getByRole("button", { name: "Check", exact: true }).click();
};
const stored = (state) => state.database.dump("salaryTerms")["EX-1_2026-12"];

test("an old note-only acknowledgement is shown as unresolved and payroll stays blocked", async ({ page }) => {
  const state = await fresh();
  await open(page, state);
  await expect(page.getByTestId("discrepancy-banner")).toContainText("HR has not recorded which signed document is authoritative");
  const status = page.getByTestId("term-2026-12").getByTestId("discrepancy-status");
  await expect(status).toContainText("Not resolved");
  await expect(status.getByTestId("legacy-acknowledgement")).toContainText("acknowledged with a note only");
  await checkPayroll(page);
  await expect(page.getByText("SALARY_DISCREPANCY_UNRESOLVED")).toBeVisible();
  expect(state.errors).toEqual([]);
});

test("the resolution form shows the documents side by side, pre-selects nothing and refuses to submit without a selection and reason", async ({ page }) => {
  const state = await fresh();
  await open(page, state);
  await page.getByTestId("term-2026-12").getByRole("button", { name: "Resolve discrepancy…" }).click();
  const panel = page.getByTestId("discrepancy-panel");
  await expect(panel.getByTestId("discrepancy-documents")).toContainText("LKR 40,000.00");
  await expect(panel.getByTestId("discrepancy-documents")).toContainText("45,000.00 LKR");
  await expect(panel.getByLabel("Authoritative document")).toHaveValue("");
  const record = panel.getByRole("button", { name: "Record resolution" });
  await expect(record).toBeDisabled();
  await panel.getByLabel("Authoritative document").selectOption("contract:c1");
  await expect(panel.getByTestId("amount-read-note")).toContainText("cannot be typed");
  await expect(panel.getByLabel("Authoritative amount")).toHaveCount(0);
  await panel.getByLabel("Document reference").fill("EC-2026-04");
  await panel.getByLabel("Document date").fill("2026-12-01");
  await expect(record).toBeDisabled();
  await panel.getByLabel("Resolution reason").fill("short");
  await expect(record).toBeDisabled();
  expect(stored(state).discrepancyResolution).toBeUndefined();
});

test("HR selects the saved Employment Contract: the amount is read from it and payroll shows the mismatch with the term", async ({ page }) => {
  const state = await fresh();
  await open(page, state);
  await page.getByTestId("term-2026-12").getByRole("button", { name: "Resolve discrepancy…" }).click();
  const panel = page.getByTestId("discrepancy-panel");
  await panel.getByLabel("Authoritative document").selectOption("contract:c1");
  await panel.getByLabel("Document reference").fill("EC-2026-04");
  await panel.getByLabel("Document date").fill("2026-12-01");
  await panel.getByLabel("Resolution reason").fill("The employment contract is the later signed document");
  await panel.getByRole("button", { name: "Record resolution" }).click();
  const details = page.getByTestId("term-2026-12").getByTestId("resolution-details");
  await expect(details).toContainText("Employment Contract EC-2026-04");
  await expect(details).toContainText("LKR 45,000.00");
  await expect(details).toContainText("correct the salary term");
  expect(stored(state).discrepancyResolution.authoritativeAmount).toBe(45000);
  expect(state.database.dump("employmentContracts").c1.contract.salaryAmount).toBe("45,000.00");
  await checkPayroll(page);
  await expect(page.getByText("SALARY_TERM_AMOUNT_MISMATCH")).toBeVisible();
  await expect(page.getByTestId("mismatch-detail")).toContainText("LKR 45,000.00");
  await expect(page.getByTestId("mismatch-detail")).toContainText("LKR 40,000.00");
});

test("HR selects the Offer Letter that matches the term: payroll passes, with the basis shown as HR's resolution", async ({ page }) => {
  const state = await fresh();
  await open(page, state);
  await page.getByTestId("term-2026-12").getByRole("button", { name: "Resolve discrepancy…" }).click();
  const panel = page.getByTestId("discrepancy-panel");
  await panel.getByLabel("Authoritative document").selectOption("type:offerLetter");
  await panel.getByLabel("Document reference").fill("OL-2026-001");
  await panel.getByLabel("Document date").fill("2026-11-05");
  await panel.getByLabel("Signed on date").fill("2026-12-15");
  await panel.getByLabel("Authoritative amount").fill("40,000.00");
  await panel.getByLabel("Resolution reason").fill(NOTE);
  await panel.getByRole("button", { name: "Record resolution" }).click();
  await expect(page.getByTestId("term-2026-12").getByTestId("discrepancy-status")).toContainText("Resolved by HR");
  await expect(page.getByTestId("discrepancy-banner")).toHaveCount(0);
  await checkPayroll(page);
  await expect(page.getByText(/payroll can use LKR 40,000.00/)).toBeVisible();
  await expect(page.getByTestId("document-basis")).toContainText("HR's resolution");
  expect(stored(state).discrepancyResolution.consistent).toBe(true);
});

test("a contract edited after the decision makes the resolution stale and is shown as needing review", async ({ page }) => {
  const state = await fresh();
  const term = stored(state);
  await state.service.resolveDiscrepancy("EX-1_2026-12", { version: term.version, determiningDocument: { type: "offerLetter", reference: "OL-2026-001", documentDate: "2026-11-05" }, authoritativeAmount: "40,000.00", authoritativeCurrency: "LKR", reason: NOTE }, HR);
  state.database.put("employmentContracts", "c1", { partyType: "employee", partyId: "EX-1", version: 2, updatedAt: "2026-12-10T00:00:00.000Z", contract: { fullName: "Quin Clean", startDate: "2026-11-05", endDate: "", salaryAmount: "47,000.00", currency: "LKR" } });
  await open(page, state);
  await expect(page.getByTestId("term-2026-12").getByTestId("discrepancy-status")).toContainText("Resolved earlier, but the documents changed since");
  await expect(page.getByTestId("discrepancy-banner")).toBeVisible();
  await expect(page.getByTestId("term-2026-12").getByRole("button", { name: "Resolve discrepancy…" })).toBeVisible();
  await checkPayroll(page);
  await expect(page.getByText("SALARY_DISCREPANCY_UNRESOLVED")).toBeVisible();
});

test("a salary document is added to the register, edited, superseded and withdrawn, each with a reason where needed", async ({ page }) => {
  const state = await fresh();
  await open(page, state);
  await page.getByRole("button", { name: "Register a document" }).click();
  const form = page.getByTestId("document-form");
  await form.getByLabel("Register document type").selectOption("employmentContract");
  await form.getByLabel("Register reference").fill("EC-2026-04");
  await form.getByLabel("Register issue date").fill("2026-12-01");
  await form.getByLabel("Register effective date").fill("2026-12-01");
  await form.getByLabel("Register signed on").fill("2026-12-02");
  await form.getByLabel("Employee identity confirmed").check();
  await form.getByLabel("Line 1 first month").fill("2026-12");
  await form.getByLabel("Line 1 amount").fill("45000");
  await form.getByLabel("Line 1 all-inclusive").selectOption("yes");
  await form.getByRole("button", { name: "Save document" }).click();
  const card = page.getByTestId("document-EC-2026-04");
  await expect(card).toContainText("Employment Contract");
  await expect(card).toContainText("LKR 45,000.00");
  await expect(card).toContainText("Identity confirmed by Test HR");
  const stored1 = Object.values(state.database.dump("salaryDocuments"))[0];
  expect(stored1.salaryLines[0].amount).toBe(45000);

  await page.getByRole("button", { name: "Register a document" }).click();
  const second = page.getByTestId("document-form");
  await second.getByLabel("Register reference").fill("AMD-1");
  await second.getByLabel("Register document type").selectOption("laterAmendment");
  await second.getByLabel("Register issue date").fill("2026-12-10");
  await second.getByLabel("Register effective date").fill("2026-12-01");
  await second.getByLabel("Employee identity confirmed").check();
  await second.getByLabel("Line 1 first month").fill("2026-12");
  await second.getByLabel("Line 1 amount").fill("46000");
  await second.getByLabel("Line 1 all-inclusive").selectOption("yes");
  await second.getByRole("button", { name: "Save document" }).click();
  await expect(page.getByTestId("document-AMD-1")).toBeVisible();

  await card.getByRole("button", { name: "Supersede…" }).click();
  const retire = card.getByTestId("retire-panel");
  const button = retire.getByRole("button", { name: "Supersede", exact: true });
  await expect(button).toBeDisabled();
  const newer = Object.entries(state.database.dump("salaryDocuments")).find(([, entry]) => entry.reference === "AMD-1")[0];
  await retire.getByLabel("Newer document").selectOption(newer);
  await retire.getByLabel("Register retire reason").fill("Replaced by the later amendment");
  await expect(button).toBeEnabled();
  await button.click();
  await expect(page.getByTestId("document-EC-2026-04")).toHaveCount(0);
  await page.getByTestId("document-AMD-1").getByRole("button", { name: "Withdraw…" }).click();
  await page.getByLabel("Register retire reason").fill("Entered against the wrong employee");
  await page.getByTestId("retire-panel").getByRole("button", { name: "Withdraw", exact: true }).click();
  await expect(page.getByTestId("document-AMD-1")).toHaveCount(0);
  const validities = Object.values(state.database.dump("salaryDocuments")).map((entry) => entry.validity).sort();
  expect(validities).toEqual(["superseded", "withdrawn"]);
  const actions = Object.values(state.database.dump("salaryAuditLog")).map((entry) => entry.action);
  for (const action of ["salaryDocument.created", "salaryDocument.superseded", "salaryDocument.withdrawn"]) expect(actions).toContain(action);
  expect(state.errors).toEqual([]);
});

test("a newer register document leads to a CANDIDATE salary that payroll does not use until HR confirms it", async ({ page }) => {
  const state = await fresh({ contractAmount: "40,000.00" });
  await state.documents.create("EX-1", {
    type: "laterAmendment", reference: "AMD-9", issueDate: "2026-12-12", effectiveDate: "2027-01-01", signedStatus: "signed", signedOn: "2026-12-13", validity: "valid", identityConfirmed: true,
    relationship: { kind: "standalone" }, salaryLines: [{ fromMonth: "2027-01", amount: 42000, currency: "LKR", allInclusive: "yes" }],
  }, HR);
  await open(page, state);
  await checkPayroll(page, "2027-01");
  await expect(page.getByText("SALARY_TERM_AMOUNT_MISMATCH")).toBeVisible();
  await page.getByRole("button", { name: "Prepare a candidate salary from the document" }).click();
  const candidate = page.getByTestId("term-2027-01");
  await expect(candidate).toContainText("LKR 42,000.00");
  await expect(candidate).toContainText("Candidate: not confirmed");
  expect(state.database.dump("salaryTerms")["EX-1_2027-01"].status).toBe("candidate");
  expect(stored(state).amount).toBe(40000);
  await checkPayroll(page, "2027-01");
  await expect(page.getByText("SALARY_PENDING")).toBeVisible();
  expect(state.errors).toEqual([]);
});
