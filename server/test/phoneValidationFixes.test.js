// Regression tests for phone validation fixes
// Issue: Abirami's phone number +940742224763 should be rejected (trunk zero after country code)
// Fix: Enhanced phoneProblem() to show current value and clear guidance

import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizePhone, phoneProblem, trunkZeroCountryCode } from "../utils/phoneNumber.js";

test("trunk zero numbers are rejected with clear error message", () => {
  const abiTrunkZero = "+940742224763";
  
  // Should NOT normalize (returns null)
  assert.equal(normalizePhone(abiTrunkZero), null);
  
  // Should identify trunk zero country code
  assert.equal(trunkZeroCountryCode(abiTrunkZero), "94");
  
  // Should provide clear error message showing the current value
  const problem = phoneProblem(abiTrunkZero);
  assert.ok(problem);
  assert.match(problem, /Remove the leading 0 after \+94/);
  assert.match(problem, /\+940742224763/); // Shows current value
  assert.match(problem, /\+94 74 222 4763/); // Shows example correction
});

test("correct Sri Lankan format is accepted", () => {
  const abiCorrect = "+94742224763"; // Expected correct format
  
  // Should normalize successfully
  assert.equal(normalizePhone(abiCorrect), "+94742224763");
  
  // Should have no trunk zero issue
  assert.equal(trunkZeroCountryCode(abiCorrect), null);
  
  // Should have no problem
  assert.equal(phoneProblem(abiCorrect), null);
});

test("phone validation rejects other trunk-zero countries", () => {
  // India: +91 (not +910...)
  assert.equal(normalizePhone("+9108123456789"), null);
  assert.equal(trunkZeroCountryCode("+9108123456789"), "91");
  
  // Pakistan: +92 (not +920...)
  assert.equal(normalizePhone("+9203001234567"), null);
  assert.equal(trunkZeroCountryCode("+9203001234567"), "92");
  
  // UK: +44 (not +440...)
  assert.equal(normalizePhone("+4407700123456"), null);
  assert.equal(trunkZeroCountryCode("+4407700123456"), "44");
});

test("phone problem message includes current value for debugging", () => {
  const problem = phoneProblem("+940742224763");
  
  // Must show the actual malformed number for HR to identify which record needs fixing
  assert.match(problem, /Current: \+940742224763/);
});

test("valid international formats have no problem", () => {
  assert.equal(phoneProblem("+94771234567"), null);
  assert.equal(phoneProblem("+1234567890"), null);
  assert.equal(phoneProblem("+442012345678"), null);
  assert.equal(phoneProblem("+919876543210"), null);
});

test("missing phone number has clear error", () => {
  assert.equal(phoneProblem(""), "Missing phone number");
  assert.equal(phoneProblem(null), "Missing phone number");
  assert.equal(phoneProblem("   "), "Missing phone number");
});

test("non-international format has clear error", () => {
  const problem = phoneProblem("0771234567"); // Local Sri Lankan format
  assert.ok(problem);
  assert.match(problem, /international format/);
  assert.match(problem, /\+94 77 123 4567/); // Shows example
});
