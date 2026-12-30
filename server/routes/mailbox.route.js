/**
 * Mailboxes — /api/mailboxes (HR). Which mailboxes a user may open is decided in
 * services/mailboxService.js; accounts themselves are managed under /api/recruitment/email.
 */
import express from "express";
import authMiddleware from "../middleware/authMiddleware.js";
import authorize from "../middleware/roleMiddleware.js";
import requirePermission from "../middleware/permissionMiddleware.js";
import { createRateLimit, emailRateLimit } from "../middleware/rateLimitMiddleware.js";
import { activeHrUsers } from "../services/mailboxUsers.js";
import { loadSavedMailConfig } from "../services/recruitmentEmailService.js";
import { listMailboxes, listMessages, readAttachment, readMessage, replyToMessage, sendNewMessage } from "../services/mailboxService.js";
import { redactJsonResponses } from "../utils/mailSecurity.js";

const router = express.Router();
router.use(authMiddleware, authorize("HR"), redactJsonResponses);
// Hosted instances start with nothing in memory, so the saved accounts are read for each request.
router.use(async (_req, res, next) => {
  try {
    await loadSavedMailConfig();
    next();
  } catch (error) {
    console.error("[Mailbox] saved settings could not be read:", error.code || "error");
    res.status(503).json({ success: false, message: "The mailbox settings could not be read. Please try again." });
  }
});

const readLimit = createRateLimit(60, "Too many mailbox requests. Please wait a minute and try again.");
const folderOf = (value) => (value === "sent" ? "sent" : "inbox");
const failure = (res, error) => {
  const known = Boolean(error?.statusCode);
  if (!known) console.error("[Mailbox] request failed:", error?.code || "error");
  return res.status(known ? error.statusCode : 500).json({ success: false, code: error?.code, message: known ? error.message : "The mailbox request could not be completed." });
};
const handles = (work, status = 200) => async (req, res) => {
  try {
    res.status(status).json({ success: true, data: await work(req) });
  } catch (error) {
    failure(res, error);
  }
};

router.get("/", handles(async (req) => listMailboxes(req.user)));
// For the account form in Email Settings: who a mailbox can be opened to.
router.get("/users", requirePermission("settings"), handles(() => activeHrUsers()));
router.get("/:id/messages", readLimit, handles((req) => listMessages(req.params.id, req.user, {
  page: req.query.page,
  search: typeof req.query.search === "string" ? req.query.search : "",
  folder: folderOf(req.query.folder),
})));
router.get("/:id/messages/:uid", readLimit, handles((req) => readMessage(req.params.id, req.user, req.params.uid, { folder: folderOf(req.query.folder) })));
router.get("/:id/messages/:uid/attachments/:index", readLimit, async (req, res) => {
  try {
    const file = await readAttachment(req.params.id, req.user, req.params.uid, req.params.index, { folder: folderOf(req.query.folder) });
    // Whatever the sender called it, it is saved as a file and never displayed by the browser.
    res.set({
      "Content-Type": "application/octet-stream",
      "Content-Length": String(file.bytes.length),
      "Content-Disposition": `attachment; filename="${file.fileName.replace(/[^a-zA-Z0-9._ -]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.status(200).end(file.bytes);
  } catch (error) {
    failure(res, error);
  }
});
router.post("/:id/messages/:uid/reply", emailRateLimit, handles((req) => replyToMessage(req.params.id, req.user, req.params.uid, { text: req.body?.text, folder: folderOf(req.body?.folder) }), 201));
router.post("/:id/send", emailRateLimit, handles((req) => sendNewMessage(req.params.id, req.user, req.body || {}), 201));

export default router;
