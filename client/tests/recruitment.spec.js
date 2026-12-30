import { test, expect } from "@playwright/test";
import { answer } from "./support/answer.js";

const hourInNewYork = (iso) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", hourCycle: "h23" }).format(new Date(iso)));

// Recruitment screens in a real browser: interview scheduling, candidate CVs, AI analysis
// states, email templates and linking an email to a job. Every API call is answered by a
// stateful fake inside this test, so no backend, mailbox, AI provider or SMTP server is
// involved and nothing is sent. Server behaviour is covered by server/test/recruitmentWorkflow.test.js.

const freshState = () => ({
  calls: [],
  status: { firebase: true, database: "Firestore", groq: false, email: true, ghl: false, collections: [], timezone: "Asia/Colombo" },
  eligible: [
    { candidateId: "ann", name: "Ann Able", email: "ann@example.test", status: "New", upcomingInterviews: 0, applications: [{ applicationId: "app-ann", jobId: "dev", jobTitle: "Software Developer", status: "To Be Reviewed" }] },
    { candidateId: "ben", name: "Ben Bright", email: "ben@example.test", status: "Shortlisted", upcomingInterviews: 1, applications: [{ applicationId: "app-ben", jobId: "design", jobTitle: "Graphic Designer", status: "Shortlisted" }] },
    { candidateId: "cal", name: "Cal Clear", email: "cal@example.test", status: "New", upcomingInterviews: 0, applications: [] },
  ],
  candidates: [{ id: "ann", name: "Ann Able", email: "ann@example.test", status: "New" }],
  applications: [{ id: "app-ann", candidateId: "ann", jobId: "dev", status: "To Be Reviewed", acknowledgement: { status: "Not sent", reason: "Automatic acknowledgements are turned off" } }],
  jobs: [{ id: "dev", title: "Software Developer", status: "Open" }, { id: "design", title: "Graphic Designer", status: "Open" }],
  resumes: [{ resumeId: "r1", attachmentId: "att1", fileName: "ann_cv.docx", extension: ".docx", size: 20480, uploadedAt: "2026-11-24T09:00:00.000Z", applicationId: "app-ann", jobId: "dev", jobTitle: "Software Developer", hasText: true }],
  analyses: [],
  templates: [
    { kind: "application_acknowledgement", label: "Application received", trigger: "trigger text", name: "Application acknowledgement", placeholders: ["candidate_name","job_title","company_name","application_date","hr_contact"], optionalPlaceholders: ["hr_contact"], enabled: false, subject: "We received your application for {{job_title}}", body: "Dear {{candidate_name}},\nThank you.", version: 1, customized: false, updatedAt: null },
    { kind: "interview_invitation", label: "Interview scheduled", trigger: "trigger text", name: "Interview invitation", placeholders: ["candidate_name","job_title","company_name","interview_date","interview_time","timezone","duration","interview_mode","location_label","meeting_link","instructions","hr_contact"], optionalPlaceholders: ["hr_contact"], enabled: false, subject: "Interview: {{job_title}}", body: "Dear {{candidate_name}}, {{interview_date}} at {{interview_time}}", version: 1, customized: false, updatedAt: null },
    { kind: "candidate_shortlisted", label: "Candidate shortlisted", trigger: "trigger text", name: "Shortlisted notification", placeholders: ["candidate_name","job_title","company_name","application_date","hr_contact"], optionalPlaceholders: ["hr_contact"], enabled: false, subject: "Shortlisted for {{job_title}}", body: "Dear {{candidate_name}}", version: 1, customized: false, updatedAt: null },
    { kind: "bulk_interview_invitation", label: "Bulk interview invitation", managedBy: "bulk", trigger: "HR clicks Send Interview Email", name: "You Have Been Shortlisted for an Interview", placeholders: ["first_name","last_name","candidate_name","job_title","company_name","interview_date","interview_time","timezone","recruiter_name","recruiter_phone","hr_contact"], aliases: { FirstName: "first_name", LastName: "last_name", FullName: "candidate_name", Position: "job_title", CompanyName: "company_name", InterviewDate: "interview_date", InterviewTime: "interview_time", RecruiterName: "recruiter_name", RecruiterPhone: "recruiter_phone", candidateName: "candidate_name", jobTitle: "job_title", companyName: "company_name", date: "interview_date", time: "interview_time", hrContact: "hr_contact" }, optionalPlaceholders: ["recruiter_phone","hr_contact"], enabled: false, subject: "You Have Been Shortlisted for an Interview", body: "Hello {{FirstName}},\nPosition: {{Position}}\nProposed Interview Time: {{InterviewDate}} at {{InterviewTime}}\n{{CompanyName}}\n{{RecruiterName}}\n{{RecruiterPhone}}", version: 1, customized: false, updatedAt: null },
    { kind: "candidate_rejected", label: "Candidate rejected", trigger: "trigger text", name: "Rejection notification", placeholders: ["candidate_name","job_title","company_name","application_date","hr_contact"], optionalPlaceholders: ["hr_contact"], enabled: false, subject: "About {{job_title}}", body: "Dear {{candidate_name}}", version: 1, customized: false, updatedAt: null },
  ],
  mail: [{ kind: "received", id: "m1", threadId: "t1", fromName: "Kim Keen", fromEmail: "kim@example.test", toEmail: "recruiting@example.test", subject: "Job enquiry", date: "2026-11-24T09:00:00.000Z", isRead: true, deletedAt: null, body: "Do you have any openings?", processingStatus: "Needs Review", applicationId: null, attachments: [] }],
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
    if (!["xhr", "fetch"].includes(request.resourceType()) || url.pathname.startsWith("/src/") || url.pathname.startsWith("/node_modules/") || url.pathname.startsWith("/@")) {
      return route.continue();
    }
    if (url.host !== "localhost:5000") return route.abort();
    const json = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(status < 400 ? { success: true, data } : { success: false, message: data }) });
    const path = url.pathname.replace(/^\/api\/recruitment/, "");
    const method = request.method();
    const body = request.postDataJSON?.() ?? null;
    state.calls.push({ method, path, body, query: Object.fromEntries(url.searchParams) });

    if (path === "/status") return json(state.status);
    if (path === "/interviews/eligible-candidates") return json(state.eligible);
    if (path === "/interviews" && method === "POST") {
      return json(body.candidates.map((entry) => ({ candidateId: entry.candidateId, applicationId: entry.applicationId, created: true, interviewId: `i-${entry.candidateId}`,
        invitation: body.sendInvitation ? (state.invitationFailure ? { status: "Failed", reason: state.invitationFailure } : { status: body.dryRun ? "Simulated" : "Sent" }) : undefined })));
    }
    if (path === "/data/recruitmentCandidates") return json(state.candidates);
    if (path === "/data/recruitmentApplications") return json(state.applications);
    if (path === "/data/recruitmentJobs") return json(state.jobs);
    if (path === "/data/recruitmentAiResults") return json(state.analyses);
    if (/^\/candidates\/[^/]+\/resumes$/.test(path)) return json(state.resumes);
    if (path === "/attachments/att1/preview") return json({ fileName: "ann_cv.docx", kind: "text", text: "Ann Able\nSkills: React and Node.js", truncated: false });
    if (path.startsWith("/attachments/att1/url")) return json({ url: "about:blank", disposition: "attachment" });
    if (path === "/ai/candidate/ann") return json(state.analyses);
    if (path === "/ai/candidate/ann/analyze") return json("AI summaries are not available: no AI provider key is configured on the server (GEMINI_API_KEY, or GROQ_API_KEY).", 503);
    if (path === "/candidates/ann/hr-review") {
      return json({ candidate: { id: "ann", name: "Ann Able", email: "ann@example.test" }, applications: [{ applicationId: "app-ann", jobId: "dev", jobTitle: "Software Developer", appliedAt: "", source: "Manual", status: "Pending", statusUpdatedAt: "", statusUpdatedBy: "", statusHistory: [], cv: null, ai: null, scheduling: { eligible: false, reasons: [] } }] });
    }
    if (path === "/applications/app-ann/acknowledgement") {
      state.applications[0].acknowledgement = { status: "Sent", at: "2026-11-25T10:00:00.000Z" };
      return json({ status: "Sent" });
    }
    if (path === "/templates" && method === "GET") return json(state.templates);
    if (path === "/automation/settings" && method === "GET") return json({ hrContact: "", sampleValues: { candidate_name: "[Sample] Jane Applicant", job_title: "[Sample] Software Developer", company_name: "[Sample] Your company", first_name: "[Sample] Jane", interview_date: "[Sample] Monday, 30 November 2026", interview_time: "[Sample] 10:30 am", recruiter_name: "[Sample] Helen HR", recruiter_phone: "[Sample] +94 11 000 0000" }, placeholders: {} });
    if (path === "/automation/deliveries") return json([]);
    if (path === "/reminders/settings") return json({ offsetsMinutes: [1440, 60], hrInApp: true, hrEmail: true, candidateEmail: false, candidateWhatsapp: false });
    const templateMatch = path.match(/^\/templates\/([a-z_]+)$/);
    if (templateMatch && method === "PUT") {
      const index = state.templates.findIndex((template) => template.kind === templateMatch[1]);
      state.templates[index] = { ...state.templates[index], ...body, customized: true, updatedAt: "2026-11-25T10:00:00.000Z" };
      return json(state.templates[index]);
    }
    if (path === "/email/settings") return json({ imap: {}, smtp: {}, sync: {}, storage: {}, encryptionKeyStatus: "ok" });
    if (path === "/email/status") return json({});
    if (path === "/mail" && method === "GET") return json(state.mail.map(({ body: text, ...rest }) => ({ ...rest, preview: text })));
    if (path === "/mail/received/m1" && method === "GET") return json({ message: state.mail[0], thread: [state.mail[0]] });
    if (path === "/mail/received/m1/link") {
      state.mail[0] = { ...state.mail[0], applicationId: "app-kim", processingStatus: "Processed" };
      return json({ candidateId: "kim", applicationId: "app-kim", applicationCreated: true, acknowledgement: null });
    }
    if (url.pathname.endsWith("/api/users/options")) return json({ countries: [], banksByCountry: {}, departments: [], roles: [], statuses: [], assignedTeamLeads: [] });
    return json([]);
  });
};

