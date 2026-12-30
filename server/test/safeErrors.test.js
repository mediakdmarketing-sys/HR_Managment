// Unexpected server failures are logged, never sent to the browser. Fictional messages only.
import assert from "node:assert/strict";
import { test } from "node:test";
import express from "express";
import { handleUnexpectedError, safeServerErrors, SERVER_ERROR } from "../utils/safeErrors.js";

test("500 responses and unhandled errors carry no technical detail; deliberate messages stay", async () => {
  const app = express();
  app.use(safeServerErrors);
  app.use(express.json({ limit: "1kb" }));
  app.get("/database", (_req, res) => res.status(500).json({ success: false, message: "9 FAILED_PRECONDITION: the query requires an index" }));
  app.get("/crash", () => { throw new Error("Cannot read properties of undefined (reading 'id')"); });
  app.get("/refused", (_req, res) => res.status(400).json({ success: false, message: "Enter a valid email address" }));
  app.post("/data", (_req, res) => res.json({ success: true }));
  app.use(handleUnexpectedError);
  const server = await new Promise((resolve) => { const running = app.listen(0, "127.0.0.1", () => resolve(running)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const logged = [];
  const original = console.error;
  console.error = (...parts) => logged.push(parts.join(" "));
  try {
    for (const path of ["/database", "/crash"]) {
      const response = await fetch(`${base}${path}`);
      assert.equal(response.status, 500, path);
      assert.deepEqual(await response.json(), { success: false, message: SERVER_ERROR }, path);
    }
    assert.equal((await (await fetch(`${base}/refused`)).json()).message, "Enter a valid email address");
    const large = await fetch(`${base}/data`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ a: "x".repeat(2000) }) });
    assert.deepEqual([large.status, (await large.json()).message], [413, "That file or request is too large."]);
    assert.ok(logged.some((line) => line.includes("FAILED_PRECONDITION")), "the detail is in the server log");
  } finally {
    console.error = original;
    await new Promise((resolve) => server.close(resolve));
  }
});
