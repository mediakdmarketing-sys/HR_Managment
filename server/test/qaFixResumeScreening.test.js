// QA fix B-15 / TC-CAND-009 / TC-CAND-010: every path that stores a CV screens PDFs for active content.
import assert from "node:assert/strict";
import { test } from "node:test";
import { screenResumeUpload } from "../utils/recruitmentResume.js";
import { pdfFile } from "./support/pdf.js";

const b64 = (bytes) => Buffer.from(bytes).toString("base64");
const upload = (file, fileName = "cv.pdf") => screenResumeUpload({ fileName, base64: b64(file), contentType: "application/pdf" });

test("B-15: a CV PDF with JavaScript, a launch action or an embedded file is refused", async () => {
  for (const file of [
    pdfFile({ catalog: "/OpenAction <</S/JavaScript/JS(app.alert(1))>>" }),
    pdfFile({ catalog: "/OpenAction <</S/Launch/F(cmd.exe)>>" }),
    pdfFile({ catalog: "/Names<</EmbeddedFiles<</Names[]>>>>" }),
  ]) {
    await assert.rejects(upload(file), { statusCode: 400, code: "FILE_REJECTED" });
  }
});

test("B-15: an ordinary CV PDF is still accepted, and other CV types are unaffected", async () => {
  const ok = await upload(pdfFile());
  assert.equal(ok.extension, ".pdf");
  const txt = await screenResumeUpload({ fileName: "cv.txt", base64: b64("Jane Doe\nExperience: five years"), contentType: "text/plain" });
  assert.equal(txt.extension, ".txt");
});

test("B-15: type and signature checks still run first", async () => {
  await assert.rejects(upload(Buffer.from("MZ not a pdf"), "cv.pdf"), { code: "INVALID_FILE_TYPE" });
  await assert.rejects(upload(Buffer.from("x"), "cv.exe"), { code: "INVALID_FILE_TYPE" });
});

test("B-15: a scanned or damaged CV PDF is still kept (HR enter details by hand) unless it carries active content", async () => {
  const damaged = await upload(Buffer.from("%PDF-1.4\n%garbage that is not a real pdf"));
  assert.equal(damaged.extension, ".pdf");
  await assert.rejects(upload(Buffer.from("%PDF-1.4\n1 0 obj\n<</OpenAction<</S/JavaScript/JS(app.alert(1))>>>>\nendobj")), { code: "FILE_REJECTED" });
});
