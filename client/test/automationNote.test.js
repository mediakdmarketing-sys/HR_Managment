import assert from "node:assert/strict";
import test from "node:test";
import { automationNote } from "../src/utils/automationNote.js";
import { cvFileProblem } from "../src/utils/cvUpload.js";

test("QA U-12: the status toast says whether an email was actually sent", () => {
  assert.equal(automationNote(undefined), "");
  assert.match(automationNote([{ status: "Sent" }]), /An email was sent to the candidate/);
  assert.match(automationNote([{ status: "Failed" }]), /failed/);
  assert.match(automationNote([{ status: "Not sent" }]), /No email was sent/);
  assert.match(automationNote([{ status: "Simulated" }]), /not delivered/);
});

test("QA U-12: an oversize CV is reported as over the limit, never as '5.0 MB; up to 5 MB'", () => {
  const message = cvFileProblem({ name: "cv.pdf", size: 5 * 1024 * 1024 + 20000 });
  assert.match(message, /5\.02 MB, which is over the 5 MB limit/);
});
