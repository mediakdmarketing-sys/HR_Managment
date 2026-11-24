import assert from "node:assert/strict";
import test from "node:test";
import { checkProductionEnv } from "../../scripts/productionEnv.mjs";

const KEY = "0".repeat(64);

test("a good production file passes and only names are reported", () => {
  const result = checkProductionEnv(`STORAGE_BUCKET=b.firebasestorage.app\nRECRUITMENT_CREDENTIALS_KEY=${KEY}\nOPENROUTER_ALLOW_HR_DATA=false\n`);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.names, ["STORAGE_BUCKET", "RECRUITMENT_CREDENTIALS_KEY", "OPENROUTER_ALLOW_HR_DATA"]);
  assert.ok(!JSON.stringify(result).includes(KEY));
});

test("names Firebase reserves are refused", () => {
  const { errors } = checkProductionEnv(`FIREBASE_PROJECT_ID=x\nGOOGLE_APPLICATION_CREDENTIALS=y\nPORT=5000\nRECRUITMENT_CREDENTIALS_KEY=${KEY}\n`);
  assert.equal(errors.length, 3);
});

test("sending HR records to the chat provider needs an explicit confirmation", () => {
  const file = `RECRUITMENT_CREDENTIALS_KEY=${KEY}\nOPENROUTER_ALLOW_HR_DATA=true\n`;
  assert.equal(checkProductionEnv(file).errors.length, 1);
  assert.equal(checkProductionEnv(file, { hrDataConfirmed: true }).errors.length, 0);
});

test("a malformed or missing encryption key is flagged", () => {
  assert.match(checkProductionEnv("RECRUITMENT_CREDENTIALS_KEY=short\n").errors[0], /32 bytes/);
  assert.match(checkProductionEnv("STORAGE_BUCKET=b\n").warnings.join(" "), /RECRUITMENT_CREDENTIALS_KEY is empty/);
});

test("unused development settings are called out", () => {
  assert.match(checkProductionEnv(`JWT_SECRET=x\nDB_PASSWORD=y\nRECRUITMENT_CREDENTIALS_KEY=${KEY}\n`).warnings.join(" "), /JWT_SECRET is not used/);
});

test("emailed-link address, system email and optional features are checked by name", () => {
  const bad = checkProductionEnv([
    `RECRUITMENT_CREDENTIALS_KEY=${KEY}`, `IDENTITY_ENCRYPTION_KEY=${KEY}`, "APP_URL=https://app.example.test/login",
    "SMTP_HOST=smtp://mail.example.test", "SMTP_PORT=80", "MS_OAUTH_CLIENT_ID=abc", "MS_OAUTH_TENANT=common", "MAIL_ACCOUNT_LIMIT=50",
  ].join("\n"));
  const notes = bad.warnings.join(" ");
  for (const expected of [/APP_URL should be the address alone/, /half set up: SMTP_USER, SMTP_PASS/, /not a mail port/, /server name only/, /needs MS_OAUTH_CLIENT_ID/, /not a shared endpoint/, /3 to 20/]) {
    assert.match(notes, expected);
  }
  assert.match(bad.errors.join(" "), /must not be the same/);
  assert.ok(!JSON.stringify(bad).includes(KEY));

  const good = checkProductionEnv([
    `RECRUITMENT_CREDENTIALS_KEY=${KEY}`, `IDENTITY_ENCRYPTION_KEY=${"1".repeat(64)}`, "STORAGE_BUCKET=b", "APP_URL=https://app.example.test",
    "SMTP_HOST=smtp.example.test", "SMTP_PORT=465", "SMTP_USER=system@example.test", "SMTP_PASS=made-up",
  ].join("\n"));
  assert.deepEqual([good.errors, good.warnings], [[], []]);
});
