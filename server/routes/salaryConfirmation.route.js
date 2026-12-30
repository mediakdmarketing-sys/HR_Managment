import express from "express";
import { myStatement, requestCode, respond, verifyCode } from "../controllers/salaryConfirmation.controller.js";
import { createRateLimit } from "../middleware/rateLimitMiddleware.js";

// The employee's salary statement needs no account sign-in; the service checks the link, the code and the session.
const router = express.Router();
router.use(express.json({ limit: "16kb" }));
const limit = (count) => createRateLimit(count, "Too many requests. Please wait a minute and try again.");
router.post("/request-code", limit(10), requestCode);
router.post("/verify", limit(20), verifyCode);
router.get("/me", limit(60), myStatement);
router.post("/respond", limit(10), respond);
export default router;
