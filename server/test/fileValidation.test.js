// Upload checks: extension, declared type and content must agree, on every endpoint that stores a
// file. Firestore and Cloud Storage are in-memory fakes; all files are made up here.
import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { createFakeFirestore } from "./support/fakeFirestore.js";

process.env.NODE_ENV = "test";
// Identity numbers are encrypted before storage; a throwaway key for these tests.
process.env.IDENTITY_ENCRYPTION_KEY = Buffer.alloc(32, 3).toString("base64");

const database = createFakeFirestore({});
const stored = [];
const signed = [];
const storageBucket = {
  file: (path) => ({
    save: async (bytes, options) => { stored.push({ path, bytes, contentType: options.metadata.contentType }); },
    delete: async () => {},
    getSignedUrl: async (options) => { signed.push({ path, ...options }); return ["https://storage.example.test/signed"]; },
  }),
};
mock.module(new URL("../config/firebase.js", import.meta.url).href, { namedExports: { firestore: database, firebaseAuth: {}, storageBucket, admin: {} } });
const leaves = [];
mock.module(new URL("../services/leaveService.js", import.meta.url).href, { namedExports: { createLeaveRequest: async (input) => { leaves.push(input); return { id: "leave-1" }; } } });
const images = [];
mock.module(new URL("../services/templateService.js", import.meta.url).href, { namedExports: { saveImage: async (kind, image) => { images.push({ kind, ...image }); return image; } } });

const { UPLOAD_RULES, validateUpload, downloadHeadersFor } = await import("../utils/fileValidation.js");
const { validateResumeUpload } = await import("../utils/recruitmentResume.js");
const { generateSignedUrl } = await import("../utils/storageUtils.js");
const { uploadEmployeeDocumentService } = await import("../services/userService.js");
const { addIdentityDocService } = await import("../services/identityDocService.js");
const { createLeave } = await import("../controllers/leave.controller.js");
const { saveImage } = await import("../controllers/template.controller.js");

const utf16 = (text) => Buffer.from(text, "utf16le");
const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const ZIP = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const FILES = {
  pdf: Buffer.from("%PDF-1.4 fictional"),
  png: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]),
  jpg: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]),
  doc: Buffer.concat([OLE, Buffer.alloc(64), utf16("WordDocument")]),
  docx: Buffer.concat([ZIP, Buffer.from("[Content_Types].xml word/document.xml")]),
  txt: Buffer.from("Notes about a fictional person.\nSkills: <b> tags and C:\\paths"),
};
const BAD = {
  html: Buffer.from("<!DOCTYPE html><html><script>alert(1)</script></html>"),
  svg: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"),
  exe: Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]),
  zip: Buffer.concat([ZIP, Buffer.from("payload/run.exe")]),
  msi: Buffer.concat([OLE, Buffer.alloc(64), utf16("SummaryInformation")]),
  macroDocx: Buffer.concat([ZIP, Buffer.from("[Content_Types].xml word/document.xml word/vbaProject.bin")]),
  macroDoc: Buffer.concat([OLE, utf16("WordDocument"), utf16("_VBA_PROJECT")]),
};
const b64 = (bytes) => bytes.toString("base64");
const check = (fileName, bytes, contentType = "", rule = UPLOAD_RULES.personnelDocument) => validateUpload({ fileName, contentType, base64: b64(bytes) }, rule);
const rejected = (code) => (error) => error.statusCode === 400 && (!code || error.code === code);

beforeEach(() => { stored.length = 0; signed.length = 0; leaves.length = 0; images.length = 0; });

test("every format HR uses is accepted and gets its own content type", () => {
  for (const [extension, bytes] of Object.entries(FILES)) {
    const result = check(`file.${extension}`, bytes);
    assert.equal(result.extension, `.${extension}`);
    assert.ok(result.contentType);
  }
  assert.equal(check("PHOTO.JPEG", FILES.jpg, "image/jpeg").contentType, "image/jpeg");
  assert.equal(check("a.pdf", FILES.pdf, "application/octet-stream").contentType, "application/pdf");
  // Browser data: URLs are understood.
  assert.equal(validateUpload({ fileName: "a.pdf", contentType: "application/pdf", base64: `data:application/pdf;base64,${b64(FILES.pdf)}` }, UPLOAD_RULES.personnelDocument).extension, ".pdf");
});

test("web pages, scripts, programs and archives are rejected under any name", () => {
  for (const name of ["a.html", "a.htm", "a.svg", "a.exe", "a.js", "a.bat", "a.zip", "a.xlsm", "noextension", "a.pdf.exe"]) {
    assert.throws(() => check(name, FILES.pdf), rejected("INVALID_FILE_TYPE"), name);
  }
  for (const [label, bytes] of Object.entries(BAD)) {
    for (const extension of Object.keys(FILES)) {
      assert.throws(() => check(`file.${extension}`, bytes), rejected("INVALID_FILE_TYPE"), `${label} as ${extension}`);
    }
  }
});

test("a declared type or content that does not match the name is rejected", () => {
  assert.throws(() => check("a.pdf", FILES.pdf, "text/html"), rejected("INVALID_FILE_TYPE"));
  assert.throws(() => check("a.png", FILES.png, "image/jpeg"), rejected("INVALID_FILE_TYPE"));
  assert.throws(() => check("a.png", FILES.jpg), rejected("INVALID_FILE_TYPE"));
  assert.throws(() => check("a.docx", FILES.doc), rejected("INVALID_FILE_TYPE"));
});

