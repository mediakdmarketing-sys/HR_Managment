// Interview platform (Zoom / WhatsApp Call / Custom Call Link): link rules, saving, and the link
// that reaches candidate emails and reminders.
import assert from "node:assert/strict";
import { test } from "node:test";
import { assertInterviewMeeting, INTERVIEW_PLATFORMS, meetingLinkMessage, platformOf } from "../utils/interviewPlatform.js";
import { interviewValues } from "../services/recruitmentTemplates.js";
import { createRecruitmentFirestoreService } from "../services/recruitmentService.js";
import { createFakeFirestore } from "./support/fakeFirestore.js";

test("the three platforms are offered, Zoom first", () => {
  assert.deepEqual(INTERVIEW_PLATFORMS, ["Zoom", "WhatsApp Call", "Custom Call Link"]);
});

test("a link must be a plain https address that fits the platform", () => {
  assert.equal(meetingLinkMessage("Zoom", "https://us02web.zoom.us/j/123456789?pwd=abc"), "");
  assert.equal(meetingLinkMessage("Zoom", "https://zoom.us/j/1"), "");
  assert.equal(meetingLinkMessage("WhatsApp Call", "https://call.whatsapp.com/video/AbCdEf123"), "");
  assert.equal(meetingLinkMessage("WhatsApp Call", "https://wa.me/94770000000"), "");
  assert.equal(meetingLinkMessage("Custom Call Link", "https://meet.example.com/room/abc"), "");
  assert.match(meetingLinkMessage("Zoom", "https://meet.example.com/abc"), /Zoom link must be on zoom\.us/);
  assert.match(meetingLinkMessage("Zoom", "https://evilzoom.us.example.com/j/1"), /Zoom link/);
  assert.match(meetingLinkMessage("Zoom", "https://notzoom.us/j/1"), /Zoom link/);
  assert.match(meetingLinkMessage("WhatsApp Call", "https://zoom.us/j/1"), /WhatsApp Call link/);
  for (const bad of ["", "   ", "http://zoom.us/j/1", "javascript:alert(1)", "data:text/html,x", "ftp://zoom.us/x", "zoom.us/j/1", "https://user:pw@zoom.us/j/1",
    "https://localhost/x", "https://127.0.0.1/x", "https://10.0.0.1/x", "https://[::1]/x", "https://exa mple.com", `https://example.com/${"a".repeat(500)}`]) {
    assert.notEqual(meetingLinkMessage("Custom Call Link", bad), "", bad);
  }
});

test("platformOf: the saved platform, or Zoom for an older interview that has a Zoom link", () => {
  assert.equal(platformOf({ mode: "Online", platform: "WhatsApp Call", location: "https://wa.me/1" }), "WhatsApp Call");
  assert.equal(platformOf({ mode: "Online", location: "https://us02web.zoom.us/j/1" }), "Zoom");
  assert.equal(platformOf({ mode: "Online", location: "https://meet.example.com/x" }), null);
  assert.equal(platformOf({ mode: "In person", platform: "Zoom", location: "Main office" }), null);
  assert.equal(platformOf(null), null);
});

test("assertInterviewMeeting refuses an unknown platform and a link that does not fit", () => {
  assert.throws(() => assertInterviewMeeting({ mode: "Online", platform: "Skype", location: "https://x.example.com" }), { code: "INVALID_PAYLOAD" });
  assert.throws(() => assertInterviewMeeting({ mode: "Online", platform: "Zoom", location: "https://meet.example.com/x" }), { code: "INVALID_PAYLOAD" });
  assert.doesNotThrow(() => assertInterviewMeeting({ mode: "Online", platform: "Zoom", location: "https://zoom.us/j/1" }));
  // An older interview without a platform is not re-judged, and a non-Online one has no link rules.
  assert.doesNotThrow(() => assertInterviewMeeting({ mode: "Online", location: "Zoom ID 123 456" }));
  assert.doesNotThrow(() => assertInterviewMeeting({ mode: "In person", platform: null, location: "Main office" }));
});

test("the invitation values carry the chosen platform and its link; older interviews are unchanged", () => {
  const base = { scheduledAt: "2027-01-12T05:00:00.000Z", durationMinutes: 30 };
  const zoom = interviewValues({ interview: { ...base, mode: "Online", platform: "Zoom", location: "https://zoom.us/j/1" }, candidateName: "A", jobTitle: "J", companyName: "C" });
  assert.equal(zoom.interview_platform, "Zoom");
  assert.equal(zoom.location_label, "Zoom meeting link");
  assert.equal(zoom.meeting_link, "https://zoom.us/j/1");
  const whatsapp = interviewValues({ interview: { ...base, mode: "Online", platform: "WhatsApp Call", location: "https://call.whatsapp.com/video/X" }, candidateName: "A", jobTitle: "J", companyName: "C" });
  assert.equal(whatsapp.location_label, "WhatsApp call link");
  assert.equal(whatsapp.meeting_link, "https://call.whatsapp.com/video/X");
  const custom = interviewValues({ interview: { ...base, mode: "Online", platform: "Custom Call Link", location: "https://meet.example.com/r" }, candidateName: "A", jobTitle: "J", companyName: "C" });
  assert.equal(custom.location_label, "Call link");
  const old = interviewValues({ interview: { ...base, mode: "Online", location: "https://meet.example.com/r" }, candidateName: "A", jobTitle: "J", companyName: "C" });
  assert.equal(old.location_label, "Meeting link");
  assert.equal(old.interview_platform, "");
  const inPerson = interviewValues({ interview: { ...base, mode: "In person", platform: "Zoom", location: "Main office" }, candidateName: "A", jobTitle: "J", companyName: "C" });
  assert.equal(inPerson.location_label, "Address");
  assert.equal(inPerson.interview_platform, "");
});

