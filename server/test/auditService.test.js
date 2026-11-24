// F-10: an audit entry is not lost because a field is missing, and a failure is never silent.
import assert from "node:assert/strict";
import { before, mock, test } from "node:test";

const saved = [];
let fail = 0;
let service;

before(async () => {
  mock.module(new URL("../config/firebase.js", import.meta.url).href, {
    namedExports: {
      firestore: {
        collection: () => ({
          add: async (record) => {
            if (fail > 0) { fail -= 1; throw new Error("unavailable"); }
            if (JSON.stringify(record, (_k, v) => (v === undefined ? "__undefined__" : v)).includes("__undefined__")) throw new Error("undefined value");
            saved.push(record);
          },
        }),
      },
    },
  });
  service = await import("../services/auditService.js");
});

test("an approval without a comment is still recorded", async () => {
  await service.logAudit({ action: "WORK_REPORT_APPROVED", employeeId: "e1", performedBy: "HR", details: { reportId: "r1", reviewComments: undefined } });
  assert.deepEqual(saved.at(-1).details, { reportId: "r1" });
});

test("one failed write is retried", async () => {
  fail = 1;
  const count = saved.length;
  await service.logAudit({ action: "X", employeeId: "e1", performedBy: "HR" });
  assert.equal(saved.length, count + 1);
});

test("a write that keeps failing leaves the entry in the server log without throwing", async () => {
  fail = 2;
  const lines = [];
  const original = console.error;
  console.error = (line) => lines.push(String(line));
  try { await service.logAudit({ action: "LOST_ENTRY", employeeId: "e1", performedBy: "HR" }); }
  finally { console.error = original; }
  assert.match(lines.join("\n"), /AUDIT ERROR.*LOST_ENTRY/);
});
