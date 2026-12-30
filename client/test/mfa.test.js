import assert from "node:assert/strict";
import test from "node:test";

test("QA A-1: Firebase's internal wording is never shown to the person signing in", async () => {
  const { mfaErrorMessage } = await import("../src/utils/mfaMessages.js");
  assert.doesNotMatch(mfaErrorMessage(new Error("Missing phoneEnrollmentInfo")), /phoneEnrollmentInfo/);
  assert.doesNotMatch(mfaErrorMessage(new Error("Firebase: Error (auth/invalid-argument).")), /Firebase|auth\//);
  assert.match(mfaErrorMessage({ code: "auth/invalid-verification-code" }), /not right/);
  assert.equal(mfaErrorMessage(new Error("Enter the six-digit code.")), "Enter the six-digit code.");
});
