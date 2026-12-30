import express from "express";
import * as authController from "../controllers/auth.controller.js";
import { requestPasswordReset } from "../controllers/passwordReset.controller.js";
import { loginRateLimit } from "../middleware/rateLimitMiddleware.js";
import authMiddleware from "../middleware/authMiddleware.js";
import { setFirstPassword } from "../controllers/firstPassword.controller.js";

const router = express.Router();

//router.post("/register", authController.register);

router.post("/login", loginRateLimit, authController.login);

router.post("/logout", authController.logout);

router.get("/me", authMiddleware, authController.me);

router.put("/me/time-zone", authMiddleware, authController.saveMyTimeZone);

router.post("/first-password", loginRateLimit, authMiddleware, setFirstPassword);

router.post("/forgot-password", requestPasswordReset);

export default router;
