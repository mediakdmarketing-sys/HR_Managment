// The scheduling route end to end (fictional data, invitations are dry runs): HR must choose a
// platform for an Online interview; the platform and link are saved and come back with the interview.
import assert from "node:assert/strict";
import { after, before, mock, test } from "node:test";
import express from "express";
import { createFakeFirestore } from "./support/fakeFirestore.js";

let baseUrl;
let httpServer;
let database;
const seed = () => ({
  recruitmentCandidates: { c1: { name: "Test Candidate", email: "test@example.test" }, c2: { name: "Second Candidate", email: "second@example.test" }, c3: { name: "Third Candidate", email: "third@example.test" } },
  recruitmentJobs: { j1: { title: "Test Job" } },
  recruitmentApplications: { a1: { candidateId: "c1", jobId: "j1", status: "Applied" }, a2: { candidateId: "c2", jobId: "j1", status: "Applied" }, a3: { candidateId: "c3", jobId: "j1", status: "Applied" } },
});
const call = async (method, path, body) => {
  const response = await fetch(`${baseUrl}${path}`, { method, headers: { "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: response.status, json: await response.json() };
};
const schedule = (extra, candidate = ["c1", "a1"]) => call("POST", "/interviews", {
  candidates: [{ candidateId: candidate[0], applicationId: candidate[1] }], scheduledAt: "2027-01-12T05:00:00.000Z", durationMinutes: 30,
  mode: "Online", sendInvitation: false, ...extra,
});

before(async () => {
  const { createRecruitmentFirestoreService } = await import("../services/recruitmentService.js");
  database = createFakeFirestore(seed());
  const recruitmentFirestore = createRecruitmentFirestoreService({ database, bucket: {} });
  const auth = (req, _res, next) => { req.user = { uid: "u1", id: "hr-1", name: "Test HR", role: "HR" }; next(); };
  mock.module(new URL("../middleware/authMiddleware.js", import.meta.url).href, { defaultExport: auth, namedExports: { verifyToken: auth } });
  mock.module(new URL("../middleware/rateLimitMiddleware.js", import.meta.url).href, { namedExports: { createRateLimit: () => (_q, _s, n) => n(), emailRateLimit: (_q, _s, n) => n(), smsRateLimit: (_q, _s, n) => n(), aiScreeningRateLimit: (_q, _s, n) => n(), connectionTestRateLimit: (_q, _s, n) => n(), syncRateLimit: (_q, _s, n) => n() } });
  mock.module(new URL("../services/recruitmentFirebaseService.js", import.meta.url).href, { namedExports: { recruitmentFirestore } });
  const { default: router } = await import("../routes/recruitment.route.js");
  const app = express();
  app.use(express.json());
  app.use("/api/recruitment", router);
  await new Promise((resolve) => { httpServer = app.listen(0, "127.0.0.1", resolve); });
  baseUrl = `http://127.0.0.1:${httpServer.address().port}/api/recruitment`;
});
after(() => new Promise((resolve) => httpServer.close(resolve)));

test("an Online interview needs a platform", async () => {
  const result = await schedule({ location: "https://zoom.us/j/1" });
  assert.equal(result.status, 400);
  assert.match(result.json.message, /Choose the interview platform/);
  assert.equal(Object.keys(database.dump("recruitmentInterviews") || {}).length, 0);
});

test("a link that does not fit the platform is refused and nothing is saved", async () => {
  const result = await schedule({ platform: "Zoom", location: "https://meet.example.com/abc" });
  assert.equal(result.status, 400);
  assert.match(result.json.message, /Zoom link must be on zoom\.us/);
  assert.equal(Object.keys(database.dump("recruitmentInterviews") || {}).length, 0);
});

test("each platform saves with its link and the interview shows both", async () => {
  const cases = [
    ["Zoom", "https://us02web.zoom.us/j/123456789", ["c1", "a1"]],
    ["WhatsApp Call", "https://call.whatsapp.com/video/AbCdEf123", ["c2", "a2"]],
    ["Custom Call Link", "https://meet.example.com/room/xyz", ["c3", "a3"]],
  ];
  for (const [platform, link, candidate] of cases) {
    const result = await schedule({ platform, location: link }, candidate);
    assert.equal(result.status, 200, JSON.stringify(result.json));
    const id = result.json.data[0].interviewId;
    const stored = (await call("GET", `/data/recruitmentInterviews/${id}`)).json.data;
    assert.equal(stored.platform, platform);
    assert.equal(stored.location, link);
  }
});
