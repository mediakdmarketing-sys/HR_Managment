import express from "express";
import { myLeave, requestCode, submitMyLeave, verifyCode } from "../controllers/leavePortal.controller.js";
import { createRateLimit } from "../middleware/rateLimitMiddleware.js";

// The employee's leave page needs no account sign-in; the service checks the link, the code and the session.
const router = express.Router();
router.use(express.json({ limit: "16kb" }));
const limit = (count) => createRateLimit(count, "Too many requests. Please wait a minute and try again.");
router.post("/request-code", limit(10), requestCode);
router.post("/verify", limit(20), verifyCode);
router.get("/me", limit(60), myLeave);
router.post("/requests", limit(10), submitMyLeave);
export default router;
