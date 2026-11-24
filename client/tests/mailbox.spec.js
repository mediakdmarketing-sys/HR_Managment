import { test, expect } from "@playwright/test";
import { answer } from "./support/answer.js";

// Mail screen UI in a real browser. The /recruitment/mail API is answered by a small stateful
// fake inside this test, so no backend, mailbox or SMTP server is involved and nothing is sent.
// Server behaviour (threading, soft delete, delivery) is covered by server/test/recruitmentMailbox.test.js.
const BODY = "Hello, I am applying for the developer role. Full message body text for the reader.";

const freshState = () => ({
  boxes: [
    { id: "main", label: "Recruitment", address: "recruiting@example.test", main: true, canReceive: true, canSend: true },
    { id: "b", label: "Indeed / LinkedIn", address: "indeed@example.test", main: false, canReceive: true, canSend: true },
    { id: "c", label: "Other platforms", address: "platforms@example.test", main: false, canReceive: true, canSend: true },
  ],
  syncStatus: {
    mailboxes: [
      { mailboxId: "main", address: "recruiting@example.test", status: "Synced", connectionStatus: "ok", authStatus: "ok", lastAttemptAt: "2026-12-15T10:00:00.000Z", lastSuccessfulSyncAt: "2026-12-15T10:00:00.000Z", lastError: null, failureCount: 0, detectedCount: 3, processedCount: 3 },
      { mailboxId: "b", address: "indeed@example.test", status: "Synced", connectionStatus: "ok", authStatus: "ok", lastAttemptAt: "2026-12-15T10:00:00.000Z", lastSuccessfulSyncAt: "2026-12-15T10:00:00.000Z", lastError: null, failureCount: 0, detectedCount: 0, processedCount: 0 },
      { mailboxId: "c", address: "platforms@example.test", server: { host: "imap.example.test", port: 993, security: "SSL/TLS" }, lastErrorStage: "connecting", status: "Error", connectionStatus: "ok", authStatus: "failed", lastAttemptAt: "2026-12-15T10:05:00.000Z", lastSuccessfulSyncAt: null, lastError: "Synthetic IMAP failure", failureCount: 4, detectedCount: 0, processedCount: 0 },
    ],
  },
  received: [
    {
      kind: "received", id: "r1", threadId: "t1", mailboxId: "main", mailboxAddress: "recruiting@example.test", source: "Indeed", fromName: "Jane Applicant", fromEmail: "jane@example.test", toEmail: "recruiting@example.test",
      subject: "Application for Developer", date: "2026-11-24T09:00:00.000Z", isRead: false, deletedAt: null, body: BODY,
      processingStatus: "Processed", candidateId: "c1",
      attachments: [
        { fileName: "jane_cv.pdf", contentType: "application/pdf", size: 20480, stored: true, attachmentId: "att1", note: null },
        { fileName: "photo.zip", contentType: "application/zip", size: 1024, stored: false, attachmentId: null, note: "Not stored: only PDF, DOCX and TXT files are kept" },
      ],
    },
    {
      kind: "received", id: "r2", threadId: "t2", mailboxId: "b", mailboxAddress: "indeed@example.test", source: "LinkedIn", fromName: "Sam Seeker", fromEmail: "sam@example.test", toEmail: "indeed@example.test",
      subject: "Question about vacancy", date: "2026-11-20T09:00:00.000Z", isRead: true, deletedAt: null, body: "When is the deadline?",
      processingStatus: "Needs Review", processingNote: "No CV attachment found", attachments: [],
    },
  ],
  sent: [
    {
      kind: "sent", id: "s1", threadId: "t3", fromName: "Helen HR", fromEmail: "recruiting@example.test", toName: "Ann Other", toEmail: "ann@example.test",
      subject: "Interview invitation", date: "2026-11-22T09:00:00.000Z", isRead: true, deletedAt: null, status: "Simulated", simulated: true,
      body: "Please join us on Monday.", attachments: [],
    },
  ],
  calls: [],
});