test.use({ viewport: { width: 1366, height: 900 } });

test("interview scheduling shows every eligible candidate and schedules several at once", async ({ page }) => {
  const state = freshState();
  await install(page, state);
  await page.goto("/recruitment/schedule-manage/schedule-interview");
  await page.getByRole("button", { name: "Choose a time" }).click({ timeout: 20000 });
  await expect(page.getByTestId("eligible-candidate")).toHaveCount(3, { timeout: 20000 });
  await expect(page.getByTestId("eligible-count")).toContainText("3 of 3 eligible");
  await expect(page.getByText("1 upcoming interview")).toBeVisible();

  await page.getByPlaceholder("Search name, email or job").fill("design");
  await expect(page.getByTestId("eligible-candidate")).toHaveCount(1);
  await page.getByPlaceholder("Search name, email or job").fill("");
  await page.getByLabel("Filter by job").selectOption("dev");
  await expect(page.getByTestId("eligible-candidate")).toHaveCount(1);
  await page.getByLabel("Filter by job").selectOption("");

  await page.getByLabel("Select all shown").check();
  await expect(page.getByTestId("eligible-count")).toContainText("3 selected");
  await page.getByLabel("Date", { exact: true }).fill("2030-01-15");
  await page.getByLabel("Time", { exact: true }).fill("10:30");
  await page.getByRole("combobox", { name: /^Mode/ }).selectOption("In person");
  await expect(page.getByText("Address", { exact: true })).toBeVisible();
  await page.getByLabel("Address", { exact: true }).fill("12 Main Street, Colombo");
  await page.getByLabel("Instructions for the candidate").fill("Bring your ID.");
  // The interview automation is off, so the invitation starts unticked.
  await expect(page.getByLabel("Email an invitation to each candidate")).not.toBeChecked();
  await page.getByLabel("Email an invitation to each candidate").check();
  await page.getByLabel("Test only: record invitations as simulated, do not send").check();
  await page.getByRole("button", { name: "Schedule 3 interviews" }).click();

  const results = page.getByTestId("schedule-results");
  await expect(results).toContainText("Ann Able: scheduled · invitation simulated (not sent)");
  await expect(results).toContainText("Cal Clear: scheduled");
  const request = state.calls.find((call) => call.path === "/interviews" && call.method === "POST")?.body;
  expect(request).toBeTruthy();
  expect(request.candidates).toEqual([
    { candidateId: "ann", applicationId: "app-ann" },
    { candidateId: "ben", applicationId: "app-ben" },
    { candidateId: "cal", applicationId: null },
  ]);
  expect(hourInNewYork(request.scheduledAt)).toBe(10); // the user's default zone
  expect(request).toMatchObject({ mode: "In person", location: "12 Main Street, Colombo", instructions: "Bring your ID.", durationMinutes: 45, sendInvitation: true, dryRun: true });
});

