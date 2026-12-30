// The HTTP layer of employee deletion: route order and the guards that refuse a request before any
// database call. Only requests that are refused early are sent, so nothing real is read or changed.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import express from "express";
import userRouter from "../routes/user.route.js";
import {
  archiveEmployeeController, deleteAllEligible, deleteEmployeeProfileController, deleteSelected, restoreEmployeeController,
} from "../controllers/employeeDeletion.controller.js";

const NOW_SECONDS = () => Date.now() / 1000;
let server;
let base;
let user = { id: "HR1", role: "HR", auth_time: NOW_SECONDS() - 3600 };

before(async () => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { ...user }; next(); });
  app.post("/:id/delete-all-eligible", deleteAllEligible);
  app.post("/:id/delete-selected", deleteSelected);
  app.post("/:id/delete-profile", deleteEmployeeProfileController);
  app.post("/:id/archive", archiveEmployeeController);
  app.post("/:id/restore", restoreEmployeeController);
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));

const post = async (path, body) => {
  const response = await fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  return { status: response.status, json: await response.json() };
};

test("every deletion action asks for a recent password confirmation before doing anything", async () => {
  user = { id: "HR1", role: "HR", auth_time: NOW_SECONDS() - 3600 };
  for (const path of ["delete-all-eligible", "delete-selected", "delete-profile", "archive", "restore"]) {
    const { status, json } = await post(`/EMP1/${path}`, { categories: ["NOTIFICATIONS"] });
    assert.equal(status, 403, path);
    assert.equal(json.code, "REAUTH_REQUIRED", path);
    assert.equal(json.success, false);
  }
  user = { id: "HR1", role: "HR" }; // no auth_time at all
  assert.equal((await post("/EMP1/archive")).json.code, "REAUTH_REQUIRED");
});

test("a fresh sign-in that did not use a password is not accepted as password confirmation", async () => {
  for (const provider of ["custom", "google.com", "anonymous", undefined]) {
    user = { id: "HR1", role: "HR", auth_time: NOW_SECONDS() - 10, firebase: provider ? { sign_in_provider: provider } : undefined };
    for (const path of ["delete-profile", "archive"]) {
      const { status, json } = await post(`/EMP1/${path}`);
      assert.equal(status, 403, `${provider} ${path}`);
      assert.equal(json.code, "REAUTH_REQUIRED");
    }
  }
});

test("Delete Selected rejects anything but a list of data type names, once the password is fresh", async () => {
  user = { id: "HR1", role: "HR", auth_time: NOW_SECONDS() - 10, firebase: { sign_in_provider: "password" } };
  for (const categories of [undefined, "NOTIFICATIONS", { 0: "NOTIFICATIONS" }, [1, 2], [["NOTIFICATIONS"]], [null]]) {
    const { status, json } = await post("/EMP1/delete-selected", { categories });
    assert.equal(status, 400, JSON.stringify(categories));
    assert.match(json.message, /list of data types/);
  }
});

test("the static deletion routes are registered before /:id so they are not taken for an employee id", () => {
  const order = userRouter.stack.filter((layer) => layer.route).map((layer) => `${Object.keys(layer.route.methods)[0]} ${layer.route.path}`);
  const index = (entry) => order.indexOf(entry);
  assert.ok(index("get /archived") >= 0 && index("get /deletion-categories") >= 0, "the routes are missing");
  assert.ok(index("get /archived") < index("get /:id"), "/archived comes after /:id");
  assert.ok(index("get /deletion-categories") < index("get /:id"), "/deletion-categories comes after /:id");
  for (const entry of ["get /:id/deletion-impact", "post /:id/delete-all-eligible", "post /:id/delete-selected", "post /:id/delete-profile", "post /:id/archive", "post /:id/restore"]) {
    assert.ok(index(entry) >= 0, `${entry} is missing`);
  }
});