const installApi = async (page, state) => {
  await page.addInitScript(() => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  });
  const all = () => [...state.received, ...state.sent];
  const find = (kind, id) => all().find((mail) => mail.kind === kind && mail.id === id);
  const summary = ({ body, ...rest }) => ({ ...rest, preview: body.slice(0, 40) });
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
    state.calls.push({ method, path, query: Object.fromEntries(url.searchParams), body: request.postDataJSON?.() ?? null });

    if (path === "/mail" && method === "GET") {
      const box = url.searchParams.get("box");
      const filter = url.searchParams.get("filter");
      const mailboxId = url.searchParams.get("mailboxId");
      const source = url.searchParams.get("source");
      let rows = box === "trash" ? all().filter((mail) => mail.deletedAt)
        : (box === "sent" ? state.sent : state.received).filter((mail) => !mail.deletedAt);
      if (filter === "unread") rows = rows.filter((mail) => !mail.isRead);
      if (mailboxId) rows = rows.filter((mail) => mail.mailboxId === mailboxId);
      if (source) rows = rows.filter((mail) => mail.source === source);
      const search = (url.searchParams.get("search") || "").toLowerCase();
      if (search) rows = rows.filter((mail) => `${mail.subject} ${mail.fromName} ${mail.toEmail}`.toLowerCase().includes(search));
      return json(rows.map(summary));
    }
    let match = path.match(/^\/mail\/([^/]+)\/([^/]+)$/);
    if (match && method === "GET") {
      const mail = find(match[1], match[2]);
      return json({ message: mail, thread: all().filter((item) => item.threadId === mail.threadId).sort((a, b) => a.date.localeCompare(b.date)) });
    }
    match = path.match(/^\/mail\/([^/]+)\/([^/]+)\/(read|trash|restore|reply)$/);
    if (match) {
      const mail = find(match[1], match[2]);
      if (match[3] === "read") mail.isRead = request.postDataJSON().isRead;
      if (match[3] === "trash") mail.deletedAt = "2026-11-25T10:00:00.000Z";
      if (match[3] === "restore") mail.deletedAt = null;
      if (match[3] === "reply") {
        const { body, dryRun } = request.postDataJSON();
        const reply = {
          kind: "sent", id: `s${state.sent.length + 10}`, threadId: mail.threadId, fromName: "Test HR", fromEmail: "recruiting@example.test",
          toName: mail.fromName, toEmail: mail.kind === "received" ? mail.fromEmail : mail.toEmail, subject: `Re: ${mail.subject}`,
          date: "2026-11-25T11:00:00.000Z", isRead: true, deletedAt: null, status: dryRun ? "Simulated" : "Sent", simulated: Boolean(dryRun),
          body, attachments: [],
        };
        state.sent.push(reply);
        return json({ status: reply.status, delivered: !dryRun, sentEmailId: reply.id });
      }
      return json({ kind: match[1], id: match[2] });
    }
    if (/^\/attachments\/[^/]+\/url$/.test(path)) return json({ url: "about:blank", disposition: url.searchParams.get("mode") === "preview" ? "inline" : "attachment" });
    if (path === "/status") return json({ firebase: true, database: "Firestore", groq: false, email: true, ghl: false, collections: [] });
    if (path === "/email/status") return json(state.syncStatus);
    if (/^\/email\/sync(\/|$)/.test(path) && method === "POST") {
      const id = path.split("/")[3];
      const result = (mailboxId) => (mailboxId === "c"
        ? { mailboxId, success: false, processedCount: 0, errorCount: 1, error: "The mail server rejected the login for platforms@example.test." }
        : { mailboxId, success: true, processedCount: mailboxId === "b" ? 2 : 0, errorCount: 0 });
      return json(id ? result(id) : { success: false, mailboxes: ["main", "b", "c"].map(result) });
    }
    if (path === "/notifications/unread-count") return json({ count: 0 });
    if (url.pathname.endsWith("/api/users/options")) return json({ countries: [], banksByCountry: {}, departments: [], roles: [], statuses: [], assignedTeamLeads: [] });
    if (url.pathname === "/api/mailboxes") return json(state.boxes);
    return json([]);
  });
};

const rows = (page) => page.getByTestId("mail-row");
const openInbox = async (page) => {
  await page.goto("/recruitment/conversations/mail-inbox");
  await expect(rows(page).first()).toBeVisible({ timeout: 20000 });
};