test("real invitations need confirmation; past times are refused", async ({ page }) => {
  const state = freshState();
  await install(page, state);
  await page.goto("/recruitment/schedule-manage/schedule-interview");
  await page.getByRole("button", { name: "Choose a time" }).click({ timeout: 20000 });
  await expect(page.getByTestId("eligible-candidate")).toHaveCount(3, { timeout: 20000 });
  await page.getByLabel("Select Ann Able").check();
  await page.getByLabel("Email an invitation to each candidate").check();
  await page.getByLabel("Date", { exact: true }).fill("2020-01-15");
  await page.getByLabel("Time", { exact: true }).fill("10:30");
  await page.getByRole("button", { name: "Schedule 1 interview" }).click();
  await expect(page.getByRole("alert")).toContainText("The interview time is in the past.");

  await page.getByLabel("Date", { exact: true }).fill("2030-01-15");
  await page.getByRole("button", { name: "Schedule 1 interview" }).click();
  await expect(page.getByRole("alert")).toContainText("Enter the zoom meeting link: an invitation is never sent without it.");
  await page.getByLabel("Zoom meeting link", { exact: true }).fill("https://zoom.us/j/123456789");
  let prompt = "";
  await page.getByRole("button", { name: "Schedule 1 interview" }).click();
  prompt = await answer(page, "dismiss");
  await expect.poll(() => prompt).toContain("This emails real people");
  expect(state.calls.some((call) => call.path === "/interviews" && call.method === "POST")).toBe(false);
});

