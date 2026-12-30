/**
 * HR access, mounted by index.js at /api/hr-access. Any signed-in HR user can see who has access.
 * Giving or removing it needs the "accounts" permission and a password typed in the last few minutes.
 */
import express from "express";
import authenticate from "../middleware/authMiddleware.js";
import requirePermission from "../middleware/permissionMiddleware.js";
import { createRateLimit } from "../middleware/rateLimitMiddleware.js";
import { appLinkBase } from "../config/origins.js";
import { hasPermission, HR_PERMISSIONS } from "../utils/permissions.js";
import { hasRecentPasswordProof } from "../utils/passwordProof.js";
import { hrAccess } from "../services/hrAccess.js";

const router = express.Router();
router.use(authenticate);

const limit = createRateLimit(10, "Too many access changes. Please wait a minute and try again.");
const recentPassword = (req, res, next) => (hasRecentPasswordProof(req.user)
  ? next()
  : res.status(403).json({ success: false, code: "REAUTH_REQUIRED", message: "Please confirm your password to change HR access." }));
const change = [requirePermission("accounts"), recentPassword, limit];

const handle = (work, status = 200) => async (req, res) => {
  try {
    res.status(status).json({ success: true, data: await work(req) });
  } catch (error) {
    if (!error.statusCode) console.error(`[HR access] ${error.code || "error"}`);
    res.status(error.statusCode || 500).json({ success: false, message: error.statusCode ? error.message : "The change could not be made. Please try again." });
  }
};

router.get("/", handle(async (req) => ({
  people: await hrAccess.list(),
  me: req.user.id,
  canManage: hasPermission(req.user, "accounts"),
  // What this user may hand on: everything, unless their own account is limited.
  areas: Object.entries(HR_PERMISSIONS).filter(([key]) => hasPermission(req.user, key)).map(([key, label]) => ({ key, label })),
  canGiveFullAccess: !Array.isArray(req.user.permissions),
})));
router.post("/", ...change, handle((req) => hrAccess.grant(req.body, req.user, appLinkBase(req.get("origin"))), 201));
router.delete("/:id", ...change, handle((req) => hrAccess.remove(req.params.id, req.user)));

export default router;
