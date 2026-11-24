import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test, expect } from "@playwright/test";
import { answer } from "./support/answer.js";
import { confirmWithPassword, fakePasswordCheck } from "./support.payroll.js";

// The Offer Letter documents section and contract forms against a fake API. All data is made
// up; nothing is sent. Automatic scheduling has its own file (scheduling.spec.js).

const fresh = () => ({
  calls: [], errors: [], contracts: [],
  employees: [{ id: "EMP900", name: "Nila Fictional", email: "nila@example.test", role: "Employee", designation: "Web Developer", department: "Software", status: "Active", address: "12 Example Lane", joiningDate: "2027-01-04", countryCode: "LK" }],
  candidates: [{ id: "teo", name: "Teo Placeholder", email: "teo@example.test", phone: "+94 11 000 0000", status: "Shortlisted", createdAt: "2026-11-01" }],
});

const install = async (page, state) => {
  page.on("pageerror", (error) => state.errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error" && !/Failed to load resource|ERR_FAILED/.test(message.text())) state.errors.push(message.text()); });
  await page.addInitScript(() => {
    // Not in frames: Chrome's PDF preview frame has no storage.
    if (window !== window.top) return;
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["xhr", "fetch"].includes(request.resourceType()) || url.pathname.startsWith("/src/") || url.pathname.startsWith("/node_modules/") || url.pathname.startsWith("/@")) return route.continue();
    if (url.protocol === "blob:" || url.protocol === "data:") return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const method = request.method();
    const body = request.postDataJSON?.() ?? null;
    const at = url.pathname.replace(/^\/api/, "");
    state.calls.push({ method, path: at, body });
    const json = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(status < 400 ? { success: true, data } : { success: false, message: data }) });
    if (at === "/recruitment/status") return json({ firebase: true, database: "Firestore", email: false, collections: [] });
    if (at === "/users/all") return json({ users: state.employees, total: 1 });
    if (at === "/users/options") return json({ roles: ["Employee"], departments: ["Software"], statuses: ["Active"], countries: [], banksByCountry: {}, assignedTeamLeads: [] });
    if (at === "/templates/settings") return json({ company: { name: "Fictional Co", address: "1 Example Road, Sample City", phone: "+1 000 000 0000", email: "hr@example.test", signatoryTitle: "HR Manager" }, logo: null, signature: null, appearance: {} });
    if (at === "/templates/contracts") {
      if (method === "GET") return json(state.contracts);
      const saved = { id: `k${state.contracts.length + 1}`, partyType: body.partyType, partyId: body.partyId, contract: body.contract, version: 1, updatedAt: "2026-12-03T10:00:00.000Z", updatedBy: "Test HR" };
      state.contracts.push(saved);
      return json(saved, 201);
    }
    const contract = at.match(/^\/templates\/contracts\/(k\d+)$/);
    if (contract) {
      const row = state.contracts.find((item) => item.id === contract[1]);
      Object.assign(row, { contract: body.contract, version: body.version + 1 });
      return json(row);
    }
    if (at === "/recruitment/data/recruitmentCandidates") return json(state.candidates);
    if (at === "/recruitment/data/recruitmentApplications") return json([{ id: "a1", candidateId: "teo", jobId: "dev", status: "Shortlisted" }]);
    if (at === "/recruitment/data/recruitmentJobs") return json([{ id: "dev", title: "Software Developer", department: "Software", status: "Open" }]);
    return json([]);
  });
};

