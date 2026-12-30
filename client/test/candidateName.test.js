import assert from "node:assert/strict";
import test from "node:test";
import { candidateDisplayName, nameNeedsReview, nameSourceLabel } from "../src/utils/candidateName.js";

test("display name falls back to the email address, never to a guess", () => {
  assert.equal(candidateDisplayName({ name: "Nimal Perera", email: "n@example.test" }), "Nimal Perera");
  assert.equal(candidateDisplayName({ name: null, email: "n@example.test" }), "n@example.test");
  assert.equal(candidateDisplayName({}), "Name not recorded");
});

test("review is needed for unchecked, missing or flagged names, never for HR-verified ones", () => {
  assert.equal(nameNeedsReview({ name: "Dad Phone" }), true, "recorded before extraction");
  assert.equal(nameNeedsReview({ name: null, nameSource: null }), true);
  assert.equal(nameNeedsReview({ name: "Nimal Perera", nameSource: "cv", nameReview: null }), false);
  assert.equal(nameNeedsReview({ name: "Nimal Perera", nameSource: "cv", nameReview: { required: true } }), true);
  assert.equal(nameNeedsReview({ name: "Nimal Perera", nameSource: "hr_verified", nameReview: { required: true } }), false);
  assert.equal(nameSourceLabel({ name: "X Y", nameSource: "email_body" }), "From application email");
  assert.equal(nameSourceLabel({ name: "X Y" }), "Not checked (recorded before name extraction)");
});
