import { test, expect } from "@playwright/test";

// Applicant Ranking and the interview email composer in a real browser. The recruitment API
// is a stateful fake inside this test: no backend or SMTP server is involved and nothing is
// sent. Server behaviour (BCC privacy, statuses, bounces) is covered by
// server/test/recruitmentCommunication.test.js.

const MAILBOX = "recruiting@example.test";
const freshState = () => ({
  calls: [],
  applicants: [
    { candidateId: "ben", applicationId: "a2", rank: 1, name: "Ben Bright", email: "ben@example.test", hasValidEmail: true, score: 88, analysisStatus: "Completed", applicationStatus: "To Be Reviewed", interviewEmail: null },
    { candidateId: "ann", applicationId: "a1", rank: 2, name: "Ann Able", email: "ann@example.test", hasValidEmail: true, score: 72, analysisStatus: "Completed", applicationStatus: "Shortlisted", interviewEmail: { status: "Sent", sentAt: "2026-11-24T09:00:00.000Z" } },
    { candidateId: "cal", applicationId: "a3", rank: 3, name: "Cal Clear", email: "cal@example.test", hasValidEmail: true, score: 51, analysisStatus: "Completed", applicationStatus: "To Be Reviewed", interviewEmail: { status: "Failed", reason: "Bounced" } },
    { candidateId: "dan", applicationId: "a4", rank: null, name: null, email: "dan@", hasValidEmail: false, score: null, analysisStatus: "Not analysed", applicationStatus: "Shortlisted", interviewEmail: null },
  ],
});
const template = {
  kind: "bulk_interview_invitation", name: "Bulk interview invitation", managedBy: "bulk", enabled: false, version: 1,
  placeholders: ["first_name", "last_name", "candidate_name", "job_title", "company_name", "interview_date", "interview_time", "timezone", "recruiter_name", "recruiter_phone", "hr_contact"],
  aliases: { FirstName: "first_name", LastName: "last_name", FullName: "candidate_name", Position: "job_title", CompanyName: "company_name", InterviewDate: "interview_date", InterviewTime: "interview_time", RecruiterName: "recruiter_name", RecruiterPhone: "recruiter_phone" },
  subject: "You Have Been Shortlisted for an Interview",
  body: "Hello {{FirstName}},\n\nYou have been shortlisted for the {{Position}} position.\n\nProposed Interview Time: {{InterviewDate}} at {{InterviewTime}} ({{timezone}})\n\nThank you,\n{{CompanyName}}\n{{RecruiterName}}",
};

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
    state.calls.push({ method, path, body });

    if (path === "/status") return json({ firebase: true, database: "Firestore", groq: false, email: true, ghl: false, collections: [], timezone: "Asia/Colombo" });
    if (path === "/communication/status") return json({ email: { configured: true, provider: "SMTP", fromAddress: MAILBOX }, message: { configured: false, provider: "GoHighLevel (LeadConnector) SMS", channel: "SMS", missing: ["GHL_TOKEN", "GHL_LOCATION_ID"] }, whatsapp: { configured: false, missing: ["WHATSAPP_ACCESS_TOKEN"] } });
    if (path === "/data/recruitmentJobs") return json([{ id: "dev", title: "Software Developer", status: "Open" }, { id: "des", title: "Graphic Designer", status: "Open" }]);
    if (path === "/jobs/dev/ranking") return json({ job: { id: "dev", title: "Software Developer", status: "Open" }, applicants: state.applicants });
    if (path === "/templates") return json([template]);
    if (path === "/campaigns/preview") {
      const ids = body.candidateIds;
      const recipients = state.applicants.filter((row) => ids.includes(row.candidateId)).map((row) => ({
        candidateId: row.candidateId, name: row.name || row.email, email: row.email, jobTitle: "Software Developer",
        emailDecision: row.hasValidEmail ? { eligible: true, reason: null } : { eligible: false, reason: "Invalid email address" }, messageDecision: null,
      }));
      const emailCount = recipients.filter((row) => row.emailDecision.eligible).length;
      return json({
        summary: { selected: recipients.length, eligible: emailCount, excluded: recipients.length - emailCount, emailCount, messageCount: 0, deliveryAttempts: emailCount, smsSegments: 0 },
        channelsReady: { email: true, message: null },
        messaging: { configured: false, provider: "GoHighLevel (LeadConnector) SMS", missing: [] },
        dryRun: body.dryRun,
        addressing: { from: MAILBOX, to: MAILBOX, bccCount: emailCount, bccPerEmail: 1 },
        sample: { name: "Ben Bright", email: { subject: body.subject, body: "Hello Ben,\n\nYou have been shortlisted for the Software Developer position." }, message: null },
        recipients,
      });
    }
    if (path === "/campaigns" && method === "POST") return json({ id: "c-new", created: true }, 201);
    if (url.pathname.endsWith("/api/users/options")) return json({ countries: [], banksByCountry: {}, departments: [], roles: [], statuses: [], assignedTeamLeads: [] });
    return json([]);
  });
};

