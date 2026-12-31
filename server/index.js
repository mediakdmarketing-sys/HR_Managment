import "dotenv/config";
import { loadLocalAiSettings } from "./config/localAiSettings.js";
import cookieParser from "cookie-parser";
import express from "express";
import cors from "cors";
import authRoute from "./routes/auth.route.js";
import userRoute from "./routes/user.route.js";
import leaveRoute from "./routes/leave.route.js";
import notificationRoute from "./routes/notification.route.js";
import templateRoute from "./routes/template.route.js";
import expenseRoute from "./routes/expense.route.js";
import payrollRoute from "./routes/payroll.route.js";
import salaryRoute from "./routes/salary.route.js";
import payslipShareRoute from "./routes/payslipShare.route.js";
import attendanceRoute from "./routes/attendance.route.js";
import aiRoute from "./routes/ai.route.js";
import recruitmentRoute from "./routes/recruitment.route.js";
import whatsappWebhookRoute from "./routes/whatsappWebhook.route.js";
import integrationRoute from "./routes/integration.route.js";
import workReportRoute from "./routes/workReport.route.js";
import reportUploadRoute from "./routes/reportUpload.route.js";
import assessmentRoute from "./routes/assessment.route.js";
import assessmentAdminRoute from "./routes/assessmentAdmin.route.js";
import mailboxRoute from "./routes/mailbox.route.js";
import identityDocRoute from "./routes/identityDoc.route.js";
import departmentRoute from "./routes/department.route.js";
import hrAccessRoute from "./routes/hrAccess.route.js";
import { initializeFirebaseData } from "./database/init.js";
import { allowedOrigins } from "./config/origins.js";
import leavePortalRoute from "./routes/leavePortal.route.js";
import salaryConfirmationRoute from "./routes/salaryConfirmation.route.js";
import { startEmailPolling, stopEmailPolling, initializeEmailPolling } from "./services/recruitmentEmailService.js";
import { processPendingAIAnalysis } from "./services/recruitmentAIService.js";
import { resumeCampaigns } from "./services/recruitmentCampaignService.js";
import { processDueReminders } from "./services/recruitmentReminderService.js";
import { runInterviewAutomation } from "./services/interviewScheduling.js";
import { runConfiguredProviderChecks } from "./services/providerStatusService.js";
import { processPendingRecruitmentEvents } from "./services/recruitmentEmailService.js";
import { startServer } from "./utils/startServer.js";
import { handleUnexpectedError, safeServerErrors } from "./utils/safeErrors.js";
import { auditChanges } from "./middleware/auditMiddleware.js";
import { scheduleBackgroundJobs } from "./utils/backgroundSchedule.js";
import { assertFirebaseTargetAllowed, startupFailureHint } from "./utils/runtimeEnvironment.js";


// Cloud Functions / Cloud Run own the HTTP listener and start work per request or on a schedule;
// Firebase also loads this file at deploy time just to find the functions.
const isServerless = Boolean(
  process.env.FUNCTIONS_WORKER_RUNTIME || process.env.FUNCTION_TARGET || process.env.FUNCTIONS_CONTROL_API ||
  process.env.FUNCTIONS_EMULATOR || process.env.K_SERVICE,
);

// Local development only: borrow the AI settings (nothing else) from the live settings file.
const borrowedAiSettings = loadLocalAiSettings();
if (borrowedAiSettings.length) console.log(`[AI] Using these settings from server/.env.hrms-65efa: ${borrowedAiSettings.join(", ")}`);

const app = express();
// Render sits behind one proxy; this makes req.ip the visitor's address (used for rate limits).
app.set("trust proxy", 1);
app.disable("x-powered-by");
// API responses hold HR data: never cached, never sniffed, never framed.
app.use((req, res, next) => {
  res.set({ "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store", "Strict-Transport-Security": "max-age=31536000; includeSubDomains" });
  next();
});
app.use(
  cors({
    origin: allowedOrigins,
    credentials: true,
  })
);
app.use(safeServerErrors);
app.use(auditChanges());
app.get("/api/health", (req, res) => res.json({ success: true }));
// Before express.json(): the WhatsApp webhook verifies a signature over the raw body.
app.use("/api/webhooks/whatsapp", whatsappWebhookRoute);
// WorkBuddy's sync carries its own shared key and reads its own body.
app.use("/api/integration", integrationRoute);
// Monthly report upload links need no session; the route limits how often and how much it reads.
app.use("/api/report-upload", reportUploadRoute);
// Candidate assessment links need no session either; same rules (routes/assessment.route.js).
app.use("/api/assessment", assessmentRoute);
// The employee's leave page: a private link and an emailed code instead of a session.
app.use("/api/leave-portal", leavePortalRoute);
// The employee's salary statement: the same kind of private link and emailed code.
app.use("/api/salary-confirmation", salaryConfirmationRoute);
// Sign-in and password reset need no session, so they accept only small requests.
app.use("/api/auth", express.json({ limit: "64kb" }));
app.use(express.json({ limit: "8mb" }));
// A request without a JSON body reaches handlers as an empty one, so their own checks answer it.
app.use((req, _res, next) => {
  req.body ??= {};
  next();
});
app.use(cookieParser());