// ---- Saved through the recruitment service (the path of the scheduler and of the edit form) ----
const seeded = () => {
  const database = createFakeFirestore({
    recruitmentCandidates: { c1: { name: "Test Candidate", email: "test@example.com" } },
    recruitmentJobs: { j1: { title: "Test Job" } },
    recruitmentApplications: { a1: { candidateId: "c1", jobId: "j1", status: "Applied" } },
  });
  return { database, service: createRecruitmentFirestoreService({ database, bucket: null }) };
};
const interview = (extra = {}) => ({
  title: "Interview", candidateId: "c1", jobId: "j1", applicationId: "a1", scheduledAt: "2027-01-12T05:00:00.000Z",
  mode: "Online", status: "Scheduled", ...extra,
});

test("the platform and its link are saved with the interview and can be changed", async () => {
  const { service } = seeded();
  const saved = await service.create("recruitmentInterviews", interview({ platform: "Zoom", location: "https://zoom.us/j/1" }));
  const stored = await service.get("recruitmentInterviews", saved.id);
  assert.equal(stored.platform, "Zoom");
  assert.equal(stored.location, "https://zoom.us/j/1");
  await service.update("recruitmentInterviews", saved.id, { platform: "WhatsApp Call", location: "https://call.whatsapp.com/video/X" });
  assert.equal((await service.get("recruitmentInterviews", saved.id)).platform, "WhatsApp Call");
  // The link must fit the platform that is now chosen.
  await assert.rejects(() => service.update("recruitmentInterviews", saved.id, { platform: "Zoom" }), { code: "INVALID_PAYLOAD" });
});

test("a wrong platform, or a link that does not fit it, is refused", async () => {
  const { service } = seeded();
  await assert.rejects(() => service.create("recruitmentInterviews", interview({ platform: "Skype", location: "https://skype.example.com/x" })), { code: "INVALID_PAYLOAD" });
  await assert.rejects(() => service.create("recruitmentInterviews", interview({ platform: "Zoom", location: "https://meet.example.com/x" })), { code: "INVALID_PAYLOAD" });
  await assert.rejects(() => service.create("recruitmentInterviews", interview({ platform: "Custom Call Link", location: "javascript:alert(1)" })), { code: "INVALID_PAYLOAD" });
  await assert.rejects(() => service.create("recruitmentInterviews", interview({ platform: "Custom Call Link", location: "http://meet.example.com/x" })), { code: "INVALID_PAYLOAD" });
});

test("an interview without a platform (older ones, automatic scheduling) still saves and is only re-checked when HR edits the link", async () => {
  const { service } = seeded();
  const legacy = await service.create("recruitmentInterviews", interview({ location: "Zoom ID 123 456" }));
  await service.update("recruitmentInterviews", legacy.id, { status: "Completed" });
  assert.equal((await service.get("recruitmentInterviews", legacy.id)).status, "Completed");
});

test("a platform on an In person or Phone interview is dropped", async () => {
  const { service } = seeded();
  const saved = await service.create("recruitmentInterviews", interview({ mode: "In person", platform: "Zoom", location: "Main office" }));
  assert.equal((await service.get("recruitmentInterviews", saved.id)).platform ?? null, null);
  const online = await service.create("recruitmentInterviews", interview({ scheduledAt: "2027-01-13T05:00:00.000Z", platform: "Zoom", location: "https://zoom.us/j/9" }));
  await service.update("recruitmentInterviews", online.id, { mode: "Phone", location: "+94770000000" });
  assert.equal((await service.get("recruitmentInterviews", online.id)).platform ?? null, null);
});

test("changing the platform marks a sent invitation as outdated", async () => {
  const { service, database } = seeded();
  const saved = await service.create("recruitmentInterviews", interview({ platform: "Zoom", location: "https://zoom.us/j/1" }));
  await database.collection("recruitmentInterviews").doc(saved.id).set({ invitation: { status: "Sent" } }, { merge: true });
  await service.update("recruitmentInterviews", saved.id, { platform: "Custom Call Link" });
  assert.equal((await service.get("recruitmentInterviews", saved.id)).invitation.outdated, true);
});

test("the real invitation and reminder emails show the platform's link label and the saved link", async () => {
  const { createRecruitmentTemplates, renderEmailStrict } = await import("../services/recruitmentTemplates.js");
  const templates = createRecruitmentTemplates({ database: createFakeFirestore({}) });
  for (const [platform, link, label] of [
    ["Zoom", "https://zoom.us/j/1", "Zoom meeting link"],
    ["WhatsApp Call", "https://call.whatsapp.com/video/X", "WhatsApp call link"],
    ["Custom Call Link", "https://meet.example.com/r", "Call link"],
  ]) {
    const values = interviewValues({
      interview: { scheduledAt: "2027-01-12T05:00:00.000Z", durationMinutes: 30, mode: "Online", platform, location: link },
      candidateName: "Test Candidate", jobTitle: "Test Job", companyName: "Test Company",
    });
    for (const kind of ["interview_invitation", "interview_reminder"]) {
      const template = await templates.get(kind);
      const rendered = renderEmailStrict(template, { ...values, reminder_time: "24 hours" });
      assert.ok(rendered.body.includes(`${label}: ${link}`), `${kind} ${platform}`);
    }
  }
});