// Text of every page of a downloaded PDF, read with the server's PDF library.
const pdfText = async (file) => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const { getDocument } = await import(pathToFileURL(path.join(here, "../../server/node_modules/pdfjs-dist/legacy/build/pdf.mjs")).href);
  const document = await getDocument({ data: new Uint8Array(fs.readFileSync(file)), useSystemFonts: true }).promise;
  let text = "";
  for (let number = 1; number <= document.numPages; number += 1) {
    text += (await (await document.getPage(number)).getTextContent()).items.map((item) => item.str).join(" ");
  }
  return { pages: document.numPages, text: text.replace(/\s+/g, " ") };
};
const download = async (page, testInfo) => {
  const [file] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), page.getByRole("button", { name: "Download PDF" }).click()]);
  const target = testInfo.outputPath("letter.pdf");
  await file.saveAs(target);
  return pdfText(target);
};
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test("the offer letter PDF keeps every section and adds the documents list; download and print work", async ({ page }, testInfo) => {
  test.setTimeout(150000);
  const state = fresh();
  await install(page, state);
  await page.goto("/templates");
  await page.getByRole("button", { name: "Offer letter" }).click({ timeout: 20000 });
  await page.getByLabel(/^Monthly salary/).fill("40000");
  await page.locator('textarea[name="address"]').fill("12 Example Lane, Colombo");
  await page.getByLabel(/^National ID card no\./).fill("200012345678");
  // A position with no signed wording starts with no duties, and the letter cannot be issued without them.
  await expect(page.getByLabel(/^Responsibilities/)).toHaveValue("");
  await expect(page.getByRole("status").filter({ hasText: "Job responsibilities" })).toBeVisible();
  await page.getByLabel(/^Responsibilities/).fill("Fictional duty typed by HR.");
  await expect(page.locator('textarea[name="documentsRequired"]')).toHaveValue(/Updated resume\./);
  const { pages, text } = await download(page, testInfo);
  expect(pages).toBe(2);
  const headings = ["1. Position & Start Date", "2. Compensation", "3. Working Hours", "4. Job Responsibilities", "5. Probation & Performance Review", "6. Leave Policy", "7. Early Termination Clause", "8. Employment Terms", "9. Location & Work Requirements", "9.1 Documents Required for Submission", "10. Acceptance of Offer", "Authorized Person"];
  let last = -1;
  for (const heading of headings) {
    const index = text.indexOf(heading);
    expect(index, heading).toBeGreaterThan(last);
    last = index;
  }
  for (const line of ["Government-issued ID proof (ID card / Passport)", "Updated resume.", "Address proof", "Passport-sized photograph.", "Certified educational and professional qualification certificates.", "Experience letters.", "Relieving letter.", "payslips, if any.", "Achievement certificates", "Important Instructions:", "clear and legible", "official email.", "Do not send documents through WhatsApp."]) {
    expect(text, line).toContain(line);
  }
  for (const line of ["Acknowledgment by Employee", "I, Nila Fictional, accept the above offer", "completion of three (3) months", "Fictional duty typed by HR."]) {
    expect(text, line).toContain(line);
  }
  expect(text).not.toMatch(/completion of the probation period|GoHighLevel/i);
  const print = page.getByRole("button", { name: "Print" });
  await expect(print).toBeEnabled({ timeout: 30000 });
  await page.evaluate(() => { window.__printed = []; window.open = (target) => { window.__printed.push(String(target)); return {}; }; });
  await print.click();
  expect(await page.evaluate(() => window.__printed[0]?.startsWith("blob:"))).toBe(true);
  expect(state.errors).toEqual([]);
});