test("candidate page lists CVs with preview, and the acknowledgement status can be acted on", async ({ page }) => {
  const state = freshState();
  await install(page, state);
  await page.goto("/recruitment/candidates/ann");
  await expect(page.getByLabel("Candidate CVs")).toContainText("ann_cv.docx", { timeout: 20000 });
  await expect(page.getByLabel("Candidate CVs")).toContainText("for Software Developer");
  await expect(page.getByTestId("acknowledgement-status")).toContainText("Not sent · Automatic acknowledgements are turned off");
  await page.getByRole("button", { name: "Send now" }).click();
  await answer(page, "accept");
  await expect(page.getByTestId("acknowledgement-status")).toContainText("Acknowledgement email: Sent");

  await page.getByRole("link", { name: "Preview ann_cv.docx" }).click();
  await expect(page).toHaveURL(/\/recruitment\/resumes\/att1$/);
  await expect(page.getByTestId("resume-text")).toContainText("Skills: React and Node.js");
  await page.getByRole("button", { name: "Download" }).click();
  await expect.poll(() => state.calls.find((call) => call.path === "/attachments/att1/url")?.query.mode).toBe("download");
});

test("AI analysis explains when the provider is not configured and shows failure reasons", async ({ page }) => {
  const state = freshState();
  await install(page, state);
  await page.goto("/recruitment/candidates/ann/ai-analysis");
  await expect(page.getByTestId("ai-analysis-empty")).toContainText("no AI provider key is configured", { timeout: 20000 });
  await expect(page.getByRole("button", { name: "Analyse latest CV" })).toHaveCount(0);

  const failed = freshState();
  failed.status.groq = true;
  failed.analyses = [{ id: "ai1", candidateId: "ann", status: "Failed", errorCode: "AI_RATE_LIMITED", errorMessage: "The AI provider's usage limit was reached. Try again in a few minutes.", createdAt: "2026-11-25T09:00:00.000Z" }];
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await install(page, failed);
  await page.reload();
  await expect(page.getByTestId("ai-analysis-header")).toContainText("usage limit was reached", { timeout: 20000 });
  await expect(page.getByRole("button", { name: "Retry Analysis" })).toBeVisible();
  await expect(page.getByText("Summary", { exact: true })).toHaveCount(0);
});