test.describe("applicant ranking (desktop)", () => {
  test.use({ viewport: { width: 1366, height: 900 } });

  test("ranked by real AI score; unanalysed listed separately; interview email status shown", async ({ page }) => {
    const state = freshState();
    await install(page, state);
    await page.goto("/recruitment/applicant-ranking?jobId=dev");
    await expect(page.getByTestId("ranking-row")).toHaveCount(4, { timeout: 20000 });
    const rows = page.getByTestId("ranking-row");
    await expect(rows.nth(0)).toContainText("Ben Bright");
    await expect(rows.nth(0)).toContainText("88%");
    await expect(rows.nth(1)).toContainText("Sent");
    await expect(rows.nth(1).getByTestId("interview-email-sent-at")).toContainText(/Sent .*2026/);
    await expect(rows.nth(2)).toContainText("Failed");
    await expect(rows.nth(2)).toContainText("Bounced");
    await expect(page.getByText("Not ranked: no completed AI analysis (1)")).toBeVisible();
    await expect(rows.nth(3)).toContainText("Not analysed");
    await expect(rows.nth(3)).toContainText("Name not confirmed");
    await expect(rows.nth(3)).not.toContainText("%");
    await expect(page.getByRole("button", { name: /Send WhatsApp/ })).toBeDisabled();
    await expect(page.getByTestId("whatsapp-note")).toContainText("WhatsApp is not configured.");
  });

  test("Top N, all shortlisted and individual selection update the selected count", async ({ page }) => {
    const state = freshState();
    await install(page, state);
    await page.goto("/recruitment/applicant-ranking?jobId=dev");
    await expect(page.getByTestId("selected-count")).toHaveText("Selected: 0 Candidates", { timeout: 20000 });
    await expect(page.getByRole("button", { name: "Send Interview Email" })).toBeDisabled();
    await page.getByRole("button", { name: "Top 5", exact: true }).click();
    await expect(page.getByTestId("selected-count")).toHaveText("Selected: 3 Candidates");
    await expect(page.getByLabel("Select Ann Able")).toBeChecked();
    await expect(page.getByLabel("Select dan@")).not.toBeChecked();
    await page.getByLabel("Select Ann Able").uncheck();
    await expect(page.getByTestId("selected-count")).toHaveText("Selected: 2 Candidates");
    await page.getByRole("button", { name: "All shortlisted" }).click();
    await expect(page.getByTestId("selected-count")).toHaveText("Selected: 2 Candidates");
    await expect(page.getByLabel("Select Ann Able")).toBeChecked();
    await expect(page.getByLabel("Select dan@")).toBeChecked();
    await page.getByRole("button", { name: "Top 25", exact: true }).click();
    await expect(page.getByTestId("selected-count")).toHaveText("Selected: 3 Candidates");
    await page.getByLabel("Select all applicants").check();
    await expect(page.getByTestId("selected-count")).toHaveText("Selected: 4 Candidates");
    await page.getByRole("button", { name: "Clear", exact: true }).click();
    await page.getByLabel("Select Ben Bright").check();
    await expect(page.getByTestId("selected-count")).toHaveText("Selected: 1 Candidate");
  });

  test("interview email: template, preview with From / To / BCC count, explicit confirmation, one send", async ({ page }) => {
    const state = freshState();
    await install(page, state);
    await page.goto("/recruitment/applicant-ranking?jobId=dev");
    await page.getByRole("button", { name: "Top 10", exact: true }).click({ timeout: 20000 });
    await page.getByRole("button", { name: "Send Interview Email" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByTestId("composer-addressing")).toContainText(MAILBOX);
    await expect(dialog.getByTestId("composer-addressing")).toContainText("only their own address in BCC");
    await expect(dialog.getByLabel("Subject")).toHaveValue("You Have Been Shortlisted for an Interview");
    await expect(dialog.getByLabel("Message")).toHaveValue(/Hello \{\{FirstName\}\}/);
    await dialog.getByLabel("Subject").fill("Interview invitation: Software Developer");
    await dialog.getByLabel(/Proposed interview time/).fill("2026-12-01T10:00");
    await dialog.getByRole("button", { name: "Preview" }).click();
    await expect(dialog.getByTestId("bcc-count")).toHaveText("3");
    await expect(dialog.getByTestId("composer-recipient")).toHaveCount(3);
    await expect(dialog.getByTestId("composer-sample")).toContainText("Hello Ben,");
    const previewBody = state.calls.find((call) => call.path === "/campaigns/preview").body;
    expect(previewBody).toMatchObject({ campaignType: "interview_invitation", channel: "email", recipientGroup: "manual", jobId: "dev", candidateIds: ["ben", "ann", "cal"], subject: "Interview invitation: Software Developer", dryRun: false });
    expect(previewBody.proposedInterviewAt).toMatch(/^2026-1[12]-\d\dT\d\d:\d\d:00\.000Z$/);
    expect(state.calls.some((call) => call.path === "/campaigns" && call.method === "POST")).toBe(false);

    await dialog.getByRole("button", { name: "Send Interview Email" }).click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toContainText("You are about to send an interview invitation to 3 candidates. Continue?");
    await expect(confirm).toContainText("Application statuses are not changed");
    await confirm.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByTestId("composer-done")).toContainText("Sending has started");
    const sends = state.calls.filter((call) => call.path === "/campaigns" && call.method === "POST");
    expect(sends).toHaveLength(1);
    expect(sends[0].body).toMatchObject({ confirmed: true, campaignType: "interview_invitation", candidateIds: ["ben", "ann", "cal"], dryRun: false });
    expect(sends[0].body.confirmationKey).toMatch(/^[A-Za-z0-9-]{8,100}$/);
  });

  test("PDF placeholders are offered and accepted; unknown ones block the preview; a missing proposed time is flagged", async ({ page }) => {
    const state = freshState();
    await install(page, state);
    await page.goto("/recruitment/applicant-ranking?jobId=dev");
    await page.getByLabel("Select Ben Bright").check({ timeout: 20000 });
    await page.getByRole("button", { name: "Send Interview Email" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Message")).toHaveValue(/Hello \{\{FirstName\}\}/);
    await expect(dialog.getByTestId("composer-unknown")).toHaveCount(0);
    const chips = dialog.getByLabel("Placeholders");
    for (const name of ["FirstName", "LastName", "FullName", "Position", "CompanyName", "InterviewDate", "InterviewTime", "RecruiterName", "RecruiterPhone"]) {
      await expect(chips.getByRole("button", { name: `{{${name}}}`, exact: true })).toBeVisible();
    }
    await expect(dialog.getByTestId("proposed-time-warning")).toBeVisible();
    await dialog.getByLabel(/Proposed interview time/).fill("2026-12-01T10:00");
    await expect(dialog.getByTestId("proposed-time-warning")).toHaveCount(0);

    await dialog.getByLabel("Message").fill("Hi {{Firstname}}, {{Salary}} and {{First Name}}. [Recruiter Name]");
    await expect(dialog.getByTestId("composer-unknown")).toContainText("{{Salary}}, {{First Name}}, [Recruiter Name]");
    await expect(dialog.getByTestId("composer-unknown")).not.toContainText("Firstname");
    await expect(dialog.getByRole("button", { name: "Preview" })).toBeDisabled();
    await dialog.getByLabel("Message").fill("Hi ");
    await chips.getByRole("button", { name: "{{FirstName}}", exact: true }).click();
    await chips.getByRole("button", { name: "{{RecruiterPhone}}", exact: true }).click();
    await expect(dialog.getByLabel("Message")).toHaveValue("Hi {{FirstName}}{{RecruiterPhone}}");
    await expect(dialog.getByTestId("composer-unknown")).toHaveCount(0);
    await dialog.getByRole("button", { name: "Preview" }).click();
    expect(state.calls.find((call) => call.path === "/campaigns/preview").body.emailBody).toBe("Hi {{FirstName}}{{RecruiterPhone}}");
  });

  test("cancelling the confirmation sends nothing; a test run is labelled", async ({ page }) => {
    const state = freshState();
    await install(page, state);
    await page.goto("/recruitment/applicant-ranking?jobId=dev");
    await page.getByLabel("Select Ben Bright").check({ timeout: 20000 });
    await page.getByRole("button", { name: "Send Interview Email" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Subject")).toHaveValue("You Have Been Shortlisted for an Interview");
    await dialog.getByLabel("Test only: record as Simulated, contact nobody").check();
    await dialog.getByRole("button", { name: "Preview" }).click();
    await dialog.getByRole("button", { name: "Send Interview Email" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
    expect(state.calls.some((call) => call.path === "/campaigns" && call.method === "POST")).toBe(false);
    await dialog.getByRole("button", { name: "Send Interview Email" }).click();
    await expect(page.getByRole("alertdialog")).toContainText("Test run: nobody is contacted.");
    await page.getByRole("alertdialog").getByRole("button", { name: "Continue" }).click();
    await expect(page.getByTestId("composer-done")).toContainText("Test run");
    expect(state.calls.find((call) => call.path === "/campaigns" && call.method === "POST").body.dryRun).toBe(true);
  });
});

// PDF §21 success criteria: View AI Ranking -> Select Top 25 -> Send Interview Email -> Edit ->
// Preview -> Confirm -> one logical send; invalid addresses are left out with the reason.
const manyApplicants = () => {
  const state = freshState();
  state.applicants = Array.from({ length: 30 }, (_, index) => ({
    candidateId: `c${index + 1}`, applicationId: `a${index + 1}`, rank: index + 1, name: `Candidate ${index + 1}`,
    email: index === 4 ? "broken@" : `candidate${index + 1}@example.test`, hasValidEmail: index !== 4, score: 99 - index,
    analysisStatus: "Completed", applicationStatus: "Shortlisted", interviewEmail: null,
  }));
  return state;
};

test.describe("applicant ranking: success criteria (desktop)", () => {
  test.use({ viewport: { width: 1366, height: 900 } });

  test("Top 25 to one confirmed send, with the invalid address left out", async ({ page }) => {
    const state = manyApplicants();
    await install(page, state);
    await page.goto("/recruitment/applicant-ranking?jobId=dev");
    await expect(page.getByTestId("page-range")).toHaveText("Showing 1–25 of 30 applicants", { timeout: 20000 });
    await expect(page.getByTestId("ranking-row")).toHaveCount(25);
    await page.getByRole("button", { name: "Top 25", exact: true }).click();
    await expect(page.getByTestId("selected-count")).toHaveText("Selected: 25 Candidates");
    await page.getByRole("button", { name: "Send Interview Email" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Message").fill(["Hello {{FirstName}},", "", "Please reply with your availability.", "", "{{CompanyName}}"].join("\n"));
    await dialog.getByRole("button", { name: "Preview" }).click();
    await expect(dialog.getByTestId("bcc-count")).toHaveText("24");
    await expect(dialog.getByTestId("composer-recipient").filter({ hasText: "Candidate 5" })).toContainText("Invalid email address");
    await dialog.getByRole("button", { name: "Send Interview Email" }).click();
    await expect(page.getByRole("alertdialog")).toContainText("You are about to send an interview invitation to 24 candidates. Continue?");
    await page.getByRole("alertdialog").getByRole("button", { name: "Continue" }).click();
    await expect(page.getByTestId("composer-done")).toBeVisible();
    const sends = state.calls.filter((call) => call.path === "/campaigns" && call.method === "POST");
    expect(sends).toHaveLength(1);
    expect(sends[0].body.candidateIds).toHaveLength(25);
    expect(sends[0].body.emailBody).toContain("Please reply with your availability.");
  });
});

test.describe("applicant ranking (mobile)", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the ranking page fits a phone screen", async ({ page }) => {
    const state = freshState();
    await install(page, state);
    await page.goto("/recruitment/applicant-ranking?jobId=dev");
    await expect(page.getByTestId("ranking-row")).toHaveCount(4, { timeout: 20000 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("the interview email flow works on a phone and the dialogs fit the screen", async ({ page }) => {
    const state = freshState();
    await install(page, state);
    await page.goto("/recruitment/applicant-ranking?jobId=dev");
    await page.getByRole("button", { name: "Top 5", exact: true }).click({ timeout: 20000 });
    await page.getByRole("button", { name: "Send Interview Email" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Subject")).toHaveValue("You Have Been Shortlisted for an Interview");
    const box = await dialog.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await dialog.getByRole("button", { name: "Preview" }).click();
    await expect(dialog.getByTestId("bcc-count")).toHaveText("3");
    await dialog.getByRole("button", { name: "Send Interview Email" }).scrollIntoViewIfNeeded();
    await dialog.getByRole("button", { name: "Send Interview Email" }).click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toContainText("3 candidates");
    const confirmBox = await confirm.boundingBox();
    expect(confirmBox.x + confirmBox.width).toBeLessThanOrEqual(390);
    await confirm.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByTestId("composer-done")).toBeVisible();
    expect(state.calls.filter((call) => call.path === "/campaigns" && call.method === "POST")).toHaveLength(1);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

test("an unexpected ranking response shows an error instead of breaking the page", async ({ page }) => {
  const state = freshState();
  await install(page, state);
  await page.route("**/api/recruitment/jobs/dev/ranking", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data: [] }) }));
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/recruitment/applicant-ranking?jobId=dev");
  await expect(page.getByRole("alert")).toContainText("The ranking could not be loaded.", { timeout: 20000 });
  expect(errors).toEqual([]);
});
