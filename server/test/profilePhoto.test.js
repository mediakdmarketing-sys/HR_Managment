// Employee profile photos through the real user router: HR-only access, content checks,
// replacement, removal and the batch read. Firestore is in memory and auth is a stub; the
// "images" are a few header bytes, not pictures of anyone.
import assert from "node:assert/strict";
import { after, before, beforeEach, mock, test } from "node:test";
import { createFakeFirestore } from "./support/fakeFirestore.js";

const seed = () => ({
  employees: {
    HR1: { name: "Hana Admin", email: "hana@example.test", role: "HR", status: "Active" },
    EMP1: { name: "Nila Fictional", email: "nila@example.test", role: "Employee", status: "Active", department: "CSR" },
    EMP2: { name: "Omar Placeholder", email: "omar@example.test", role: "Employee", status: "Active" },
  },
});

let database;
let audit;
let failWrites = false;
let user;
let server;
let base;

const jpeg = (fill = 1) => ({ mime: "image/jpeg", data: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, fill, fill, fill]).toString("base64") });
const png = () => ({ mime: "image/png", data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]).toString("base64") });
const webp = () => ({ mime: "image/webp", data: Buffer.concat([Buffer.from("RIFF"), Buffer.from([20, 0, 0, 0]), Buffer.from("WEBPVP8 "), Buffer.alloc(4)]).toString("base64") });

before(async () => {
  database = createFakeFirestore(seed());
  const proxy = {
    collection: (name) => {
      const collection = database.collection(name);
      return {
        ...collection,
        doc: (id) => {
          const reference = database.collection(name).doc(id);
          return {
            ...reference,
            set: async (...args) => { if (failWrites && name === "profilePhotos") throw new Error("database unavailable"); return reference.set(...args); },
          };
        },
      };
    },
    runTransaction: (work) => database.runTransaction(work),
  };
  mock.module(new URL("../config/firebase.js", import.meta.url).href, {
    namedExports: { firestore: proxy, firebaseAuth: {}, storageBucket: {}, admin: {} },
  });
  mock.module(new URL("../middleware/authMiddleware.js", import.meta.url).href, {
    defaultExport: (req, res, next) => {
      if (!user) return res.status(401).json({ success: false, message: "Sign in required" });
      req.user = { ...user };
      return next();
    },
  });
  mock.module(new URL("../services/auditService.js", import.meta.url).href, {
    namedExports: { logAudit: async (entry) => { audit.push(entry); } },
  });
  const express = (await import("express")).default;
  const { default: router } = await import("../routes/user.route.js");
  const app = express();
  app.use(express.json({ limit: "8mb" }));
  app.use("/users", router);
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  base = `http://127.0.0.1:${server.address().port}/users`;
});
after(() => new Promise((resolve) => server.close(resolve)));
beforeEach(() => {
  database = createFakeFirestore(seed());
  audit = [];
  failWrites = false;
  user = { id: "HR1", role: "HR", name: "Hana Admin" };
});

