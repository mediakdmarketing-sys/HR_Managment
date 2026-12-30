import assert from "node:assert/strict";
import test from "node:test";
import { parseLinks } from "../src/utils/links.js";

test("web addresses are read from a link answer, several at a time", () => {
  assert.deepEqual(parseLinks("https://github.com/dana-fictional\nportfolio.example.test/work, http://a.example.test/x").links, [
    "https://github.com/dana-fictional", "https://portfolio.example.test/work", "http://a.example.test/x",
  ]);
});

test("only http and https become links; anything else is flagged", () => {
  const { links, bad } = parseLinks("javascript:alert(1) data:image/png ftp://files.example.test notaurl https://ok.example.test");
  assert.deepEqual(links, ["https://ok.example.test/"]);
  assert.deepEqual(bad, ["javascript:alert(1)", "data:image/png", "ftp://files.example.test", "notaurl"]);
  assert.deepEqual(parseLinks("").links, []);
});
