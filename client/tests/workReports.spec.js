import { test, expect } from "@playwright/test";
import { answer } from "./support/answer.js";

// Monthly work reports against a fake API: the employee's private upload link page, and the
// Monthly Work Reports section on an employee profile (links, direct upload and review). All data
// is made up. Who may do what is enforced and tested on the server
// (server/test/emulator/reportUploadLinks.emu.test.js).

const TOKEN = "A".repeat(43);
const PDF = { name: "February.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n% fictional\n%%EOF") };
const report = (extra = {}) => ({
  id: "EMP900_2026-02", employeeId: "EMP900", employeeName: "Ann Fictional", month: 2, year: 2026, source: "employee",
  status: "Submitted", submittedAt: "2026-03-02T04:00:00.000Z", summary: "February work", fileName: "February.pdf", hasFile: true, previousVersions: [], ...extra,
});
const linkRecord = (extra = {}) => ({ id: "EMP900_2026-02", employeeId: "EMP900", month: 2, year: 2026, expiresAt: "2030-01-01T00:00:00.000Z", revokedAt: null, submittedAt: null, state: "active", ...extra });

const install = async (page, state, { signedIn = true } = {}) => {
  page.on("pageerror", (error) => state.errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error" && !/Failed to load resource|ERR_FAILED/.test(message.text())) state.errors.push(message.text()); });
  if (signedIn) {
    await page.addInitScript(() => {
      localStorage.setItem("token", "playwright-fake-token");
      localStorage.setItem("user", JSON.stringify({ id: "pw-user", name: "Test HR", role: "HR" }));
      localStorage.setItem("sessionStartedAt", String(Date.now()));
    });
  }
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["xhr", "fetch"].includes(request.resourceType()) || url.pathname.startsWith("/src/") || url.pathname.startsWith("/node_modules/") || url.pathname.startsWith("/@")) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const method = request.method();
    const body = request.postDataJSON?.() ?? null;
    const at = url.pathname.replace(/^\/api/, "");
    state.requests.push({ method, path: at, auth: request.headers().authorization || null });
    if (method !== "GET") state.writes.push({ method, path: at, body });
    const json = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(status < 400 ? { success: true, data } : { success: false, message: data }) });
    const change = (id, patch) => { state.reports = state.reports.map((item) => (item.id === id ? { ...item, ...patch } : item)); };

    if (at === "/report-upload/check") return body.token === TOKEN ? json(state.link) : json("This upload link is not valid or has expired. Please ask HR for a new one.", 404);
    if (at === "/report-upload") {
      state.link = { ...state.link, state: "submitted" };
      return json({ employeeName: "Ann Fictional", month: 2, year: 2026, fileName: body.fileName, submittedAt: "2026-03-02T04:00:00.000Z" }, 201);
    }
    if (at === "/recruitment/status") return json({ firebase: true, database: "Firestore", email: false, collections: [] });
    if (at.endsWith("/file")) return route.fulfill({ status: 200, contentType: "application/pdf", headers: { "Content-Disposition": "attachment" }, body: PDF.buffer });
    if (at === "/work-reports/upload-links") {
      if (method === "GET") return json(state.links);
      const made = linkRecord({ id: `EMP900_${body.year}-${String(body.month).padStart(2, "0")}`, month: body.month, year: body.year });
      state.links = [made, ...state.links.filter((item) => item.id !== made.id)];
      return json({ ...made, link: `http://localhost:5173/report-upload#t=${TOKEN}`, emailed: false, message: "Copy the link and send it to the employee. It is shown only now." }, 201);
    }
    const off = at.match(/^\/work-reports\/upload-links\/([^/]+)$/);
    if (off) { state.links = state.links.map((item) => (item.id === off[1] ? { ...item, state: "revoked" } : item)); return json({}); }
    if (at === "/work-reports") {
      if (method === "GET") return json(state.reports);
      const created = report({ id: "new", source: "hr", month: body.month, year: body.year, status: "Draft", submittedAt: null, summary: body.summary, fileName: body.file?.fileName });
      state.reports = [created, ...state.reports];
      return json(created, 201);
    }
    const submit = at.match(/^\/work-reports\/([^/]+)\/submit$/);
    if (submit) { change(submit[1], { status: "Submitted", submittedAt: "2026-03-03T04:00:00.000Z" }); return json({}); }
    const review = at.match(/^\/work-reports\/([^/]+)\/review$/);
    if (review) { change(review[1], body); return json({}); }
    if (at === "/users/EMP900") return json({ id: "EMP900", name: "Ann Fictional", email: "ann@example.test", role: "Employee", status: "Active" });
    return json([]);
  });
};
const fresh = (extra = {}) => ({
  errors: [], writes: [], requests: [], reports: [], links: [],
  link: { employeeName: "Ann Fictional", month: 2, year: 2026, expiresAt: "2030-01-01T00:00:00.000Z", state: "open" },
  ...extra,
});

