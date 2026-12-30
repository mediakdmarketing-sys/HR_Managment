import { cleanPersonName } from "../utils/candidateName.js";
import test from "node:test";
import assert from "node:assert/strict";
import { readCvDetails } from "../utils/cvDetails.js";

const file = (text, fileName = "cv.txt") => ({ fileName, contentType: "text/plain", base64: Buffer.from(text).toString("base64") });

test("name, email and phone are read from the CV text", async () => {
  const details = await readCvDetails(file("Asha Perera\nEmail: asha@example.test\nPhone: 077 123 4567\n\nSkills\nReact, Node"));
  assert.deepEqual(details, { name: "Asha Perera", email: "asha@example.test", phone: "077 123 4567", message: null });
});

test("what the CV does not state stays empty, and a file of another type is refused", async () => {
  const details = await readCvDetails(file("skills and experience only"));
  assert.equal(details.email, "");
  assert.equal(details.phone, "");
  await assert.rejects(readCvDetails(file("x", "cv.exe")), { code: "INVALID_FILE_TYPE" });
});

test("a name is read with a trailing note or with initials", () => {
  assert.equal(cleanPersonName("Alex Carter [Sample]"), "Alex Carter");
  assert.equal(cleanPersonName("W. M. S. K. Bandara"), "W. M. S. K. Bandara");
  assert.equal(cleanPersonName("K.M.Perera"), "K. M. Perera");
  assert.equal(cleanPersonName("Full Stack Web Developer"), null);
});
