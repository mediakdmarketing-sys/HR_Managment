// F-07 identity numbers are encrypted at rest; F-18 documents belong to their employee.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { before, mock, test } from "node:test";
import { createFakeFirestore } from "./support/fakeFirestore.js";

const KEY = randomBytes(32).toString("base64");
const audit = [];
const database = createFakeFirestore();
let service;
let crypto_;

before(async () => {
  process.env.IDENTITY_ENCRYPTION_KEY = KEY;
  mock.module(new URL("../config/firebase.js", import.meta.url).href, { namedExports: { firestore: database } });
  mock.module(new URL("../services/auditService.js", import.meta.url).href, { namedExports: { logAudit: async (entry) => { audit.push(entry); } } });
  mock.module(new URL("../utils/storageUtils.js", import.meta.url).href, {
    namedExports: { uploadToStorage: async () => {}, generateSignedUrl: async () => "https://signed.invalid/x", deleteFromStorage: async () => {}, buildIdentityDocPath: () => "identity/x" },
  });
  service = await import("../services/identityDocService.js");
  crypto_ = await import("../utils/identityCrypto.js");
});

const NUMBER = "199012345678";

test("a new identity number is stored encrypted and revealed only to its own employee", async () => {
  const added = await service.addIdentityDocService({ employeeId: "emp-a", type: "LK", fullNumber: NUMBER, uploadedBy: "HR" });
  assert.equal(added._fullNumber, undefined);
  const stored = (await database.collection("employeeIdentityDocs").doc(added.id).get()).data();
  assert.ok(crypto_.isEncryptedIdentityNumber(stored._fullNumber));
  assert.ok(!JSON.stringify(stored).includes(NUMBER));
  assert.equal(stored.last4, "5678");
  assert.equal((await service.getFullIdentityNumberService(added.id, "HR", "emp-a")).fullNumber, NUMBER);
  assert.ok(!JSON.stringify(audit).includes(NUMBER), "the audit log never holds the number");

  const wrongOwner = { statusCode: 404 };
  await assert.rejects(() => service.getFullIdentityNumberService(added.id, "HR", "emp-b"), wrongOwner);
  await assert.rejects(() => service.getIdentityDocDownloadUrlService(added.id, "HR", "emp-b"), wrongOwner);
  await assert.rejects(() => service.updateIdentityVerificationService(added.id, "Verified", "HR", "emp-b"), wrongOwner);
  await assert.rejects(() => service.deleteIdentityDocService(added.id, "HR", "emp-b"), wrongOwner);
});

test("a number saved before encryption is still readable", async () => {
  const ref = await database.collection("employeeIdentityDocs").add({ employeeId: "emp-old", type: "NIC", _fullNumber: "901234567V" });
  assert.equal((await service.getFullIdentityNumberService(ref.id, "HR", "emp-old")).fullNumber, "901234567V");
});

test("a ciphertext cannot be moved to another employee", () => {
  const stored = crypto_.encryptIdentityNumber(NUMBER, "emp-a");
  assert.throws(() => crypto_.decryptIdentityNumber(stored, "emp-b"), { code: "IDENTITY_KEY_UNAVAILABLE" });
});

test("without a key nothing is saved", async () => {
  const saved = { identity: process.env.IDENTITY_ENCRYPTION_KEY, recruitment: process.env.RECRUITMENT_CREDENTIALS_KEY };
  delete process.env.IDENTITY_ENCRYPTION_KEY;
  delete process.env.RECRUITMENT_CREDENTIALS_KEY;
  try {
    await assert.rejects(() => service.addIdentityDocService({ employeeId: "emp-nokey", type: "LK", fullNumber: NUMBER }), { statusCode: 503 });
    assert.equal((await database.collection("employeeIdentityDocs").where("employeeId", "==", "emp-nokey").get()).size, 0);
  } finally {
    process.env.IDENTITY_ENCRYPTION_KEY = saved.identity;
    if (saved.recruitment) process.env.RECRUITMENT_CREDENTIALS_KEY = saved.recruitment;
  }
});

test("new numbers need the dedicated key; ones saved with the mail key stay readable", async () => {
  const { encryptSecret, loadCredentialKey } = await import("../utils/credentialCrypto.js");
  const saved = { identity: process.env.IDENTITY_ENCRYPTION_KEY, recruitment: process.env.RECRUITMENT_CREDENTIALS_KEY };
  const mailKey = Buffer.alloc(32, 9).toString("base64");
  try {
    process.env.RECRUITMENT_CREDENTIALS_KEY = mailKey;
    delete process.env.IDENTITY_ENCRYPTION_KEY;
    await assert.rejects(() => service.addIdentityDocService({ employeeId: "emp-mailkey", type: "LK", fullNumber: NUMBER }), { statusCode: 503 });
    const older = encryptSecret(NUMBER, loadCredentialKey(mailKey), "identity:emp-mailkey:number");
    assert.equal(crypto_.decryptIdentityNumber(older, "emp-mailkey"), NUMBER);
    process.env.IDENTITY_ENCRYPTION_KEY = mailKey;
    assert.throws(() => crypto_.encryptIdentityNumber(NUMBER, "emp-mailkey"), { code: "IDENTITY_KEY_UNAVAILABLE" });
    process.env.IDENTITY_ENCRYPTION_KEY = saved.identity;
    assert.equal(crypto_.isUnderIdentityKey(older, "emp-mailkey"), false);
    assert.equal(crypto_.decryptIdentityNumber(older, "emp-mailkey"), NUMBER);
    assert.equal(crypto_.isUnderIdentityKey(crypto_.encryptIdentityNumber(NUMBER, "emp-mailkey"), "emp-mailkey"), true);
  } finally {
    process.env.IDENTITY_ENCRYPTION_KEY = saved.identity;
    if (saved.recruitment) process.env.RECRUITMENT_CREDENTIALS_KEY = saved.recruitment;
    else delete process.env.RECRUITMENT_CREDENTIALS_KEY;
  }
});

test("short numbers are masked completely", () => {
  assert.equal(service.maskIdentityNumber("AB12"), "****");
});