test("size limits, empty files and broken base64", () => {
  const big = Buffer.concat([FILES.pdf, Buffer.alloc(5 * 1024 * 1024)]);
  assert.throws(() => check("a.pdf", big), rejected("INVALID_FILE_SIZE"));
  assert.equal(check("a.pdf", Buffer.concat([FILES.pdf, Buffer.alloc(5 * 1024 * 1024 - FILES.pdf.length)])).bytes.length, 5 * 1024 * 1024);
  for (const base64 of ["", "***", "abc"]) {
    assert.throws(() => validateUpload({ fileName: "a.pdf", base64 }, UPLOAD_RULES.personnelDocument), rejected());
  }
});

test("CV uploads and emailed CVs get the same content checks", () => {
  for (const extension of ["pdf", "doc", "docx", "txt"]) {
    assert.equal(validateResumeUpload({ fileName: `cv.${extension}`, base64: b64(FILES[extension]), contentType: "application/octet-stream" }).extension, `.${extension}`);
  }
  for (const [fileName, bytes] of [["cv.txt", BAD.html], ["cv.docx", BAD.zip], ["cv.doc", BAD.msi], ["cv.docx", BAD.macroDocx], ["cv.png", FILES.png]]) {
    assert.throws(() => validateResumeUpload({ fileName, base64: b64(bytes) }), (error) => /^INVALID_FILE/.test(error.code), fileName);
  }
});

const document = (extra) => uploadEmployeeDocumentService({ employeeId: "EMP1", category: "Employment Contract", title: "Contract", ...extra });

test("employee documents: a good file is stored with the verified type; a bad one leaves nothing", async () => {
  const saved = await document({ fileName: "contract.pdf", fileType: "application/octet-stream", fileBase64: `data:;base64,${b64(FILES.pdf)}` });
  assert.equal(saved.fileType, "application/pdf");
  assert.deepEqual(stored.map((file) => file.contentType), ["application/pdf"]);
  const records = Object.keys(database.dump("personnelDocuments")).length;
  await assert.rejects(document({ fileName: "page.html", fileType: "text/html", fileBase64: b64(BAD.html) }), rejected("INVALID_FILE_TYPE"));
  await assert.rejects(document({ fileName: "tool.pdf", fileType: "application/pdf", fileBase64: b64(BAD.exe) }), rejected("INVALID_FILE_TYPE"));
  assert.equal(stored.length, 1);
  assert.equal(Object.keys(database.dump("personnelDocuments")).length, records);
});

test("identity documents: only PDF and images, checked before anything is stored", async () => {
  const add = (fileName, bytes, fileContentType) => addIdentityDocService({ employeeId: "EMP1", type: "LK", fullNumber: "990000000V", fileBuffer: bytes, fileName, fileContentType });
  await add("scan.png", FILES.png, "image/png");
  assert.deepEqual(stored.map((file) => file.contentType), ["image/png"]);
  for (const [name, bytes, type] of [["scan.html", BAD.html, "text/html"], ["scan.docx", FILES.docx, ""], ["scan.jpg", BAD.exe, "image/jpeg"]]) {
    await assert.rejects(add(name, bytes, type), rejected("INVALID_FILE_TYPE"), name);
  }
  assert.equal(stored.length, 1);
  assert.equal(Object.keys(database.dump("employeeIdentityDocs")).length, 1);
});

const respond = async (handler, body) => {
  const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
  await handler({ body, user: { id: "HR1", name: "Hana" } }, res);
  return res;
};

test("leave attachments are checked by content, not by the stated type", async () => {
  assert.equal((await respond(createLeave, { attachment: "note.pdf", attachmentMime: "application/pdf", attachmentData: b64(FILES.pdf) })).statusCode, 201);
  assert.equal(leaves[0].attachmentMime, "application/pdf");
  const refused = await respond(createLeave, { attachment: "note.pdf", attachmentMime: "application/pdf", attachmentData: b64(BAD.html) });
  assert.equal(refused.statusCode, 400);
  assert.equal((await respond(createLeave, { attachment: "note.html", attachmentMime: "image/png", attachmentData: b64(FILES.png) })).statusCode, 400);
  assert.equal(leaves.length, 1);
  assert.equal((await respond(createLeave, {})).statusCode, 201); // no attachment is still fine
});

test("letterhead logo and signature must be real PNG or JPEG images", async () => {
  assert.equal((await respond(saveImage("logo"), { fileName: "logo.png", mime: "image/png", data: b64(FILES.png) })).statusCode, 200);
  assert.equal((await respond(saveImage("signature"), { fileName: "sign.png", mime: "image/png", data: b64(BAD.svg) })).statusCode, 400);
  assert.equal(images.length, 1);
});

test("only PDFs and images open in the browser; other stored files, old ones included, download", async () => {
  assert.match(downloadHeadersFor("employees/E/documents/x/a.pdf").responseDisposition, /^inline/);
  for (const name of ["old.html", "old.svg", "cv.docx", "notes.txt", "noextension"]) {
    const headers = downloadHeadersFor(`employees/E/documents/x/${name}`);
    assert.match(headers.responseDisposition, /^attachment/, name);
    assert.doesNotMatch(headers.responseType, /html|svg/);
  }
  await generateSignedUrl("employees/E/documents/x/old.html");
  assert.match(signed[0].responseDisposition, /^attachment/);
  assert.equal(signed[0].responseType, "application/octet-stream");
});
