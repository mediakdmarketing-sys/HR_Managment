// The browser SDK must have no direct access to Firestore or Storage, even when signed in as HR:
// every read and write goes through the server. Runs the project's own rules in the emulators.
import "./emulatorEnv.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assertEmulatorOnly, EMULATOR_PROJECT, hosts } from "./emulatorEnv.js";

const { firestore, firebaseAuth } = await import("../../config/firebase.js");
await assertEmulatorOnly({ firestore, firebaseAuth });

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const clientRequire = createRequire(pathToFileURL(`${path.join(root, "client")}${path.sep}`));
const { initializeApp, deleteApp } = clientRequire("firebase/app");
const { getAuth, connectAuthEmulator, signInWithEmailAndPassword } = clientRequire("firebase/auth");
const db = clientRequire("firebase/firestore");
const storage = clientRequire("firebase/storage");

const COLLECTIONS = ["employees", "employeeIdentityDocs", "personnelDocuments", "payrollRecords", "payslipShares", "employeeAuditLog", "adminAuditLog", "recruitmentCandidates", "recruitmentSettings", "anythingElse"];
const apps = [];
const connect = (name) => {
  const app = initializeApp({ apiKey: "fake-api-key", projectId: EMULATOR_PROJECT, storageBucket: `${EMULATOR_PROJECT}.appspot.com` }, name);
  apps.push(app);
  const [host, port] = hosts.firestore.split(":");
  const database = db.getFirestore(app);
  db.connectFirestoreEmulator(database, host, Number(port));
  const files = storage.getStorage(app);
  const [storageHost, storagePort] = hosts.storage.split(":");
  storage.connectStorageEmulator(files, storageHost, Number(storagePort));
  const auth = getAuth(app);
  connectAuthEmulator(auth, `http://${hosts.auth}`, { disableWarnings: true });
  return { auth, database, files };
};

let hr;
let visitor;
before(async () => {
  const user = await firebaseAuth.createUser({ email: "rules.hr@example.test", password: "Test-pass-12345" });
  await firestore.collection("employees").doc("RULES1").set({ uid: user.uid, role: "HR", status: "Active" });
  hr = connect("rules-hr");
  visitor = connect("rules-visitor");
  await signInWithEmailAndPassword(hr.auth, "rules.hr@example.test", "Test-pass-12345");
});
after(async () => {
  await Promise.all(apps.map((app) => deleteApp(app)));
  const user = await firebaseAuth.getUserByEmail("rules.hr@example.test").catch(() => null);
  if (user) await firebaseAuth.deleteUser(user.uid);
  await firestore.collection("employees").doc("RULES1").delete();
});

const denied = (error) => error.code === "permission-denied" || error.code === "storage/unauthorized";

test("the Storage rules the emulators load are the ones that get deployed", () => {
  // Firestore's are loaded straight from the project's file (see emulatorEnv.js).
  const read = (file) => readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  assert.equal(read(path.join(here, "storage.rules")), read(path.join(root, "storage.rules")));
});

for (const who of ["a signed-in HR user", "a visitor"]) {
  test(`${who} cannot read or write Firestore directly`, async () => {
    const { database } = who === "a visitor" ? visitor : hr;
    for (const name of COLLECTIONS) {
      await assert.rejects(db.getDoc(db.doc(database, name, "RULES1")), denied, `read ${name}`);
      await assert.rejects(db.getDocs(db.collection(database, name)), denied, `list ${name}`);
      await assert.rejects(db.setDoc(db.doc(database, name, "probe"), { role: "HR" }), denied, `write ${name}`);
    }
  });

  test(`${who} cannot read or write Storage directly`, async () => {
    const { files } = who === "a visitor" ? visitor : hr;
    const target = storage.ref(files, "identity/probe.png");
    await assert.rejects(storage.getDownloadURL(target), denied);
    await assert.rejects(storage.uploadString(target, "x"), denied);
  });
}
