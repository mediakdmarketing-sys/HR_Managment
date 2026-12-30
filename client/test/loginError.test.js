import test from "node:test";
import assert from "node:assert/strict";
import { loginErrorMessage } from "../src/utils/loginError.js";

test("a wrong email or password says so, without saying which", () => {
  for (const code of ["auth/invalid-credential", "auth/user-not-found", "auth/wrong-password"]) {
    assert.equal(loginErrorMessage({ code }), "The email or password is not correct.");
  }
});

test("a server that cannot be reached is not reported as a bad password", () => {
  assert.match(loginErrorMessage({ code: "ERR_NETWORK", request: {} }), /could not be reached/);
  assert.match(loginErrorMessage({ code: "auth/network-request-failed" }), /could not be reached/);
});

test("the server's own reason is kept, and anything unknown stays general", () => {
  assert.equal(loginErrorMessage({ response: { data: { message: "Account is not active" } }, request: {} }), "Account is not active");
  assert.equal(loginErrorMessage({ response: { data: {} }, request: {} }), "Login failed");
  assert.equal(loginErrorMessage(new Error("other")), "Login failed");
});
