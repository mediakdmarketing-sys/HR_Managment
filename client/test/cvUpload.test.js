import assert from "node:assert/strict";
import test from "node:test";
import { cvFileProblem, MAX_CV_BYTES } from "../src/utils/cvUpload.js";

test("only PDF, DOC and DOCX files up to 5 MB are accepted", () => {
  assert.equal(cvFileProblem({ name: "cv.pdf", size: 1000 }), null);
  assert.equal(cvFileProblem({ name: "CV.DOCX", size: 1000 }), null);
  assert.equal(cvFileProblem({ name: "old.doc", size: 1000 }), null);
  assert.equal(cvFileProblem({ name: "cv.pdf", size: MAX_CV_BYTES }), null);
  assert.match(cvFileProblem({ name: "cv.exe", size: 1000 }), /Only PDF, DOC and DOCX/);
  assert.match(cvFileProblem({ name: "cv", size: 1000 }), /Only PDF, DOC and DOCX/);
  assert.match(cvFileProblem({ name: "cv.pdf", size: 0 }), /empty/);
  assert.match(cvFileProblem({ name: "cv.pdf", size: MAX_CV_BYTES + 1 }), /over the 5 MB limit/);
  assert.match(cvFileProblem(null), /Choose a CV file/);
});