const call = async (method, path, body) => {
  const response = await fetch(`${base}${path}`, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  return { status: response.status, json: await response.json() };
};
const stored = (id) => database.dump("profilePhotos")[id];

test("HR uploads, replaces and removes an employee's photo, with an audit entry each time", async () => {
  for (const [id, photo] of [["EMP1", jpeg()], ["EMP1", png()], ["EMP2", webp()]]) {
    const saved = await call("PUT", `/${id}/photo`, photo);
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    assert.equal(stored(id).data, photo.data);
  }
  assert.equal(stored("EMP1").mime, "image/png", "the new photo replaced the old one");
  assert.deepEqual(Object.keys(database.dump("profilePhotos")).sort(), ["EMP1", "EMP2"], "no extra copies");
  assert.equal((await call("GET", "/EMP1/photo")).json.data.mime, "image/png");

  assert.equal((await call("DELETE", "/EMP1/photo")).status, 200);
  assert.equal(stored("EMP1"), undefined);
  assert.equal((await call("GET", "/EMP1/photo")).json.data, null);
  assert.ok(stored("EMP2"), "removing one photo leaves the others");
  assert.deepEqual(database.dump("employees"), seed().employees, "employee records are not rewritten");
  assert.deepEqual(audit.map((entry) => entry.action), ["PROFILE_PHOTO_UPDATED", "PROFILE_PHOTO_UPDATED", "PROFILE_PHOTO_UPDATED", "PROFILE_PHOTO_REMOVED"]);
});

test("invalid, disguised and oversized uploads are refused and keep the previous photo", async () => {
  await call("PUT", "/EMP1/photo", jpeg());
  const before = stored("EMP1").data;
  const text = Buffer.from("<script>alert(1)</script> not an image").toString("base64");
  for (const [photo, message] of [
    [{ mime: "image/gif", data: jpeg().data }, /JPEG, PNG or WebP/],
    [{ mime: "application/x-msdownload", data: Buffer.from("MZ executable bytes").toString("base64") }, /JPEG, PNG or WebP/],
    [{ mime: "image/jpeg", data: text }, /not a valid image/],
    [{ mime: "image/png", data: jpeg().data }, /not a valid image/],
    [{ mime: "image/jpeg", data: "" }, /JPEG, PNG or WebP/],
    [{ mime: "image/jpeg", data: "%%%" }, /JPEG, PNG or WebP/],
    [{ mime: "image/jpeg", data: "A".repeat(400_004) }, /too large/],
  ]) {
    const refused = await call("PUT", "/EMP1/photo", photo);
    assert.equal(refused.status, 400, JSON.stringify(photo).slice(0, 80));
    assert.match(refused.json.message, message);
    assert.equal(stored("EMP1").data, before);
  }
});

test("a failed save keeps the previous photo and reports a safe message", async () => {
  await call("PUT", "/EMP1/photo", jpeg(1));
  const before = stored("EMP1").data;
  failWrites = true;
  const original = console.error;
  console.error = () => {};
  const failed = await call("PUT", "/EMP1/photo", jpeg(2));
  console.error = original;
  assert.equal(failed.status, 500);
  assert.equal(failed.json.message, "Could not save the profile photo.");
  assert.equal(stored("EMP1").data, before);
});

test("a photo cannot be stored for an employee who does not exist", async () => {
  assert.equal((await call("PUT", "/NOPE/photo", jpeg())).status, 404);
  assert.equal(stored("NOPE"), undefined);
});

test("signed-out users and non-HR roles cannot read, upload or delete photos", async () => {
  await call("PUT", "/EMP1/photo", jpeg());
  for (const [who, status] of [[null, 401], [{ id: "EMP2", role: "Employee" }, 403]]) {
    user = who;
    for (const [method, path, body] of [["PUT", "/EMP1/photo", jpeg(9)], ["DELETE", "/EMP1/photo"], ["GET", "/EMP1/photo"], ["GET", "/photos?ids=EMP1"], ["PUT", "/me/photo", jpeg()]]) {
      assert.equal((await call(method, path, body)).status, status, `${method} ${path}`);
    }
  }
  assert.equal(stored("EMP1").data, jpeg().data);
});

test("the batch read returns only existing photos and rejects paths and oversized lists", async () => {
  await call("PUT", "/EMP1/photo", jpeg());
  const batch = await call("GET", "/photos?ids=EMP1,EMP2,NOPE,EMP1");
  assert.deepEqual(Object.keys(batch.json.data), ["EMP1"]);
  assert.equal(batch.json.data.EMP1.mime, "image/jpeg");
  assert.deepEqual((await call("GET", "/photos")).json.data, {});
  assert.equal((await call("GET", `/photos?ids=${encodeURIComponent("a/b/c")}`)).status, 400);
  assert.equal((await call("GET", `/photos?ids=${Array.from({ length: 101 }, (_, i) => `E${i}`).join(",")}`)).status, 400);
});

test("the signed-in user's own photo still works and is checked the same way", async () => {
  assert.equal((await call("PUT", "/me/photo", jpeg())).status, 200);
  assert.ok(stored("HR1"));
  assert.equal((await call("PUT", "/me/photo", { mime: "image/jpeg", data: "AAAA" })).status, 400);
  assert.equal((await call("DELETE", "/me/photo")).status, 200);
  assert.equal(stored("HR1"), undefined);
});
