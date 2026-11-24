import assert from "node:assert/strict";
import test from "node:test";
import {
  CHOOSE_APPLICATION,
  defaultApplicationFor,
  filterEligibleCandidates,
  localDateTimeToIso,
  locationLabelFor,
  noticeStatusLabel,
} from "../src/utils/recruitmentNotices.js";

test("notice labels say what happened and whether HR can send", () => {
  assert.deepEqual(noticeStatusLabel(undefined), { label: "Not sent yet", detail: "", tone: "slate", canSend: true, canResend: false });
  assert.equal(noticeStatusLabel({ status: "Sent", at: "2026-11-25T10:00:00Z" }).canSend, false);
  assert.equal(noticeStatusLabel({ status: "Sent" }).canResend, true);
  assert.equal(noticeStatusLabel({ status: "Simulated" }).label, "Simulated (not delivered)");
  assert.deepEqual(
    [noticeStatusLabel({ status: "Failed", reason: "Email provider delivery failed" }).detail, noticeStatusLabel({ status: "Failed" }).canSend],
    ["Email provider delivery failed", true],
  );
  assert.equal(noticeStatusLabel({ status: "Not sent", reason: "Automatic acknowledgements are turned off" }).detail, "Automatic acknowledgements are turned off");
  assert.equal(noticeStatusLabel({ status: "Sending" }).canSend, false);
});

test("local date and time become an ISO timestamp; bad input gives empty", () => {
  const iso = localDateTimeToIso("2026-11-30", "10:30");
  assert.equal(new Date(iso).getFullYear(), 2026);
  assert.equal(new Date(iso).getHours(), 10);
  assert.equal(localDateTimeToIso("2026-11-30", ""), "");
  assert.equal(localDateTimeToIso("30/11/2026", "10:30"), "");
});

test("eligible candidates filter by name, email or job", () => {
  const list = [
    { name: "Ann Able", email: "ann@example.test", applications: [{ jobId: "dev", jobTitle: "Developer" }] },
    { name: "Ben Bright", email: "ben@example.test", applications: [{ jobId: "design", jobTitle: "Designer" }] },
    { name: "Cal Clear", email: "cal@example.test", applications: [] },
  ];
  assert.equal(filterEligibleCandidates(list).length, 3);
  assert.deepEqual(filterEligibleCandidates(list, { search: "ben" }).map((c) => c.name), ["Ben Bright"]);
  assert.deepEqual(filterEligibleCandidates(list, { search: "develop" }).map((c) => c.name), ["Ann Able"]);
  assert.deepEqual(filterEligibleCandidates(list, { jobId: "design" }).map((c) => c.name), ["Ben Bright"]);
  assert.deepEqual(filterEligibleCandidates(null), []);
});

test("location label follows the interview mode", () => {
  assert.equal(locationLabelFor("Online"), "Meeting link");
  assert.equal(locationLabelFor("In person"), "Address");
  assert.equal(locationLabelFor("Phone"), "Phone number");
  assert.equal(locationLabelFor(undefined), "Location");
});

test("the interview's application is never guessed", () => {
  const one = { applications: [{ applicationId: "a1", jobId: "dev" }] };
  const two = { applications: [{ applicationId: "a1", jobId: "dev" }, { applicationId: "a2", jobId: "design" }] };
  const deleted = { applications: [{ applicationId: "a1", jobId: "gone", jobMissing: true }, { applicationId: "a2", jobId: "design" }] };
  assert.equal(defaultApplicationFor(one), "a1");
  assert.equal(defaultApplicationFor(two), CHOOSE_APPLICATION, "two applications and no filter: HR chooses");
  assert.equal(defaultApplicationFor(two, "design"), "a2", "the filtered job's application");
  assert.equal(defaultApplicationFor(two, "other"), CHOOSE_APPLICATION);
  assert.equal(defaultApplicationFor(deleted), "a2", "an application whose job was deleted is never picked");
  assert.equal(defaultApplicationFor({ applications: [] }), "");
});