test("an employee uploads through their private link without signing in", async ({ page }) => {
  const state = fresh();
  await install(page, state, { signedIn: false });
  await page.goto(`/report-upload#t=${TOKEN}`);
  const card = page.getByTestId("report-upload");
  await expect(card).toContainText("Ann Fictional", { timeout: 20000 });
  await expect(card).toContainText("February 2026");

  await card.getByRole("button", { name: "Submit report" }).click();
  await expect(card.getByRole("alert")).toContainText("Choose a PDF file.");
  await card.getByLabel("Your report (PDF, up to 5 MB)").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
  await expect(card.getByRole("alert")).toContainText("Only PDF files are accepted.");
  await card.getByLabel("Your report (PDF, up to 5 MB)").setInputFiles(PDF);
  await card.getByLabel("Note for HR (optional)").fill("All done");
  await card.getByRole("button", { name: "Submit report" }).click();
  await expect(card.getByRole("status")).toContainText("Your report was received");
  await expect(card.getByRole("status")).toContainText("February.pdf");
  await expect(card.getByRole("button", { name: "Submit report" })).toHaveCount(0);

  const sent = state.writes.at(-1);
  expect(sent.path).toBe("/report-upload");
  expect(Object.keys(sent.body).sort()).toEqual(["fileBase64", "fileName", "fileType", "note", "token"]);
  // No account is involved, and the token stays out of every address sent to the server.
  expect(state.requests.every((item) => item.auth === null && !item.path.includes(TOKEN))).toBe(true);
  await page.reload();
  await expect(card).toContainText("already been submitted", { timeout: 20000 });
  expect(state.errors).toEqual([]);
});

test("a correction request is shown, and a bad or missing link says only that it does not work", async ({ page }) => {
  const state = fresh({ link: { employeeName: "Ann Fictional", month: 2, year: 2026, expiresAt: "2030-01-01T00:00:00.000Z", state: "correction", reviewComments: "Add the hours." } });
  await install(page, state, { signedIn: false });
  await page.goto(`/report-upload#t=${TOKEN}`);
  await expect(page.getByTestId("report-upload")).toContainText("A correction was requested", { timeout: 20000 });
  await expect(page.getByTestId("report-upload")).toContainText("Add the hours.");
  await expect(page.getByRole("button", { name: "Submit report" })).toBeVisible();

  for (const address of [`/report-upload#t=${"B".repeat(43)}`, "/report-upload"]) {
    await page.goto("about:blank");
    await page.goto(address);
    await expect(page.getByRole("alert")).toContainText("not valid or has expired", { timeout: 20000 });
    await expect(page.getByTestId("report-upload")).not.toContainText("Ann Fictional");
  }
  await expect(page).toHaveURL(/\/report-upload$/);
});