for (const [label, viewport] of [["desktop", { width: 1366, height: 900 }], ["tablet", { width: 820, height: 1180 }], ["phone", { width: 390, height: 844 }]]) {
  test(`a contract form is filled in, saved, edited and downloaded with only what HR typed (${label})`, async ({ page }, testInfo) => {
    test.setTimeout(150000);
    const state = fresh();
    await page.setViewportSize(viewport);
    await install(page, state);
    await page.goto("/templates");
    await page.getByRole("button", { name: "Contract", exact: true }).click({ timeout: 20000 });
    const editor = page.getByRole("dialog", { name: "Contract form" });
    await expect(editor.getByLabel(/^Full name/)).toHaveValue("Nila Fictional");
    await expect(editor.getByLabel("Contract terms")).toHaveValue("");
    await editor.getByLabel("Contract type").selectOption("Contract");
    await editor.getByLabel("End date").fill("2026-01-01");
    await editor.getByRole("button", { name: "Save" }).click();
    await expect(editor.getByRole("alert")).toContainText("end date cannot be before");
    expect(state.contracts).toHaveLength(0);
    await editor.getByLabel("End date").fill("2027-12-31");
    await editor.getByLabel("Contract terms").fill("Fictional term typed by HR.");
    await editor.getByRole("button", { name: "Save" }).dblclick();
    await expect.poll(() => state.contracts.length).toBe(1);
    expect(state.contracts[0]).toMatchObject({ partyType: "employee", partyId: "EMP900" });

    await editor.getByRole("textbox", { name: "Position *" }).fill("Senior Web Developer");
    await editor.getByRole("button", { name: "Close letter editor" }).click();
    await answer(page, "dismiss");
    await expect(editor).toBeVisible();
    await editor.getByRole("button", { name: "Save" }).click();
    await expect.poll(() => state.contracts[0].version).toBe(2);
    expect(state.contracts).toHaveLength(1);
    if (label === "desktop") {
      const { text } = await download(page, testInfo);
      for (const part of ["Contract of Employment", "Senior Web Developer", "Fictional term typed by HR.", "December 31, 2027", "Probation", "Entire Agreement Clause", "Signed by the Employee", "Notary Acknowledgment"]) expect(text, part).toContain(part);
      // Rules of the original that are not confirmed stay out.
      expect(text).not.toMatch(/No Pay|half-day|Work Invigilator|DeskTime/);
    }
    // Saved: closes without asking.
    await editor.getByRole("button", { name: "Close letter editor" }).click();
    await expect(editor).toHaveCount(0);
    await expect(page.getByTestId("contract-row")).toContainText("Senior Web Developer");
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    expect(state.errors).toEqual([]);
  });
}

test("a candidate's contract form opens from their page, filled from their records", async ({ page }) => {
  test.setTimeout(90000);
  const state = fresh();
  await install(page, state);
  await page.goto("/recruitment/candidates/teo");
  await page.getByRole("link", { name: "Contract form" }).click({ timeout: 20000 });
  const editor = page.getByRole("dialog", { name: "Contract form" });
  await expect(editor.getByLabel(/^Full name/)).toHaveValue("Teo Placeholder");
  await expect(editor.getByRole("textbox", { name: "Position *" })).toHaveValue("Software Developer");
  await editor.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => state.contracts[0]?.partyType).toBe("candidate");
  await editor.getByRole("button", { name: "Close letter editor" }).click();
  await expect(page).toHaveURL(/\/recruitment\/candidates\/teo$/);
  expect(state.errors).toEqual([]);
});

test("changing a saved contract's salary asks for a reason and the password, then saves", async ({ page }) => {
  test.setTimeout(90000);
  const state = fresh();
  await install(page, state);
  await fakePasswordCheck(page);
  // The server refuses the first change for want of a recent password.
  let refuse = true;
  await page.route("**/templates/contracts/k1", async (route) => {
    if (route.request().method() !== "PUT" || !refuse) return route.fallback();
    refuse = false;
    return route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ success: false, code: "REAUTH_REQUIRED", message: "Please confirm your password to change a contract's salary." }) });
  });
  await page.goto("/templates");
  await page.getByRole("button", { name: "Contract", exact: true }).click({ timeout: 20000 });
  const editor = page.getByRole("dialog", { name: "Contract form" });
  await editor.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => state.contracts.length).toBe(1);
  await expect(editor.getByLabel(/Reason for changing the salary/)).toHaveCount(0);

  await editor.getByLabel("Monthly salary").fill("45000");
  await editor.getByRole("button", { name: "Save" }).click();
  await expect(editor.getByRole("alert")).toContainText("reason of at least 10 characters");
  await editor.getByLabel(/Reason for changing the salary/).fill("Approved yearly review");
  await editor.getByRole("button", { name: "Save" }).click();
  expect(state.contracts[0].version).toBe(1);
  await confirmWithPassword(page);
  await expect.poll(() => state.contracts[0].version).toBe(2);
  expect(state.calls.filter((call) => call.method === "PUT").at(-1).body.salaryReason).toBe("Approved yearly review");
  await expect(editor.getByLabel(/Reason for changing the salary/)).toHaveCount(0);
  // The browser logs the refused request itself; nothing else may go wrong.
  expect(state.errors.filter((text) => !/403/.test(text))).toEqual([]);
});
