import { test, expect } from "@playwright/test";
import { answer } from "./support/answer.js";

// Adding candidates with CVs, and reviewing / assigning unassigned candidates, against a
// stateful fake recruitment API inside this test. Nothing is stored or sent anywhere.
// Server behaviour: server/test/recruitmentWorkflow.test.js and cvProfile.test.js.

const freshState = () => ({
  calls: [],
  uploadFails: false,
  candidates: [{ id: "uc1", name: "Nimal Perera", email: "nimal@example.test", phone: "+94 77 123 4567", status: "New", source: "Email", createdAt: "2026-11-25T08:00:00.000Z" }],
  applications: [],
  jobs: [
    { id: "dev", title: "Software Developer", status: "Open", department: "Engineering", description: "Build web apps", requirements: "Node.js" },
    { id: "old", title: "Data Analyst", status: "Closed" },
  ],
  review: {
    candidate: { id: "uc1", name: "Nimal Perera", email: "nimal@example.test", phone: null, location: null, summary: null, skills: null, technicalSkills: null, experience: null, jobTitles: null, education: null, qualifications: null, certifications: null, yearsOfExperience: null, nameSource: "cv", status: "New", source: "Email", receivedAt: "2026-11-25T08:00:00.000Z", reviewedAt: null, intakeReview: null },
    cv: { resumeId: "r1", attachmentId: "att1", uploadedAt: "2026-11-25T08:00:00.000Z", extractionStatus: "completed", extractionMessage: null, count: 1 },
    extracted: { name: "Nimal Perera", email: "nimal@example.test", phone: "+94 77 123 4567", location: "Colombo", summary: "Backend developer.", skills: [], technicalSkills: ["Node.js", "PostgreSQL"], experience: null, jobTitles: [], education: "BSc Computer Science", qualifications: [], certifications: [], yearsOfExperience: 4 },
    extractedFound: ["name", "email", "phone", "location", "summary", "technicalSkills", "education", "yearsOfExperience"],
    ai: { status: null, configured: false, error: null, fields: null, suggestions: [] },
    applications: [],
    openJobs: [{ id: "dev", title: "Software Developer", department: "Engineering", description: "Build web apps", requirements: "Node.js" }],
  },
});

const install = async (page, state) => {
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
    const json = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(status < 400 ? { success: true, data } : { success: false, message: data }) });
    const path = url.pathname.replace(/^\/api\/recruitment/, "");
    const method = request.method();
    const body = request.postDataJSON?.() ?? null;
    state.calls.push({ method, path, body, query: Object.fromEntries(url.searchParams) });

    if (path === "/status") return json({ firebase: true, database: "Firestore", groq: false, email: true, ghl: false, collections: [] });
    if (path === "/data/recruitmentCandidates" && method === "GET") return json(state.candidates);
    if (path === "/data/recruitmentApplications" && method === "GET") return json(state.applications);
    if (path === "/data/recruitmentJobs") return json(state.jobs);
    if (path === "/data/recruitmentCandidates" && method === "POST") {
      const candidate = { id: `new${state.candidates.length}`, ...body, createdAt: "2026-11-26T09:00:00.000Z" };
      state.candidates.push(candidate);
      return json(candidate, 201);
    }
    if (path === "/data/recruitmentApplications" && method === "POST") {
      const application = { id: `app${state.applications.length + 1}`, ...body };
      state.applications.push(application);
      return json(application, 201);
    }
    if (path === "/upload") {
      if (state.uploadFails) return json("Firebase Storage is not configured", 503);
      return json({ id: "att-new", resumeId: "res-new", extractionStatus: body.fileName.endsWith(".doc") ? "unsupported" : "completed", extractionMessage: body.fileName.endsWith(".doc") ? "Text cannot be read from Word 97-2003 (.doc) files. The CV is saved; enter the details by hand or upload a PDF or DOCX copy." : null, reused: false }, 201);
    }
    if (path === "/candidates/unassigned") {
      const rows = state.candidates.filter((candidate) => !state.applications.some((application) => application.candidateId === candidate.id))
        .map((candidate) => ({ candidateId: candidate.id, name: candidate.name, email: candidate.email || "", phone: candidate.phone || "", source: candidate.source || "Manual", receivedAt: candidate.createdAt, status: candidate.id === "uc1" ? (state.review.candidate.intakeReview?.keptUnassignedAt ? "Reviewed" : "Ready for Review") : "Pending Review", hasCv: candidate.id === "uc1", cvExtraction: candidate.id === "uc1" ? "completed" : null, aiStatus: null, suggestedJobs: [], skills: [] }))
        .filter((row) => !url.searchParams.get("q") || row.name.toLowerCase().includes(url.searchParams.get("q").toLowerCase()));
      return json(rows);
    }
    if (path === "/candidates/uc1/cv-review" && method === "GET") return json(state.review);
    if (path === "/candidates/uc1/cv-review" && method === "PUT") {
      Object.assign(state.review.candidate, body, { reviewedAt: "2026-11-26T10:00:00.000Z" });
      return json(state.review);
    }
    if (path === "/candidates/uc1/assign-job") {
      state.applications.push({ id: "app-uc1", candidateId: "uc1", jobId: body.jobId, status: "To Be Reviewed" });
      state.review.applications = [{ applicationId: "app-uc1", jobId: body.jobId, jobTitle: "Software Developer", status: "To Be Reviewed" }];
      return json({ application: { id: "app-uc1" }, job: { id: body.jobId, title: "Software Developer" }, cvLinked: true }, 201);
    }
    if (path === "/candidates/uc1/unassigned-decision") {
      state.review.candidate.intakeReview = body.action === "keep_unassigned" ? { keptUnassignedAt: "2026-11-26T10:00:00.000Z" } : state.review.candidate.intakeReview;
      return json(state.review);
    }
    if (url.pathname.endsWith("/api/users/options")) return json({ countries: [], banksByCountry: {}, departments: [], roles: [], statuses: [], assignedTeamLeads: [] });
    return json([]);
  });
};

