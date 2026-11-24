import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getRecruitmentGroupForPath,
  getRecruitmentPage,
  RECRUITMENT_NAVIGATION,
} from "../src/navigation/recruitmentRoutes.js";

test("recruitment navigation follows the requested module order and names", () => {
  assert.deepEqual(
    RECRUITMENT_NAVIGATION.map((item) => item.label),
    [
      "Overview",
      "Jobs",
      "Candidates",
      "Applications",
      "Assessments",
      "Interviews",
      "Conversations / Messages",
      "Hiring Alerts",
    ],
  );
  assert.equal(
    RECRUITMENT_NAVIGATION.some((item) => item.label === "Overview"),
    true,
  );
  assert.deepEqual(
    RECRUITMENT_NAVIGATION.find((item) => item.label === "Interviews").children.map((item) => item.label),
    ["Schedule Interview", "All Interviews"],
  );
  assert.deepEqual(
    RECRUITMENT_NAVIGATION.find((item) => item.label === "Conversations / Messages").children.map((item) => item.label),
    ["Inbox", "Sent Mail", "Mailboxes", "Bulk Send", "Bulk Send History", "Email Templates & Automation", "Chats"],
  );
});

test("every recruitment submenu has a persistent URL and maps to its page", () => {
  const items = RECRUITMENT_NAVIGATION.flatMap((item) => item.children || [item]);
  for (const item of items) {
    assert.ok(item.path.startsWith("/recruitment/"));
    assert.equal(getRecruitmentPage(item.path), item.page);
  }
});

test("nested active routes identify the parent group for automatic expansion", () => {
  assert.equal(
    getRecruitmentGroupForPath("/recruitment/conversations/mail-inbox"),
    "Conversations / Messages",
  );
  assert.equal(
    getRecruitmentGroupForPath("/recruitment/schedule-manage/all-interviews"),
    "Interviews",
  );
  assert.equal(getRecruitmentGroupForPath("/recruitment/jobs"), null);
});

test("every recruitment subpage has a parent for Back when opened directly", async () => {
  const { recruitmentBackFallback } = await import("../src/navigation/recruitmentRoutes.js");
  assert.equal(recruitmentBackFallback("dashboard"), null, "the overview has no Back");
  assert.deepEqual(recruitmentBackFallback("candidate-cv-review", "c 1"), { path: "/recruitment/candidates/c%201", label: "Candidate" });
  assert.deepEqual(recruitmentBackFallback("job-details", "j1"), { path: "/recruitment/jobs", label: "Jobs" });
  assert.deepEqual(recruitmentBackFallback("applicant-ranking"), { path: "/recruitment/applications", label: "Applications" });
  assert.deepEqual(recruitmentBackFallback("bulk-send"), { path: "/recruitment/overview", label: "Overview" });
  const pages = ["jobs", "job-details", "candidates", "candidate-details", "candidate-profile", "candidate-chat", "candidate-ai-analysis", "candidate-cv-review", "resume-viewer", "name-review", "unassigned", "applicant-ranking", "applications", "schedule-interview", "all-interviews", "mail-inbox", "mail-sent", "bulk-send", "send-history", "email-templates", "chats", "notifications"];
  for (const page of pages) assert.ok(recruitmentBackFallback(page, "x")?.path.startsWith("/recruitment/"), page);
});
