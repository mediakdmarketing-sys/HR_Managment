// Permission checks for recruitment communication, enforced by the server with the real
// HR authenticator (createFirebaseHrAuthenticator). Firebase token verification and the
// employee directory are in-memory fakes; nothing is sent (SMTP and SMS are not configured).
import assert from "node:assert/strict";
import { after, before, mock, test } from "node:test";

process.env.NODE_ENV = "test";
process.env.RECRUITMENT_EMAILS_PER_MINUTE = "0";
for (const name of Object.keys(process.env)) {
  if (/^(SMTP_|IMAP_|RECRUITMENT_EMAIL_|GROQ_|GHL_)/.test(name)) delete process.env[name];
}

const TOKENS = { "hr-token": "uid-hr", "employee-token": "uid-employee", "inactive-hr-token": "uid-inactive" };
let baseUrl;
let httpServer;

before(async () => {
  const { createFakeFirestore } = await import("./support/fakeFirestore.js");
  const { createFirebaseHrAuthenticator } = await import("../middleware/authMiddlewareFactory.js");
  const { isActiveHrRecord } = await import("../utils/employeeDirectory.js");
  const { createRecruitmentFirestoreService } = await import("../services/recruitmentService.js");
  const directory = createFakeFirestore({
    employees: {
      e1: { uid: "uid-hr", name: "Helen HR", role: "HR", status: "Active" },
      e2: { uid: "uid-employee", name: "Eddie Employee", role: "Employee", status: "Active" },
      e3: { uid: "uid-inactive", name: "Ivy Inactive", role: "HR", status: "Inactive" },
    },
  });
  const firebaseAuth = {
    verifyIdToken: async (token) => {
      if (!TOKENS[token]) throw new Error("invalid token");
      return { uid: TOKENS[token] };
    },
  };
  const authenticate = createFirebaseHrAuthenticator({ firebaseAuth, firestore: directory, isActiveHrRecord });
  mock.module(new URL("../middleware/authMiddleware.js", import.meta.url).href, {
    defaultExport: authenticate,
    namedExports: { verifyToken: authenticate },
  });
  const recruitmentFirestore = createRecruitmentFirestoreService({ database: createFakeFirestore({}), bucket: null });
  mock.module(new URL("../services/recruitmentFirebaseService.js", import.meta.url).href, { namedExports: { recruitmentFirestore } });
  const { default: recruitmentRouter } = await import("../routes/recruitment.route.js");
  const express = (await import("express")).default;
  const app = express();
  app.use(express.json());
  app.use("/api/recruitment", recruitmentRouter);
  await new Promise((resolve) => { httpServer = app.listen(0, "127.0.0.1", resolve); });
  baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
});
after(() => new Promise((resolve) => httpServer.close(resolve)));

const call = async (method, path, token, body) => {
  const headers = { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) };
  const response = await fetch(`${baseUrl}/api/recruitment${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return response.status;
};

const PROTECTED = [
  ["GET", "/templates"],
  ["PUT", "/templates/candidate_rejected", { name: "x", enabled: true, subject: "s", body: "b" }],
  ["POST", "/templates/candidate_rejected/restore"],
  ["GET", "/automation/settings"],
  ["PUT", "/automation/settings", { hrContact: "x" }],
  ["GET", "/automation/deliveries"],
  ["POST", "/automation/events/e1/retry", {}],
  ["POST", "/campaigns/preview", { name: "x", channel: "email", recipientGroup: "all", subject: "s", emailBody: "b" }],
  ["POST", "/campaigns", { name: "x", channel: "email", recipientGroup: "all", subject: "s", emailBody: "b", confirmed: true, confirmationKey: "abcdefgh12" }],
  ["GET", "/campaigns"],
  ["GET", "/campaigns/c_1?showContacts=true"],
  ["POST", "/campaigns/c_1/retry", {}],
  ["GET", "/communication/status"],
  ["POST", "/mail/compose", { to: "a@example.test", subject: "s", body: "b" }],
  ["POST", "/mail/received/m1/forward", { to: "a@example.test" }],
  ["GET", "/reminders/settings"],
  ["PUT", "/reminders/settings", { offsetsMinutes: [60], hrInApp: true, hrEmail: true, candidateEmail: true, candidateWhatsapp: true }],
  ["GET", "/reminders"],
  ["POST", "/reminders/r1/retry", {}],
  ["GET", "/candidates/name-review"],
  ["PUT", "/candidates/c1/name", { name: "X Y" }],
  ["GET", "/jobs/j1/ranking"],
  ["GET", "/candidates/c1/communications"],
  ["GET", "/candidates/unassigned"],
  ["GET", "/candidates/c1/cv-review"],
  ["PUT", "/candidates/c1/cv-review", { name: "X Y" }],
  ["POST", "/candidates/c1/assign-job", { jobId: "j1" }],
  ["POST", "/candidates/c1/unassigned-decision", { action: "archive" }],
  ["POST", "/communication/verify", { channel: "email" }],
  ["POST", "/upload", { fileName: "cv.txt", base64: "aGVsbG8=", candidateId: "c1" }],
  ["POST", "/campaigns/preview", { name: "x", channel: "email", recipientGroup: "manual", candidateIds: ["c1"], campaignType: "interview_invitation", subject: "s", emailBody: "b" }],
];

test("every communication endpoint rejects requests without a valid token", async () => {
  for (const [method, path, body] of PROTECTED) {
    assert.equal(await call(method, path, null, body), 401, `${method} ${path} without token`);
    assert.equal(await call(method, path, "forged-token", body), 401, `${method} ${path} with an invalid token`);
  }
});

test("non-HR and inactive HR users are refused by the server", async () => {
  for (const [method, path, body] of PROTECTED) {
    assert.equal(await call(method, path, "employee-token", body), 403, `${method} ${path} as an employee`);
    assert.equal(await call(method, path, "inactive-hr-token", body), 403, `${method} ${path} as inactive HR`);
  }
});

test("active HR users reach the endpoints", async () => {
  assert.equal(await call("GET", "/templates", "hr-token"), 200);
  assert.equal(await call("GET", "/campaigns", "hr-token"), 200);
  assert.equal(await call("GET", "/communication/status", "hr-token"), 200);
  assert.equal(await call("GET", "/campaigns/c_missing", "hr-token"), 404);
});
