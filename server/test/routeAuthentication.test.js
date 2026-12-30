// Every API route refuses a request that carries no sign-in, except the few that are public by
// design. The routes are read from the routers themselves, so a new one is checked without this
// file being edited. The database and Firebase Auth are fakes.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { after, before, mock, test } from "node:test";
import { createFakeFirestore } from "./support/fakeFirestore.js";

process.env.NODE_ENV = "test";

// route file -> the routes in it that anyone may call (each has its own protection).
const PUBLIC = {
  "auth.route.js": ["POST /login", "POST /logout", "POST /forgot-password"], // rate limited; no HR data
  "assessment.route.js": ["POST /open", "POST /start", "POST /save", "POST /submit", "POST /audio", "POST /audio/remove"], // a candidate's private random link, checked on the server
  "leavePortal.route.js": ["POST /request-code", "POST /verify", "GET /me", "POST /requests"], // emailed private link, one-time code, then a short session
  "payslipShare.route.js": ["GET /:token"], // a long random link
  "reportUpload.route.js": ["POST /check", "POST /"], // a private one-time upload link
  "salaryConfirmation.route.js": ["POST /request-code", "POST /verify", "GET /me", "POST /respond"], // emailed private link, one-time code, then a short session
  "whatsappWebhook.route.js": ["GET /", "POST /"], // provider signature and verify token
};

// Where index.js mounts each router.
const index = readFileSync(new URL("../index.js", import.meta.url), "utf8");
const imports = Object.fromEntries([...index.matchAll(/import (\w+) from "\.\/routes\/([\w.]+\.js)"/g)].map((found) => [found[1], found[2]]));
const mounts = [...index.matchAll(/app\.use\("(\/api[^"]*)", (\w+)\);/g)]
  .filter((found) => imports[found[2]])
  .map((found) => ({ at: found[1], file: imports[found[2]] }));

let server; let baseUrl;
const routes = [];
before(async () => {
  const database = createFakeFirestore();
  const firebaseAuth = { verifyIdToken: async () => { throw Object.assign(new Error("invalid"), { code: "auth/argument-error" }); } };
  mock.module(new URL("../config/firebase.js", import.meta.url).href, { namedExports: { firestore: database, firebaseAuth, storageBucket: {}, admin: {} } });
  const express = (await import("express")).default;
  const app = express();
  app.use(express.json());
  for (const { at, file } of mounts) {
    const router = (await import(`../routes/${file}`)).default;
    app.use(at, router);
    for (const layer of router.stack) {
      if (!layer.route) continue;
      for (const method of Object.keys(layer.route.methods)) routes.push({ file, at, path: layer.route.path, method: method.toUpperCase() });
    }
  }
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));

test("every route file is mounted and therefore checked", () => {
  const files = readdirSync(new URL("../routes/", import.meta.url)).filter((name) => name.endsWith(".js"));
  assert.deepEqual(files.filter((name) => !mounts.some((mount) => mount.file === name)), []);
});

test("no route answers a signed-out request, apart from the public ones", async () => {
  const open = [];
  let checked = 0;
  for (const { file, at, path, method } of routes) {
    if (PUBLIC[file]?.includes(`${method} ${path}`)) continue;
    checked += 1;
    const url = `${baseUrl}${at.replace(":id", "x1")}${path.replace(/:\w+/g, "x1")}`;
    for (const headers of [{}, { Authorization: "Bearer forged-token" }]) {
      const response = await fetch(url, { method, headers, redirect: "manual" });
      await response.arrayBuffer();
      if (response.status !== 401) open.push(`${method} ${at}${path} -> ${response.status}`);
    }
  }
  assert.ok(checked > 100, `only ${checked} routes were found`);
  assert.deepEqual([...new Set(open)], []);
});
