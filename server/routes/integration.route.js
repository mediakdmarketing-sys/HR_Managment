// Where WorkBuddy sends employees, attendance and approved leave. No HR session: a shared key held by the two
// servers (INTEGRATION_API_KEY, at least 32 characters). Without the key set, everything is refused.
import { createHash, timingSafeEqual } from "node:crypto";
import express from "express";
import { MAX_ITEMS, receiveAttendance, receiveEmployees, receiveLeave } from "../services/workbuddySyncService.js";

const router = express.Router();
const digest = (value) => createHash("sha256").update(value).digest();

const requireSyncKey = (req, res, next) => {
  const key = String(process.env.INTEGRATION_API_KEY || "");
  const sent = /^Bearer (.+)$/.exec(req.headers.authorization || "")?.[1] || "";
  if (key.length < 32 || !timingSafeEqual(digest(sent), digest(key))) {
    return res.status(401).json({ success: false, message: "Unauthorized." });
  }
  next();
};

const accept = (field, save) => async (req, res) => {
  const items = req.body?.[field];
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_ITEMS) {
    return res.status(400).json({ success: false, message: `Send 1 to ${MAX_ITEMS} items in "${field}".` });
  }
  try {
    return res.json({ success: true, ...(await save(items)) });
  } catch (error) {
    console.error("[WorkBuddy] sync failed:", error.code || error.name || "error");
    return res.status(500).json({ success: false, message: "Could not save. Send it again later." });
  }
};

// The key is checked before the body is read.
const json = express.json({ limit: "1mb" });
router.post("/employees", requireSyncKey, json, accept("employees", receiveEmployees));
router.post("/attendance", requireSyncKey, json, accept("records", receiveAttendance));
router.post("/leave", requireSyncKey, json, accept("requests", receiveLeave));

export default router;
