import assert from "node:assert/strict";
import test from "node:test";
import { currencyOptions } from "../src/utils/payrollAttendance.js";

test("the currency dropdown keeps a stored currency", () => {
  assert.ok(currencyOptions("").some(([code]) => code === "LKR"));
  assert.ok(currencyOptions("SGD").some(([code]) => code === "SGD"));
});