const PDF = { name: "nimal-cv.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 fake test file") };

test.describe("adding candidates (desktop)", () => {
  test.use({ viewport: { width: 1366, height: 900 } });

  test("a candidate is added for a job with a CV; the CV goes to that application", async ({ page }) => {
    const state = freshState();
    await install(page, state);
    await page.goto("/recruitment/candidates");
    await page.getByRole("button", { name: "Add candidate", exact: true }).click({ timeout: 20000 });
    const form = page.getByRole("form", { name: "Add candidate" });
    await form.getByLabel("Name").fill("Sara Fernando", { timeout: 20000 });
    await form.getByLabel("Email (optional)").fill("sara@example.test");
    await expect(form.getByLabel("Job (optional)").locator("option", { hasText: "Data Analyst" })).toHaveCount(0);
    await form.getByLabel("Job (optional)").selectOption("dev");
    await form.getByLabel(/^CV \(optional/).setInputFiles(PDF);
    await form.getByRole("button", { name: "Add candidate" }).click();
    await expect(page.getByTestId("add-candidate-outcome")).toContainText("Sara Fernando was added for Software Developer.");
    const create = state.calls.find((call) => call.path === "/data/recruitmentCandidates" && call.method === "POST").body;
    expect(create).toMatchObject({ name: "Sara Fernando", email: "sara@example.test", source: "Manual", status: "New" });
    const application = state.calls.find((call) => call.path === "/data/recruitmentApplications" && call.method === "POST").body;
    expect(application).toMatchObject({ candidateId: "new1", jobId: "dev" });
    const upload = state.calls.find((call) => call.path === "/upload").body;
    expect(upload).toMatchObject({ fileName: "nimal-cv.pdf", contentType: "application/pdf", candidateId: "new1", applicationId: "app1" });
    expect(Buffer.from(upload.base64, "base64").toString()).toBe("%PDF-1.4 fake test file");
  });

  test("a candidate with no email, no phone and no CV is not added (QA B-12)", async ({ page }) => {
    const state = freshState();
    await install(page, state);
    await page.goto("/recruitment/candidates");
    await page.getByRole("button", { name: "Add candidate", exact: true }).click({ timeout: 20000 });
    const form = page.getByRole("form", { name: "Add candidate" });
    await form.getByLabel("Name").fill("Nobody Contactable", { timeout: 20000 });
    await form.getByRole("button", { name: "Add candidate" }).click();
    await expect(page.getByTestId("add-candidate-outcome")).toContainText("Enter an email address or a phone number, or attach a CV");
    expect(state.calls.some((call) => call.path === "/data/recruitmentCandidates" && call.method === "POST")).toBe(false);
  });

  test("without a job the candidate is unassigned; a failed CV upload keeps the candidate and says so", async ({ page }) => {
    const state = freshState();
    state.uploadFails = true;
    await install(page, state);
    await page.goto("/recruitment/candidates");
    await page.getByRole("button", { name: "Add candidate", exact: true }).click({ timeout: 20000 });
    const form = page.getByRole("form", { name: "Add candidate" });
    await form.getByLabel("Name").fill("Kasun Silva", { timeout: 20000 });
    await form.getByLabel(/^CV \(optional/).setInputFiles(PDF);
    await form.getByRole("button", { name: "Add candidate" }).click();
    const outcome = page.getByTestId("add-candidate-outcome");
    await expect(outcome).toContainText("Kasun Silva was added without a job (listed under Unassigned Candidates), but the CV was not uploaded (Firebase Storage is not configured)");
    expect(state.candidates.some((candidate) => candidate.name === "Kasun Silva")).toBe(true);
    expect(state.calls.some((call) => call.path === "/data/recruitmentApplications" && call.method === "POST")).toBe(false);
  });

  test("invalid CV files are refused in the browser before anything is sent", async ({ page }) => {
    const state = freshState();
    await install(page, state);
    await page.goto("/recruitment/candidates");
    await page.getByRole("button", { name: "Add candidate", exact: true }).click({ timeout: 20000 });
    const form = page.getByRole("form", { name: "Add candidate" });
    await form.getByLabel("Name").fill("Test Person", { timeout: 20000 });
    await form.getByLabel(/^CV \(optional/).setInputFiles({ name: "cv.exe", mimeType: "application/octet-stream", buffer: Buffer.from("MZ") });
    await expect(form.getByRole("alert")).toContainText("Only PDF, DOC and DOCX CVs can be uploaded.");
    await expect(form.getByRole("button", { name: "Add candidate" })).toBeDisabled();
    await form.getByLabel(/^CV \(optional/).setInputFiles({ name: "big.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(5 * 1024 * 1024 + 1) });
    await expect(form.getByRole("alert")).toContainText("over the 5 MB limit");
    expect(state.calls.some((call) => call.method === "POST")).toBe(false);
  });
});

test.describe("unassigned candidates (desktop)", () => {
  test.use({ viewport: { width: 1366, height: 900 } });

  test("HR reviews the CV details, saves them, and assigns an open job after confirming", async ({ page }) => {
    const state = freshState();
    await install(page, state);
    await page.goto("/recruitment/unassigned");
    await expect(page.getByTestId("unassigned-row")).toHaveCount(1, { timeout: 20000 });
    await expect(page.getByTestId("unassigned-row")).toContainText("Ready for Review");
    await page.getByRole("link", { name: "Nimal Perera" }).click();
    await expect(page).toHaveURL(/\/recruitment\/candidates\/uc1\/cv-review$/);
    const details = page.getByLabel("Candidate details");
    await expect(details.getByLabel(/^Phone/)).toHaveValue("+94 77 123 4567");
    await expect(details).toContainText("From the CV: check");
    await expect(details.getByLabel(/^Years of experience/)).toHaveValue("4");
    await expect(page.getByLabel("AI analysis")).toContainText("AI analysis is not configured on the server (GEMINI_API_KEY, or GROQ_API_KEY)");
    await details.getByLabel(/^Address \/ location/).fill("Kandy");
    await page.getByRole("button", { name: "Save details" }).click();
    await expect.poll(() => state.calls.find((call) => call.path === "/candidates/uc1/cv-review" && call.method === "PUT")?.body)
      .toMatchObject({ name: "Nimal Perera", phone: "+94 77 123 4567", location: "Kandy", technicalSkills: "Node.js, PostgreSQL", yearsOfExperience: 4 });

    const assign = page.getByLabel("Assign to job");
    await assign.getByLabel("Open job", { exact: true }).selectOption("dev");
    await expect(page.getByTestId("assign-preview")).toContainText("Build web apps");
    let prompt = "";
    await page.getByRole("button", { name: "Create application for Software Developer" }).click();
    prompt = await answer(page, "dismiss");
    await expect.poll(() => prompt).toContain("other applications are not changed");
    expect(state.calls.some((call) => call.path === "/candidates/uc1/assign-job")).toBe(false);
    await page.getByRole("button", { name: "Create application for Software Developer" }).click();
    await answer(page, "accept");
    await expect.poll(() => state.calls.find((call) => call.path === "/candidates/uc1/assign-job")?.body).toEqual({ jobId: "dev" });
    await expect(page.getByText("Applications: Software Developer (To Be Reviewed)")).toBeVisible();
    await expect(assign.getByLabel("Open job", { exact: true }).locator("option", { hasText: "already applied" })).toHaveCount(1);
  });

  test("keeping a candidate unassigned marks them reviewed; search is kept in the address", async ({ page }) => {
    const state = freshState();
    state.candidates.push({ id: "uc2", name: "Amal Jay", email: "", status: "New", source: "Manual", createdAt: "2026-11-24T08:00:00.000Z" });
    await install(page, state);
    await page.goto("/recruitment/unassigned");
    await expect(page.getByTestId("unassigned-row")).toHaveCount(2, { timeout: 20000 });
    await page.getByPlaceholder("Name, email, phone, skills or CV text").fill("nimal");
    await page.getByPlaceholder("Name, email, phone, skills or CV text").press("Enter");
    await expect(page).toHaveURL(/q=nimal/);
    await expect(page.getByTestId("unassigned-row")).toHaveCount(1);
    await page.getByRole("link", { name: "Nimal Perera" }).click();
    await page.getByRole("button", { name: "Mark reviewed, keep unassigned" }).click({ timeout: 20000 });
    await expect.poll(() => state.calls.find((call) => call.path === "/candidates/uc1/unassigned-decision")?.body).toEqual({ action: "keep_unassigned" });
    await page.goBack();
    await expect(page).toHaveURL(/\/recruitment\/unassigned\?q=nimal/);
    await expect(page.getByTestId("unassigned-row")).toContainText("Reviewed");
  });
});

test.describe("unassigned candidates (mobile)", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the list and the review page fit a phone screen", async ({ page }) => {
    const state = freshState();
    await install(page, state);
    for (const path of ["/recruitment/unassigned", "/recruitment/candidates/uc1/cv-review", "/recruitment/candidates"]) {
      await page.goto(path);
      await page.waitForTimeout(1500);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, path).toBeLessThanOrEqual(0);
    }
  });
});