test("the upload page fits a phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = fresh();
  await install(page, state, { signedIn: false });
  await page.goto(`/report-upload#t=${TOKEN}`);
  await expect(page.getByRole("button", { name: "Submit report" })).toBeVisible({ timeout: 20000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
});

test("HR makes an upload link from the profile, copies it once and turns it off", async ({ page }) => {
  const state = fresh();
  await install(page, state);
  await page.goto("/employees/EMP900");
  const section = page.getByTestId("work-reports");
  await section.getByRole("button", { name: "Upload link" }).click({ timeout: 20000 });
  const panel = page.getByTestId("upload-links");
  await panel.getByLabel("Report month").selectOption("2");
  await panel.getByLabel("Link lasts").selectOption("7");
  await panel.getByRole("button", { name: "Make link" }).click();
  await expect(panel.getByLabel("Upload link", { exact: true })).toHaveValue(`http://localhost:5173/report-upload#t=${TOKEN}`);
  expect(state.writes[0].body).toMatchObject({ employeeId: "EMP900", month: 2, days: 7, sendEmail: false });
  await expect(panel.getByTestId("upload-link")).toContainText("Active");

  await panel.getByTestId("upload-link").getByRole("button", { name: "Turn off" }).click();
  await answer(page, "accept");
  await expect(panel.getByTestId("upload-link")).toContainText("Turned off");
  await expect(panel.getByLabel("Upload link", { exact: true })).toHaveCount(0);
  expect(state.errors).toEqual([]);
});

test("HR uploads a report directly and submits it", async ({ page }) => {
  const state = fresh();
  await install(page, state);
  await page.goto("/employees/EMP900");
  const section = page.getByTestId("work-reports");
  await section.getByRole("button", { name: "New Report" }).click({ timeout: 20000 });
  const form = page.getByTestId("work-report-form");
  await form.getByLabel("Attach PDF (optional, up to 5 MB)").setInputFiles(PDF);
  await form.getByRole("button", { name: "Save and submit" }).click();
  await expect(section.getByTestId("work-report")).toContainText("Submitted");
  await expect(section.getByTestId("work-report")).toContainText("Added by HR");
  expect(state.writes.map((write) => `${write.method} ${write.path}`)).toEqual(["POST /work-reports", "PATCH /work-reports/new/submit"]);
  expect(state.writes[0].body).toMatchObject({ employeeId: "EMP900", file: { fileName: "February.pdf" } });
  expect(state.errors).toEqual([]);
});

test("management reviews an employee's report without rewriting it, and can request a correction", async ({ page }) => {
  const state = fresh({ reports: [report({ previousVersions: [{ fileName: "First.pdf", replacedAt: "2026-03-01T04:00:00.000Z" }] })] });
  await install(page, state);
  await page.goto("/employees/EMP900");
  const section = page.getByTestId("work-reports");
  await expect(section.getByRole("heading", { name: "Monthly Work Reports" })).toBeVisible({ timeout: 20000 });
  await expect(page.getByRole("heading", { name: /^Monthly Reports$/ })).toHaveCount(0);
  const card = section.getByTestId("work-report");
  await expect(card).toContainText("From the employee");
  await card.getByRole("button", { expanded: false }).click();
  await expect(card.getByRole("button", { name: /Edit Report|Delete Draft|Upload corrected PDF/ })).toHaveCount(0);
  await expect(card.getByRole("button", { name: /First\.pdf/ })).toBeVisible();

  await card.getByRole("button", { name: "Review / Approve" }).click();
  await page.getByLabel("Review decision").selectOption("Needs Revision");
  await page.getByLabel("Review comments").fill("Add the hours.");
  await page.getByRole("button", { name: "Confirm Review" }).click();
  await expect(card).toContainText("Correction Requested");
  expect(state.writes).toEqual([{ method: "PATCH", path: "/work-reports/EMP900_2026-02/review", body: { status: "Needs Revision", reviewComments: "Add the hours." } }]);

  // HR may now put the corrected PDF on file; only the file can be changed.
  const toggle = card.getByRole("button", { expanded: false });
  if (await toggle.count()) await toggle.click();
  await card.getByRole("button", { name: "Upload corrected PDF" }).click();
  await expect(page.getByTestId("work-report-form").locator("textarea")).toHaveCount(0);
  expect(state.errors).toEqual([]);
});

test("one page lists the reports waiting for review across employees", async ({ page }) => {
  const state = fresh({ reports: [report(), report({ id: "EMP901_2026-02", employeeId: "EMP901", employeeName: "Ben Fictional", source: "hr" })] });
  await install(page, state);
  await page.goto("/work-reports");
  const main = page.getByTestId("monthly-reports");
  await expect(main.getByRole("heading", { name: "Monthly Work Reports" })).toBeVisible({ timeout: 20000 });
  await expect(main.getByTestId("work-report")).toHaveCount(2);
  await expect(main.getByTestId("work-report").first()).toContainText("Ann Fictional — February 2026");
  await expect(main.getByLabel("Show")).toHaveValue("pending");

  const card = main.getByTestId("work-report").nth(1);
  await card.getByRole("button", { expanded: false }).click();
  await expect(card.getByRole("link", { name: "Open employee profile" })).toHaveAttribute("href", "/employees/EMP901");
  await card.getByRole("button", { name: "Review / Approve" }).click();
  // QA W-1: nothing is pre-selected, so one click cannot approve a report.
  await expect(card.getByLabel("Review decision")).toHaveValue("");
  await expect(card.getByRole("button", { name: "Confirm Review" })).toBeDisabled();
  // QA W-3: a rejection needs a reason.
  await card.getByLabel("Review decision").selectOption("Rejected");
  await expect(card.getByRole("button", { name: "Confirm Review" })).toBeDisabled();
  await card.getByLabel("Review decision").selectOption("Approved");
  await card.getByRole("button", { name: "Confirm Review" }).click();
  await expect(card).toContainText("Approved");
  expect(state.writes).toEqual([{ method: "PATCH", path: "/work-reports/EMP901_2026-02/review", body: { status: "Approved", reviewComments: "" } }]);
  expect(state.errors).toEqual([]);
});