test("email templates can be edited with a labelled sample preview and are saved", async ({ page }) => {
  const state = freshState();
  await install(page, state);
  await page.goto("/recruitment/conversations/email-templates");
  const section = page.getByLabel("Application received template");
  await expect(section).toBeVisible({ timeout: 20000 });
  const preview = page.getByTestId("application_acknowledgement-preview");
  await expect(preview).toContainText("PREVIEW · sample values");
  await expect(preview).toContainText("We received your application for [Sample] Software Developer");
  await section.getByLabel("Message").fill("Hello {{candidate_name}}, thanks for applying to {{job_title}}. {{salary}}");
  await expect(section.getByRole("alert")).toContainText("Unknown placeholder: {{salary}}");
  await expect(section.getByRole("button", { name: "Save template" })).toBeDisabled();
  await section.getByLabel("Message").fill("Hello {{candidate_name}}, thanks for applying to {{job_title}}.");
  await expect(preview).toContainText("Hello [Sample] Jane Applicant, thanks for applying to [Sample] Software Developer.");
  await section.getByRole("button", { name: "Save template" }).click();
  await expect.poll(() => state.calls.find((call) => call.method === "PUT")?.body).toEqual({
    name: "Application acknowledgement",
    enabled: false,
    subject: "We received your application for {{job_title}}",
    body: "Hello {{candidate_name}}, thanks for applying to {{job_title}}.",
  });
});

test("the bulk interview template accepts the PDF placeholders, previews them and saves", async ({ page }) => {
  const state = freshState();
  await install(page, state);
  await page.goto("/recruitment/conversations/email-templates");
  const section = page.getByLabel("Bulk interview invitation template");
  await expect(section).toBeVisible({ timeout: 20000 });
  await expect(section.getByRole("alert")).toHaveCount(0);
  const preview = page.getByTestId("bulk_interview_invitation-preview");
  for (const text of ["Hello [Sample] Jane,", "Position: [Sample] Software Developer", "Proposed Interview Time: [Sample] Monday, 30 November 2026 at [Sample] 10:30 am", "[Sample] Your company", "[Sample] Helen HR", "[Sample] +94 11 000 0000"]) {
    await expect(preview).toContainText(text);
  }
  await expect(preview).not.toContainText("{{");
  await expect(section.getByRole("button", { name: "{{RecruiterPhone}} (optional)", exact: true })).toBeVisible();
  for (const name of ["FirstName", "Position", "InterviewDate", "InterviewTime", "CompanyName", "RecruiterName"]) {
    await expect(section.getByRole("button", { name: `{{${name}}}`, exact: true })).toBeVisible();
  }
  await section.getByLabel("Message").fill("Hi {{firstname}} — {{Position}} at {{CompanyName}}. ");
  await section.getByRole("button", { name: "{{RecruiterName}}", exact: true }).click();
  await expect(section.getByLabel("Message")).toHaveValue("Hi {{firstname}} — {{Position}} at {{CompanyName}}. {{RecruiterName}}");
  await expect(preview).toContainText("Hi [Sample] Jane — [Sample] Software Developer at [Sample] Your company. [Sample] Helen HR");
  await expect(section.getByRole("alert")).toHaveCount(0);
  await section.getByLabel("Message").fill("Hi {{First Name}}, see you. [Company Name]");
  await expect(section.getByRole("alert")).toContainText("Unknown placeholders: {{First Name}}, [Company Name]");
  await expect(section.getByRole("button", { name: "Save template" })).toBeDisabled();
  await section.getByLabel("Message").fill("Hello {{FirstName}}, {{Position}} on {{InterviewDate}} at {{InterviewTime}}. {{CompanyName}} {{RecruiterName}} {{RecruiterPhone}}");
  await section.getByRole("button", { name: "Save template" }).click();
  await expect.poll(() => state.calls.find((call) => call.method === "PUT" && call.path === "/templates/bulk_interview_invitation")?.body.body)
    .toBe("Hello {{FirstName}}, {{Position}} on {{InterviewDate}} at {{InterviewTime}}. {{CompanyName}} {{RecruiterName}} {{RecruiterPhone}}");
});