app.use("/api/auth", authRoute);
app.use("/api/users", userRoute);
app.use("/api/leaves", leaveRoute);
app.use("/api/notifications", notificationRoute);
app.use("/api/templates", templateRoute);
app.use("/api/expenses", expenseRoute);
app.use("/api/payroll", payrollRoute);
app.use("/api/salary", salaryRoute);
app.use("/api/payslips", payslipShareRoute);
app.use("/api/attendance", attendanceRoute);
app.use("/api/ai", aiRoute);
// HR's assessment pages: before the recruitment router, which would otherwise take the path.
app.use("/api/recruitment/assessments", assessmentAdminRoute);
app.use("/api/recruitment", recruitmentRoute);
app.use("/api/work-reports", workReportRoute);
app.use("/api/mailboxes", mailboxRoute);
app.use("/api/departments", departmentRoute);
app.use("/api/hr-access", hrAccessRoute);
// Identity docs nested under users
app.use("/api/users/:id/identity", identityDocRoute);
// Unknown API addresses answer in JSON like every other API response.
app.use("/api", (req, res) => res.status(404).json({ success: false, message: "Not found." }));
app.use(handleUnexpectedError);



// Background work. Each job handles its own errors; which of them run is decided in
// utils/backgroundSchedule.js (none on a development machine unless switched on).
const backgroundJobs = {
  analyseCvs: async () => {
    try {
      await processPendingAIAnalysis();
    } catch (error) {
      console.error("AI analysis processor error:", error.message);
    }
  },
  // Recruitment communication: continue campaigns interrupted by a restart, and send
  // automation emails whose events were recorded but not yet processed.
  sweep: async () => {
    try {
      await resumeCampaigns();
      await processPendingRecruitmentEvents();
      await processDueReminders();
      await runInterviewAutomation();
    } catch (error) {
      console.error("Recruitment communication sweep error:", error.code || "error");
    }
  },
  interviewAutomation: async () => {
    try {
      await runInterviewAutomation();
    } catch (error) {
      console.error("Interview automation error:", error.code || "error");
    }
  },
  // Provider status from real, read-only checks (SMTP login, Meta
  // phone number, Groq models) for each configured provider: shortly after start, then every
  // 6 hours. Nothing is sent. Only outcomes are logged, never settings.
  checkProviders: async () => {
    try {
      const results = await runConfiguredProviderChecks();
      for (const [channel, result] of Object.entries(results)) console.log(`[Providers] ${channel}: ${result.ok ? "connected" : "check failed"}`);
    } catch (error) {
      console.error("[Providers] connection checks failed:", error.code || "error");
    }
  },
};

const startBackgroundJobs = async () => {
  // Loads the saved mailbox settings; polling itself only starts where background jobs may run.
  await initializeEmailPolling();
  scheduleBackgroundJobs({ jobs: backgroundJobs });
};

const initializeDatabase = async () => {
  try {
    // A local server must not silently use the live Firebase project (see runtimeEnvironment.js).
    if (!isServerless) {
      const target = assertFirebaseTargetAllowed();
      if (target === "live-opted-in") console.warn("[SAFETY] Connected to the LIVE Firebase project on purpose. Everything saved here changes real data.");
      if (target === "emulator") console.log("[SAFETY] Using the Firebase emulators; no real data is involved.");
    }
    await initializeFirebaseData();
    console.log("Firebase initialized successfully!");

    if (isServerless) {
      // Serverless hosts own the HTTP listener, and timers do not run reliably there: the
      // background work runs as scheduled functions instead (see functions.js).
      return;
    }

    // Background jobs (mailbox polling) start only after the port is bound; if the port is
    // taken by another instance this process exits instead of polling (see startServer).
    const server = await startServer({
      app,
      port: Number(process.env.PORT) || 5000,
      startBackgroundJobs,
    });
    // Prevent headless Windows background subshell from exiting on stdin EOF
    if (server) setInterval(() => {}, 60000);
  } catch (error) {
    const hint = startupFailureHint(error);
    if (hint) console.error(`[STARTUP] ${hint}`);
    else console.error("Database initialization failed:", error);
   if (isServerless) {
      throw error;
    }
    process.exit(1);
  }
};

export { app, initializeDatabase };

// Not awaited: a top-level await would stop Cloud Functions' loader (and `require`) from reading this
// file. initializeDatabase reports its own failure and exits the process.
if (!isServerless) {
  initializeDatabase();
}

// Graceful shutdown
process.on("SIGTERM", () => {
  console.log("SIGTERM received, shutting down gracefully...");
  stopEmailPolling();
  process.exit(0);
});

process.on("SIGINT", () => {
  console.log("SIGINT received, shutting down gracefully...");
  stopEmailPolling();
  process.exit(0);
});
