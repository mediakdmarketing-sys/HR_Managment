// QA B-10: the same application never produces two "New CV received" notices.
import assert from "node:assert/strict";
import { mock, test } from "node:test";

const stored = [];
mock.module(new URL("../services/recruitmentFirebaseService.js", import.meta.url).href, {
  namedExports: {
    recruitmentFirestore: {
      list: async (_table, filter) => stored.filter((row) => Object.entries(filter).every(([key, value]) => row[key] === value)),
      create: async (_table, data) => { const row = { id: `n${stored.length + 1}`, ...data }; stored.push(row); return row; },
    },
  },
});
const { notifyNewCVReceived } = await import("../services/recruitmentNotificationService.js");

test("B-10: handling the same application twice creates one notification", async () => {
  const input = { candidate: { id: "c1", name: "Ann" }, job: { id: "j1", title: "Developer" }, application: { id: "a1" } };
  const first = await notifyNewCVReceived(input);
  const second = await notifyNewCVReceived(input);
  assert.equal(stored.filter((row) => row.type === "new_cv").length, 1);
  assert.equal(second.id, first.id);
  await notifyNewCVReceived({ ...input, application: { id: "a2" } });
  assert.equal(stored.filter((row) => row.type === "new_cv").length, 2, "another application is a new notice");
});