test("automations are switched on one at a time with confirmation; the email settings page no longer holds templates", async ({ page }) => {
  const state = freshState();
  await install(page, state);
  await page.goto("/recruitment/conversations/email-templates");
  await expect(page.getByTestId("automation-row")).toHaveCount(4, { timeout: 20000 });
  await expect(page.getByTestId("automation-row").getByText("On", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Turn on Candidate rejected" }).click();
  await answer(page, "dismiss");
  expect(state.calls.some((call) => call.method === "PUT")).toBe(false);
  await page.getByRole("button", { name: "Turn on Candidate rejected" }).click();
  await answer(page, "accept");
  await expect.poll(() => state.calls.find((call) => call.method === "PUT" && call.path === "/templates/candidate_rejected")?.body.enabled).toBe(true);
  await expect(page.getByTestId("automation-row").filter({ hasText: "Candidate rejected" }).getByText("On", { exact: true })).toBeVisible();
  await expect(page.getByTestId("automation-row").filter({ hasText: "Candidate shortlisted" }).getByText("Off", { exact: true })).toBeVisible();
});

test("a Needs Review email can be linked to a job from the mail reader", async ({ page }) => {
  const state = freshState();
  await install(page, state);
  await page.goto("/recruitment/conversations/mail-inbox");
  await page.getByTestId("mail-row").first().click({ timeout: 20000 });
  const panel = page.getByTestId("link-to-job");
  await expect(panel).toBeVisible();
  await panel.getByLabel("Job").click();
  await expect(panel.getByLabel("Job").locator("option")).toHaveCount(3);
  await panel.getByLabel("Job").selectOption("design");
  await panel.getByRole("button", { name: "Link to job" }).click();
  await expect.poll(() => state.calls.find((call) => call.path === "/mail/received/m1/link")?.body).toEqual({ jobId: "design" });
  await expect(page.getByTestId("link-to-job")).toHaveCount(0);
});

test("a refused invitation shows its exact reason while the interview is kept", async ({ page }) => {
  const state = freshState();
  state.invitationFailure = "The recipient's mail server rejected the address; it may not exist or may be mistyped (SMTP 550 5.1.1)";
  await install(page, state);
  await page.goto("/recruitment/schedule-manage/schedule-interview");
  await page.getByRole("button", { name: "Choose a time" }).click({ timeout: 20000 });
  await expect(page.getByTestId("eligible-candidate")).toHaveCount(3, { timeout: 20000 });
  await page.getByLabel("Select Ann Able").check();
  await page.getByLabel("Email an invitation to each candidate").check();
  await page.getByLabel("Date", { exact: true }).fill("2030-01-15");
  await page.getByLabel("Time", { exact: true }).fill("10:30");
  await page.getByLabel("Zoom meeting link", { exact: true }).fill("https://zoom.us/j/123456789");
  await page.getByRole("button", { name: "Schedule 1 interview" }).click();
  await answer(page, "accept");
  await expect(page.getByText(/invitation failed \(The recipient's mail server rejected the address; it may not exist or may be mistyped \(SMTP 550 5\.1\.1\)\)/)).toBeVisible();
  expect(state.calls.filter((call) => call.path === "/interviews" && call.method === "POST")).toHaveLength(1);
});

test("a job can be closed after confirmation and reopened", async ({ page }) => {
  const state = freshState();
  await install(page, state);
  await page.goto("/recruitment/jobs");
  const row = page.locator("div.rounded-xl.border").filter({ has: page.getByRole("link", { name: "Software Developer", exact: true }) });
  await row.getByRole("button", { name: "Edit" }).click({ timeout: 20000 });
  await expect(page.getByLabel("Job status")).toHaveValue("Open");
  await page.getByLabel("Job status").selectOption("Closed");
  let prompt = "";
  await page.getByRole("button", { name: "Save", exact: true }).click();
  prompt = await answer(page, "dismiss");
  await expect.poll(() => prompt).toContain("New application emails are no longer matched to a closed job");
  expect(state.calls.some((call) => call.method === "PATCH" && call.path === "/data/recruitmentJobs/dev")).toBe(false);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await answer(page, "accept");
  await expect.poll(() => state.calls.find((call) => call.method === "PATCH" && call.path === "/data/recruitmentJobs/dev")?.body)
    .toEqual({ title: "Software Developer", description: "", requirements: "", status: "Closed" });
});

test("the templates page fits a phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = freshState();
  await install(page, state);
  await page.goto("/recruitment/conversations/email-templates");
  await expect(page.getByLabel("Automated email deliveries")).toBeVisible({ timeout: 20000 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("a candidate with several applications must have the interview's application chosen; deleted jobs cannot be picked", async ({ page }) => {
  const state = freshState();
  state.eligible[0].applications.push({ applicationId: "app-ann-2", jobId: "design", jobTitle: "Graphic Designer", status: "Shortlisted" });
  state.eligible[0].applications.push({ applicationId: "app-ann-3", jobId: "gone", jobTitle: "Unknown job", status: "To Be Reviewed", jobMissing: true });
  await install(page, state);
  await page.goto("/recruitment/schedule-manage/schedule-interview");
  await page.getByRole("button", { name: "Choose a time" }).click({ timeout: 20000 });
  await expect(page.getByTestId("eligible-candidate")).toHaveCount(3, { timeout: 20000 });
  await page.getByLabel("Select Ann Able").check();
  const choice = page.getByTestId("eligible-candidate").filter({ hasText: "Ann Able" }).getByRole("combobox");
  await expect(choice).toHaveValue("__choose__");
  await expect(choice.locator("option", { hasText: "Deleted job" })).toBeDisabled();
  await page.getByLabel("Date", { exact: true }).fill("2030-01-15");
  await page.getByLabel("Time", { exact: true }).fill("10:30");
  await page.getByRole("button", { name: "Schedule 1 interview" }).click();
  await expect(page.getByRole("alert")).toContainText("Choose which application the interview is for: Ann Able.");
  expect(state.calls.some((call) => call.path === "/interviews" && call.method === "POST")).toBe(false);
  await choice.selectOption("app-ann-2");
  await page.getByRole("button", { name: "Schedule 1 interview" }).click();
  await expect.poll(() => state.calls.find((call) => call.path === "/interviews" && call.method === "POST")?.body.candidates)
    .toEqual([{ candidateId: "ann", applicationId: "app-ann-2" }]);

  // Filtering by a job picks that job's application.
  await page.getByLabel("Filter by job").selectOption("design");
  await page.getByLabel("Select Ann Able").check();
  await expect(page.getByTestId("eligible-candidate").filter({ hasText: "Ann Able" }).getByRole("combobox")).toHaveValue("app-ann-2");
});

test("each section of Email Templates & Automation collapses and expands, and Collapse / Expand all work", async ({ page }) => {
  const state = freshState();
  await install(page, state);
  await page.goto("/recruitment/conversations/email-templates");
  const section = page.getByLabel("Application received template");
  await expect(section).toBeVisible({ timeout: 20000 });
  const toggle = section.getByRole("button", { name: /Application received/ }).first();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(section.getByLabel("Message")).toBeHidden();
  // Other sections are unaffected and the draft survives a collapse.
  await expect(page.getByRole("button", { name: /^Automations/ })).toHaveAttribute("aria-expanded", "true");
  await toggle.click();
  await expect(section.getByLabel("Message")).toBeVisible();

  await page.getByRole("button", { name: "Collapse all sections" }).click();
  for (const button of await page.locator("section[aria-label] h2 button[aria-expanded]").all()) {
    await expect(button).toHaveAttribute("aria-expanded", "false");
  }
  await expect(section.getByLabel("Message")).toBeHidden();
  await page.getByRole("button", { name: "Expand all sections" }).click();
  await expect(section.getByLabel("Message")).toBeVisible();
  await page.getByRole("button", { name: /^Automations/ }).click();
  await expect(page.getByRole("button", { name: /^Automations/ })).toHaveAttribute("aria-expanded", "false");
});

test("an AI analysis keeps languages apart, lists items separately and separates CV facts from AI judgement", async ({ page }) => {
  const state = freshState();
  state.analyses = [{
    id: "x1", candidateId: "ann", status: "Completed", createdAt: "2026-12-01T00:00:00.000Z", provider: "gemini", summaryProvider: "groq",
    result: {
      candidateProfile: { name: "Fictional Person" },
      education: { degrees: ["BSc"], institutions: ["Example University"], fields: ["Computer Science", "Software Engineering"] },
      experience: { totalYears: null, yearsBasis: "not_determinable", yearsNote: "Not determined: the CV does not state it.", companies: ["Blue Lamp Studios", "Example Widgets Ltd"], roles: ["Developer"] },
      skills: { programmingLanguages: ["Python"], languages: ["Sinhala", "Tamil"], spokenLanguages: ["English"], technical: ["React"], soft: ["Teamwork"] },
      jobMatches: [
        { jobTitle: "Software Developer", isAppliedJob: true, matchScore: 70, recommendation: "Consider", matchingSkills: ["Python", "React"], missingSkills: ["AWS"], inferredSkills: ["Cloud"], summary: "Fictional explanation." },
        { jobTitle: "Graphic Designer", isAppliedJob: false, matchScore: 10, recommendation: "Not Suitable", matchingSkills: [], missingSkills: ["Photoshop"], summary: "Little overlap." },
      ],
      overallSummary: "Fictional summary.", strengths: ["Python"], developmentAreas: ["Cloud platforms"], inferred: [{ section: "technical", value: "Kubernetes" }],
    },
  }];
  await install(page, state);
  await page.goto("/recruitment/candidates/ann/ai-analysis");
  const skills = page.getByRole("region", { name: "Skills", exact: true });
  await expect(skills).toBeVisible({ timeout: 20000 });
  const listUnder = (title) => skills.locator("div", { has: page.getByRole("heading", { name: title, exact: true }) }).last().getByRole("listitem");
  await expect(listUnder("Programming Languages")).toHaveText(["Python"]);
  await expect(listUnder("Spoken Languages")).toHaveText(["English", "Sinhala", "Tamil"]);
  await expect(skills).toContainText("From the CV");
  await expect(page.getByTestId("experience-years")).toContainText("Not determined");
  const education = page.getByRole("region", { name: "Education" });
  await expect(education.getByRole("listitem").filter({ hasText: "Engineering" })).toHaveText("Software Engineering");
  const applied = page.getByRole("region", { name: "Applied job match" });
  await expect(applied).toContainText("AI assessment (inferred)");
  await expect(applied).toContainText("Judged related by AI (not written in the CV)");
  await expect(page.getByRole("region", { name: "Alternative roles" })).toContainText("Why this score");
  await expect(page.getByRole("region", { name: "Not found in the CV" })).toContainText("Kubernetes (technical skill)");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
