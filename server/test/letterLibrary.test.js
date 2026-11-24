import assert from "node:assert/strict";
import test from "node:test";
import { createFakeFirestore } from "./support/fakeFirestore.js";
import { createLetterLibrary } from "../services/letterLibraryService.js";

const HR = { name: "Hana Admin" };
const OLD = { fileName: "old-logo.png", mime: "image/png", data: "T0xE", updatedBy: "Earlier HR", updatedAt: "2026-01-01T00:00:00Z" };
const image = (name) => ({ name, fileName: `${name}.png`, mime: "image/png", data: Buffer.from(name).toString("base64") });
const world = () => {
  const database = createFakeFirestore({ settings: { letterLogo: structuredClone(OLD), letterCompany: { name: "Fictional Ltd" } } });
  return { database, library: createLetterLibrary({ database }) };
};

test("the logo already saved is listed as the default and is not lost when another is chosen", async () => {
  const { library, database } = world();
  const [current] = await library.listAssets();
  assert.deepEqual([current.fileName, current.isDefault], ["old-logo.png", true]);
  for (const name of ["second", "third", "fourth"]) await library.addAsset("logo", image(name), HR);
  const logos = await library.listAssets();
  assert.equal(logos.length, 4);
  assert.equal(logos.filter((asset) => asset.isDefault).length, 1);
  const second = logos.find((asset) => asset.name === "second");
  await library.setDefault(second.id, HR);
  assert.equal(database.dump("settings").letterLogo.assetId, second.id);
  assert.ok((await library.listAssets()).some((asset) => asset.fileName === "old-logo.png"));
  assert.ok(Object.values(database.dump("settingsBackups")).some((copy) => copy.value.fileName === "old-logo.png"));
  await assert.rejects(library.archive(second.id, HR), { statusCode: 409 });
  await library.archive(current.id, HR);
  assert.equal((await library.listAssets()).length, 3);
  assert.equal((await library.imagesByIds([current.id]))[0].data, OLD.data, "an archived image can still be read");
});

test("saving a template again adds a version and keeps the earlier one", async () => {
  const { library, database } = world();
  const template = { type: "offer", name: "Developer offer", fields: { leavePolicy: "First wording" }, appearance: { themeColor: "#000000" }, assets: {} };
  assert.equal((await library.saveTemplate(template, HR)).version, 1);
  assert.equal((await library.saveTemplate({ ...template, fields: { leavePolicy: "Second wording" } }, HR)).version, 2);
  assert.equal(database.dump("letterTemplateVersions")["offer-developer-offer_v1"].fields.leavePolicy, "First wording");
  await assert.rejects(library.saveTemplate({ ...template, type: "memo" }, HR), { statusCode: 400 });
});

test("an issued letter keeps the company details and images it was made with", async () => {
  const { library, database } = world();
  const issued = await library.issue({ employeeId: "E1", type: "offer", fields: { fullName: "Test Person" } }, HR);
  const logoId = issued.snapshot.logoId;
  await library.addAsset("logo", image("new"), HR, { makeDefault: true });
  database.put("settings", "letterCompany", { name: "Renamed Ltd" });
  const [kept] = await library.listIssued("E1");
  assert.deepEqual([kept.snapshot.company.name, kept.snapshot.logoId], ["Fictional Ltd", logoId]);
});
