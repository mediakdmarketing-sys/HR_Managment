import test from "node:test";
import assert from "node:assert/strict";
import { candidatesFromTable, rowProblem } from "../src/utils/candidateImport.js";

test("columns are found by heading in any order and empty rows are skipped", () => {
  const rows = candidatesFromTable([["Phone Number", "Full Name", "E-mail"], ["0771234567", "Asha Perera", "asha@example.test"], ["", "", ""]]);
  assert.deepEqual(rows, [{ name: "Asha Perera", email: "asha@example.test", phone: "0771234567" }]);
  assert.throws(() => candidatesFromTable([["Email"], ["a@example.test"]]), /Name/);
});

test("rows with no name, no contact, a bad email or a duplicate are held back", () => {
  const saved = [{ email: "Asha@example.test", phone: "077 123 4567" }];
  assert.match(rowProblem({ name: "", email: "x@example.test" }, []), /name/);
  assert.match(rowProblem({ name: "B", email: "bad" }, []), /valid/);
  assert.match(rowProblem({ name: "B" }, []), /Needs/);
  assert.equal(rowProblem({ name: "B", file: {} }, []), "");
  assert.match(rowProblem({ name: "B", email: "asha@example.test" }, saved), /same email/);
  assert.match(rowProblem({ name: "B", phone: "0771234567" }, saved), /same phone/);
  assert.equal(rowProblem({ name: "B", email: "b@example.test" }, saved), "");
});
