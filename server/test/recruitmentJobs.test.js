// Job status: only Open and Closed, because email intake and AI matching use Open jobs only.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createRecruitmentFirestoreService } from "../services/recruitmentService.js";
import { matchJobForEmail } from "../utils/recruitmentJobMatch.js";
import { createFakeFirestore } from "./support/fakeFirestore.js";

const setup = () => {
  const database = createFakeFirestore({ recruitmentJobs: { dev: { title: "Software Developer", normalizedTitle: "software developer", status: "Open" } } });
  return { database, service: createRecruitmentFirestoreService({ database, bucket: null }) };
};

test("a job can be closed and reopened; other statuses are refused", async () => {
  const { database, service } = setup();
  await service.update("recruitmentJobs", "dev", { status: "Closed" });
  assert.equal(database.dump("recruitmentJobs").dev.status, "Closed");
  await service.update("recruitmentJobs", "dev", { status: "Open" });
  assert.equal(database.dump("recruitmentJobs").dev.status, "Open");
  for (const status of ["closed", "On hold", "Draft", ""]) {
    await assert.rejects(service.update("recruitmentJobs", "dev", { status }), /Job status must be one of: Open, Closed/, status);
  }
  await assert.rejects(service.create("recruitmentJobs", { title: "Designer", status: "Paused" }), /Job status must be one of/);
  const created = await service.create("recruitmentJobs", { title: "Designer", status: "Open" });
  assert.equal(created.status, "Open");
});

test("a closed job is no longer matched by email intake", async () => {
  const open = [{ id: "dev", title: "Software Developer", status: "Open" }];
  const closed = [{ id: "dev", title: "Software Developer", status: "Closed" }];
  assert.equal(matchJobForEmail({ subject: "Application for Software Developer", jobs: open })?.id, "dev");
  assert.equal(matchJobForEmail({ subject: "Application for Software Developer", jobs: closed }), null);
});