test.describe("mail screen (desktop)", () => {
  test.use({ viewport: { width: 1366, height: 900 } });

  test("the list shows sender, subject, date and unread state but not the full body", async ({ page }) => {
    const state = freshState();
    await installApi(page, state);
    await openInbox(page);
    await expect(rows(page)).toHaveCount(2);
    const first = rows(page).first();
    await expect(first).toContainText("Jane Applicant");
    await expect(first).toContainText("Application for Developer");
    await expect(first.locator(".subject-tag")).toHaveText("Subject");
    await expect(first.getByText("Unread")).toHaveCount(1);
    await expect(first.getByLabel("Has attachments")).toBeVisible();
    await expect(page.getByText(BODY)).toHaveCount(0);
    await expect(rows(page).nth(1)).toContainText("Needs review");
  });

  test("Central Inbox filters by mailbox and source and shows sync status", async ({ page }) => {
    const state = freshState();
    await installApi(page, state);
    await openInbox(page);
    const mailboxSelect = page.getByLabel("MailboxAll");
    const sourceSelect = page.getByLabel("Email sourceAll sources");
    await expect(mailboxSelect).toHaveValue("all");
    await expect(sourceSelect).toHaveValue("all");
    await expect(mailboxSelect).toContainText("All mailboxes");
    await expect(sourceSelect).toContainText("All sources");
    await expect(mailboxSelect).toContainText("Recruitment");
    await expect(sourceSelect).toContainText("Indeed");
    await expect(mailboxSelect).toContainText("Indeed / LinkedIn");
    await expect(sourceSelect).toContainText("LinkedIn");
    await expect(page.getByText("Other platforms: error")).toBeVisible();

    await mailboxSelect.selectOption("b");
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText("Sam Seeker");
    await mailboxSelect.selectOption("all");
    await sourceSelect.selectOption("Indeed");
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText("Jane Applicant");
  });

  test("each mailbox shows its real status, with the details behind it", async ({ page }) => {
    const state = freshState();
    await installApi(page, state);
    await openInbox(page);
    const panel = page.getByLabel("Mailbox sync status");
    await expect(panel.getByRole("button", { name: /Recruitment: Synced/ })).toBeVisible();
    await expect(panel.getByRole("button", { name: /Other platforms: Error/ })).toBeVisible();
    await panel.getByRole("button", { name: /Other platforms: Error/ }).click();
    const details = page.getByTestId("mailbox-status-details");
    await expect(page.getByTestId("mailbox-status-server")).toHaveText("imap.example.test:993 (SSL/TLS)");
    await expect(details).toContainText("Login: rejected");
    await expect(details).toContainText("Latest error: Synthetic IMAP failure");
    await expect(details).toContainText("Failed checks in a row: 4");
    await expect(details).not.toContainText("Last successful check: 2026");
    await panel.getByRole("button", { name: /Recruitment: Synced/ }).click();
    await expect(details).toContainText("Login: accepted");
    await expect(details).toContainText("New messages found: 3");
  });

  test("Check mailbox checks only the selected mailbox and reports what really happened", async ({ page }) => {
    const state = freshState();
    await installApi(page, state);
    await openInbox(page);
    await page.getByLabel("MailboxAll").selectOption("b");
    await page.getByRole("button", { name: "Check mailbox" }).click();
    await expect(page.getByText("Indeed / LinkedIn: checked, 2 messages saved.")).toBeVisible();
    expect(state.calls.filter((call) => call.method === "POST" && call.path.startsWith("/email/sync")).map((call) => call.path)).toEqual(["/email/sync/b"]);

    await page.getByLabel("MailboxAll").selectOption("c");
    await page.getByRole("button", { name: "Check mailbox" }).click();
    await expect(page.getByText(/Other platforms: The mail server rejected the login/)).toBeVisible();
    expect(state.calls.filter((call) => call.method === "POST" && call.path.startsWith("/email/sync")).map((call) => call.path)).toEqual(["/email/sync/b", "/email/sync/c"]);

    await page.getByLabel("MailboxAll").selectOption("all");
    await page.getByRole("button", { name: "Check mailbox" }).click();
    await expect(page.getByText(/Other platforms: The mail server rejected the login/).first()).toBeVisible();
    expect(state.calls.filter((call) => call.method === "POST" && call.path.startsWith("/email/sync")).at(-1).path).toBe("/email/sync");
  });

  test("opening an email shows the full body, attachments and marks it read; unread can be restored", async ({ page }) => {
    const state = freshState();
    await installApi(page, state);
    await openInbox(page);
    await rows(page).first().click();
    await expect(page.getByTestId("thread-message")).toContainText(BODY);
    await expect(page.getByText("From: Jane Applicant <jane@example.test>")).toBeVisible();
    await expect(page.getByText("To: recruiting@example.test")).toBeVisible();
    await expect(page.getByText("jane_cv.pdf")).toBeVisible();
    await expect(page.getByText(/only PDF, DOCX and TXT files are kept/)).toBeVisible();
    await expect.poll(() => state.calls.some((call) => call.path === "/mail/received/r1/read" && call.body.isRead === true)).toBe(true);
    // The reading view replaces the list (full width), so the list is not shown while reading.
    await expect(rows(page)).toHaveCount(0);

    await page.getByRole("button", { name: "Preview jane_cv.pdf" }).click();
    await expect.poll(() => state.calls.find((call) => call.path === "/attachments/att1/url")?.query.mode).toBe("preview");
    await page.getByRole("button", { name: "Download jane_cv.pdf" }).click();
    await expect.poll(() => state.calls.filter((call) => call.path === "/attachments/att1/url").map((call) => call.query.mode)).toEqual(["preview", "download"]);

    await page.getByRole("button", { name: "Mark unread" }).click();
    await expect.poll(() => state.received[0].isRead).toBe(false);
    await page.getByRole("button", { name: "Back to Inbox" }).click();
    await expect(rows(page).first().getByText("Unread")).toHaveCount(1);
  });

  test("Back returns to the list with the same filter and search", async ({ page }) => {
    const state = freshState();
    await installApi(page, state);
    await openInbox(page);
    await page.getByLabel("Filter").selectOption("needs-review");
    await page.getByPlaceholder("Search name, email, subject, candidate or job").fill("vacancy");
    await expect(rows(page)).toHaveCount(1);
    await rows(page).first().click();
    await expect(page.getByTestId("thread-message")).toContainText("When is the deadline?");
    await page.getByRole("button", { name: "Back to Inbox" }).click();
    await expect(page.getByLabel("Filter")).toHaveValue("needs-review");
    await expect(page.getByPlaceholder("Search name, email, subject, candidate or job")).toHaveValue("vacancy");
    await expect(rows(page)).toHaveCount(1);
  });

  test("compose and forward send through the server with test-only mode and confirmation", async ({ page }) => {
    const state = freshState();
    await installApi(page, state);
    await openInbox(page);
    await page.getByRole("button", { name: "New email" }).click();
    const form = page.getByRole("form", { name: "New email" });
    await form.getByLabel("Email address").fill("manager@example.test");
    await form.getByLabel("Subject").fill("Shortlist");
    await form.getByLabel("Message").fill("Please review.");
    let prompt = "";
    await form.getByRole("button", { name: "Send email" }).click();
    prompt = await answer(page, "dismiss");
    await expect.poll(() => prompt).toContain("Send this email to manager@example.test?");
    expect(state.calls.some((call) => call.path === "/mail/compose")).toBe(false);
    await form.getByLabel("Test only: record as simulated, do not send").check();
    await form.getByRole("button", { name: "Record test email" }).click();
    await expect.poll(() => state.calls.find((call) => call.path === "/mail/compose")?.body).toEqual({ to: "manager@example.test", subject: "Shortlist", body: "Please review.", dryRun: true });

    await rows(page).first().click();
    await page.getByRole("button", { name: "Forward" }).click();
    const forwardForm = page.getByRole("form", { name: "Forward" });
    await forwardForm.getByLabel("Forward to").fill("lead@example.test");
    await forwardForm.getByLabel("Test only: record as simulated, do not send").check();
    await forwardForm.getByRole("button", { name: "Record test forward" }).click();
    await expect.poll(() => state.calls.find((call) => call.path === "/mail/received/r1/forward")?.body).toEqual({ to: "lead@example.test", note: "", dryRun: true });
  });

  test("delete asks for confirmation, moves to Trash, and Restore brings the email back", async ({ page }) => {
    const state = freshState();
    await installApi(page, state);
    await openInbox(page);
    await rows(page).first().click();
    await page.getByRole("button", { name: "Delete" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Nothing is deleted");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    expect(state.received[0].deletedAt).toBeNull();

    await page.getByRole("button", { name: "Delete" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Move to Trash" }).click();
    await expect(rows(page)).toHaveCount(1);
    await page.getByRole("tab", { name: "Trash" }).click();
    await expect(rows(page)).toHaveCount(1);
    await rows(page).first().click();
    await page.getByRole("button", { name: "Restore" }).click();
    await expect.poll(() => state.received[0].deletedAt).toBeNull();
    await page.getByRole("tab", { name: /Inbox/ }).click();
    await expect(rows(page)).toHaveCount(2);
  });

  test("reply goes to the original sender with Re: subject; test-only replies are labelled simulated", async ({ page }) => {
    const state = freshState();
    await installApi(page, state);
    await openInbox(page);
    await rows(page).first().click();
    await page.getByRole("button", { name: "Reply" }).click();
    const form = page.getByRole("form", { name: "Reply" });
    await expect(form).toContainText("To: jane@example.test");
    await expect(form).toContainText("Subject: Re: Application for Developer");
    await form.getByPlaceholder("Write your reply").fill("Thanks Jane, are you free Tuesday?");
    await form.getByLabel("Test only: record as simulated, do not send").check();
    await form.getByRole("button", { name: "Record test reply" }).click();
    await expect.poll(() => state.calls.find((call) => call.path === "/mail/received/r1/reply")?.body).toEqual({ body: "Thanks Jane, are you free Tuesday?", dryRun: true });
    await expect(page.getByTestId("thread-message")).toHaveCount(2);
    await expect(page.getByTestId("thread-message").nth(1)).toContainText("Simulated: this message was recorded for testing and was not delivered");

    await page.getByRole("tab", { name: "Sent" }).click();
    await expect(rows(page)).toHaveCount(2);
    await expect(rows(page).filter({ hasText: "To: Jane Applicant" })).toContainText("Simulated — not sent");
  });

  test("a real reply asks for confirmation before sending", async ({ page }) => {
    const state = freshState();
    await installApi(page, state);
    await openInbox(page);
    await rows(page).first().click();
    await page.getByRole("button", { name: "Reply" }).click();
    await page.getByPlaceholder("Write your reply").fill("Real reply text");
    let prompt = "";
    await page.getByRole("button", { name: "Send reply" }).click();
    prompt = await answer(page, "dismiss");
    await expect.poll(() => prompt).toContain("Send this reply to jane@example.test?");
    expect(state.calls.some((call) => call.path.endsWith("/reply"))).toBe(false);

    await page.getByRole("button", { name: "Send reply" }).click();
    await answer(page, "accept");
    await expect.poll(() => state.calls.find((call) => call.path === "/mail/received/r1/reply")?.body).toEqual({ body: "Real reply text", dryRun: false });
  });

  test("Sent Mail route opens the Sent box with recipients; search is sent to the server", async ({ page }) => {
    const state = freshState();
    await installApi(page, state);
    await page.goto("/recruitment/conversations/mail-sent");
    await expect(rows(page).first()).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole("tab", { name: "Sent" })).toHaveAttribute("aria-selected", "true");
    await expect(rows(page).first()).toContainText("To: Ann Other");
    await page.getByRole("tab", { name: /Inbox/ }).click();
    await page.getByPlaceholder("Search name, email, subject, candidate or job").fill("vacancy");
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText("Question about vacancy");
    expect(state.calls.some((call) => call.path === "/mail" && call.query.search === "vacancy")).toBe(true);
  });
});

test.describe("mail screen (mobile)", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("list and reader take turns on small screens without horizontal scrolling", async ({ page }) => {
    const state = freshState();
    await installApi(page, state);
    await openInbox(page);
    await rows(page).first().click();
    await expect(page.getByTestId("thread-message")).toContainText(BODY);
    await expect(rows(page).first()).toBeHidden();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await page.getByRole("button", { name: "Back to Inbox" }).click();
    await expect(rows(page).first()).toBeVisible();
  });
});

test.describe("conversation reader", () => {
  test.use({ viewport: { width: 1366, height: 900 } });

  const addThread = (state) => {
    state.sent.push({ kind: "sent", id: "s2", threadId: "t1", fromName: "Helen HR", fromEmail: "recruiting@example.test", toName: "Jane Applicant", toEmail: "jane@example.test", subject: "Re: Application for Developer", date: "2026-11-24T10:00:00.000Z", isRead: true, deletedAt: null, status: "Sent", body: "Thanks Jane, could you send your portfolio?", attachments: [] });
    state.received.push({ kind: "received", id: "r3", threadId: "t1", fromName: "Jane Applicant", fromEmail: "jane@example.test", toEmail: "recruiting@example.test", subject: "Re: Application for Developer", date: "2026-11-25T08:00:00.000Z", isRead: false, deletedAt: null, body: "Here is my portfolio, attached.", processingStatus: "Processed", candidateId: "c1", attachments: [{ fileName: "portfolio.pdf", contentType: "application/pdf", size: 4096, stored: true, attachmentId: "att9", note: null }] });
  };

  test("the newest message is open and marked latest; older ones are collapsed in order and expand on demand", async ({ page }) => {
    const state = freshState();
    addThread(state);
    await installApi(page, state);
    await page.goto("/recruitment/conversations/mail-inbox");
    await page.getByTestId("mail-row").filter({ hasText: "Here is my portfolio" }).click({ timeout: 20000 });
    const messages = page.getByTestId("thread-message");
    await expect(messages).toHaveCount(3);
    await expect(messages.nth(0)).toHaveAttribute("data-collapsed", "true");
    await expect(messages.nth(1)).toHaveAttribute("data-collapsed", "true");
    await expect(messages.nth(2)).not.toHaveAttribute("data-collapsed", "true");
    await expect(messages.nth(2).getByTestId("latest-message")).toHaveText("Latest");
    await expect(messages.nth(2)).toContainText("Here is my portfolio, attached.");
    await expect(messages.nth(2).getByRole("button", { name: "Preview portfolio.pdf" })).toBeVisible();
    await expect(messages.nth(2).getByRole("button", { name: "Download portfolio.pdf" })).toBeVisible();
    await expect(messages.nth(0)).toContainText("Received");
    await expect(messages.nth(1)).toContainText("Sent");
    await expect(messages.nth(1)).toContainText("Thanks Jane, could you send your portfolio?");
    await expect(messages.nth(0)).not.toContainText("jane_cv.pdf");
    await messages.nth(0).getByRole("button").first().click();
    await expect(messages.nth(0)).toContainText(BODY);
    await expect(messages.nth(0).getByRole("button", { name: "Download jane_cv.pdf" })).toBeVisible();
    await page.getByRole("button", { name: "Expand all 3 messages" }).click();
    await expect(page.locator('[data-collapsed="true"]')).toHaveCount(0);
    await page.getByRole("button", { name: "Collapse older messages" }).click();
    await expect(page.locator('[data-collapsed="true"]')).toHaveCount(2);
    // Reply still goes to the sender of the opened message.
    await page.getByRole("button", { name: "Reply", exact: true }).first().click();
    await expect(page.getByRole("form", { name: "Reply" })).toContainText("jane@example.test");
  });

  test("Collapse older messages collapses everything except the latest, even when an older message was opened", async ({ page }) => {
    const state = freshState();
    addThread(state);
    await installApi(page, state);
    await page.goto("/recruitment/conversations/mail-inbox");
    await page.getByTestId("mail-row").filter({ hasText: "Hello, I am applying" }).first().click({ timeout: 20000 });
    const messages = page.getByTestId("thread-message");
    await expect(messages).toHaveCount(3);
    await page.getByRole("button", { name: "Expand all 3 messages" }).click();
    await expect(page.locator('[data-collapsed="true"]')).toHaveCount(0);
    await page.getByRole("button", { name: "Collapse older messages" }).click();
    await expect(page.locator('[data-collapsed="true"]')).toHaveCount(2);
    await expect(messages.nth(2)).not.toHaveAttribute("data-collapsed", "true");
    await expect(page.getByRole("button", { name: "Expand all 3 messages" })).toBeVisible();
    await page.getByRole("button", { name: "Expand all 3 messages" }).click();
    await expect(page.locator('[data-collapsed="true"]')).toHaveCount(0);
  });

  test("a long conversation opens on the newest message", async ({ page }) => {
    const state = freshState();
    for (let index = 0; index < 8; index += 1) {
      state.received.push({ kind: index % 2 ? "received" : "received", id: `long${index}`, threadId: "t1", fromName: "Jane Applicant", fromEmail: "jane@example.test", toEmail: "recruiting@example.test", subject: "Re: Application for Developer", date: `2026-11-2${5 + Math.floor(index / 4)}T0${index}:00:00.000Z`, isRead: true, deletedAt: null, body: `Message number ${index + 1}\n${"Long line of text. ".repeat(40)}`, processingStatus: "Processed", attachments: [] });
    }
    await installApi(page, state);
    await page.goto("/recruitment/conversations/mail-inbox");
    await page.getByTestId("mail-row").filter({ hasText: "Application for Developer" }).first().click({ timeout: 20000 });
    await expect(page.getByTestId("thread-message")).toHaveCount(9);
    const latest = page.locator('[data-latest="true"]');
    await expect(latest).toContainText("Message number 8");
    await expect(latest).toBeInViewport();
    await expect(page.locator('[data-collapsed="true"]')).toHaveCount(7, { timeout: 5000 });
  });
});
