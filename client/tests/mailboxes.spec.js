import { test, expect } from "@playwright/test";
import { answer } from "./support/answer.js";

// Recruitment → Mailboxes against a fake API. No mail server is contacted; access rules and mail
// handling are tested on the server (server/test/mailboxes.test.js).

const BOXES = [
  { id: "main", label: "Main recruitment mailbox", address: "recruiting@example.test", main: true, canReceive: true, canSend: true },
  { id: "careers", label: "Careers", address: "careers@example.test", main: false, canReceive: true, canSend: true },
  { id: "outbound", label: "Outbound only", address: "out@example.test", main: false, canReceive: false, canSend: true },
];
const row = (uid, subject, from) => ({ uid, folder: "inbox", subject, from: { name: "", address: from }, to: [{ name: "", address: "x@example.test" }], date: "2026-12-07T04:30:00.000Z", seen: false });
const MAIL = { main: [row(1, "Application via Indeed", "indeed@example.test")], careers: [row(3, "My CV", "jane@example.test")] };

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
    const method = request.method();
    const at = url.pathname.replace(/^\/api/, "");
    const json = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(status < 400 ? { success: true, data } : { success: false, message: data }) });
    if (method !== "GET") state.writes.push({ method, path: at, body: request.postDataJSON() });
    if (at === "/mailboxes") return json(BOXES);
    const attachment = at.match(/^\/mailboxes\/[^/]+\/messages\/\d+\/attachments\/\d+$/);
    if (attachment) return route.fulfill({ status: 200, contentType: "application/octet-stream", headers: { "Content-Disposition": "attachment" }, body: "cv" });
    const list = at.match(/^\/mailboxes\/([^/]+)\/messages$/);
    if (list) {
      if (list[1] === state.broken) return json("The mail server did not accept the login for this mailbox. Check its app password in Email Settings.", 502);
      const messages = url.searchParams.get("folder") === "sent" ? [] : MAIL[list[1]] || [];
      return json({ mailboxId: list[1], page: 1, pageSize: 25, total: messages.length, messages });
    }
    const open = at.match(/^\/mailboxes\/([^/]+)\/messages\/(\d+)$/);
    if (open) {
      const item = MAIL[open[1]].find((entry) => entry.uid === Number(open[2]));
      return json({
        mailboxId: open[1], uid: item.uid, folder: "inbox", subject: item.subject, from: item.from, replyAddress: "jane.replies@example.test", to: item.to, cc: [], date: item.date,
        text: "Please see attached.\n<img src=x onerror=alert(1)>",
        attachments: [{ index: 0, fileName: "cv.pdf", contentType: "application/pdf", size: 2048 }], conversation: [],
      });
    }
    if (/\/reply$/.test(at)) return json({ from: "careers@example.test", to: "jane@example.test", savedToSent: true }, 201);
    if (/\/send$/.test(at)) return json({ from: "careers@example.test", to: "pat@example.test", savedToSent: true }, 201);
    if (at === "/recruitment/status") return json({ firebase: true, database: "Firestore", email: false, collections: [] });
    return json([]);
  });
};
const fresh = () => ({ errors: [], writes: [], broken: "" });

test("switch mailboxes, read a message as plain text, download and reply from that mailbox", async ({ page }) => {
  const state = fresh();
  await install(page, state);
  await page.goto("/recruitment/conversations/mailboxes");
  await expect(page.getByTestId("active-mailbox")).toContainText("recruiting@example.test", { timeout: 20000 });
  await expect(page.getByTestId("mailbox-row")).toContainText("Application via Indeed");

  await page.getByRole("group", { name: "Switch mailbox" }).getByRole("button", { name: /Careers/ }).click();
  await expect(page.getByTestId("active-mailbox")).toContainText("careers@example.test");
  await expect(page.getByTestId("mailbox-row")).toContainText("My CV");
  await expect(page.getByTestId("mailbox-row")).not.toContainText("Indeed");

  await page.getByTestId("mailbox-row").getByRole("button").click();
  const message = page.getByTestId("mailbox-message");
  // Markup in a message is shown as text, never run or rendered.
  await expect(message).toContainText("<img src=x onerror=alert(1)>");
  await expect(message.locator("img")).toHaveCount(0);
  const download = page.waitForEvent("download");
  await message.getByRole("button", { name: /cv\.pdf/ }).click();
  expect((await download).suggestedFilename()).toBe("cv.pdf");

  // A different reply address is pointed out before anything is sent.
  await expect(message).toContainText("The reply goes to jane.replies@example.test");
  await message.getByLabel("Reply from careers@example.test").fill("Thank you.");
  await message.getByRole("button", { name: "Send reply" }).click();
  const question = await answer(page, "dismiss");
  expect(question).toContain("careers@example.test");
  expect(question).toContain("jane.replies@example.test");
  expect(state.writes).toEqual([]);
  await message.getByRole("button", { name: "Send reply" }).click();
  await answer(page, "accept");
  await expect(page.getByText("Reply sent to jane@example.test")).toBeVisible();
  expect(state.writes).toEqual([{ method: "POST", path: "/mailboxes/careers/messages/3/reply", body: { text: "Thank you.", folder: "inbox" } }]);
  expect(state.errors).toEqual([]);
});

test("write a new email, see a connection problem, and a send-only account", async ({ page }) => {
  const state = fresh();
  state.broken = "main";
  await install(page, state);
  await page.goto("/recruitment/conversations/mailboxes");
  await expect(page.getByRole("alert")).toContainText("did not accept the login", { timeout: 20000 });

  const switcher = page.getByRole("group", { name: "Switch mailbox" });
  await switcher.getByRole("button", { name: /Outbound only/ }).click();
  await expect(page.getByText("Incoming mail is not set up for this mailbox.")).toBeVisible();
  await page.getByRole("button", { name: "New email" }).click();
  const form = page.getByTestId("mailbox-compose");
  await form.getByLabel("To").fill("pat@example.test");
  await form.getByLabel("Subject").fill("Interview");
  await form.getByLabel("Message").fill("Hello Pat.");
  await form.getByRole("button", { name: "Send" }).click();
  await answer(page, "accept");
  await expect(form).toHaveCount(0);
  expect(state.writes).toEqual([{ method: "POST", path: "/mailboxes/outbound/send", body: { to: "pat@example.test", subject: "Interview", text: "Hello Pat." } }]);
  expect(state.errors).toEqual([]);
});

test("the mailboxes page fits a phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = fresh();
  await install(page, state);
  await page.goto("/recruitment/conversations/mailboxes?box=careers");
  await expect(page.getByTestId("mailbox-row")).toBeVisible({ timeout: 20000 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
});
