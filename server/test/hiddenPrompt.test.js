import test from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { askHidden } from "../utils/hiddenPrompt.js";

const terminal = () => {
  const input = Object.assign(new PassThrough(), { isTTY: true, raw: [], setRawMode(value) { this.raw.push(value); } });
  const written = [];
  return { input, written, output: { write: (text) => written.push(text) } };
};

test("the secret is returned on Enter and never shown", async () => {
  const { input, output, written } = terminal();
  const answer = askHidden("Password: ", { input, output });
  input.write("fictional-paX\bss");
  input.write("\r");
  assert.equal(await answer, "fictional-pass");
  assert.equal(written.join(""), "Password: \n");
  assert.deepEqual(input.raw, [true, false]);
});

test("cancelling, or no terminal, is an error", async () => {
  const { input, output } = terminal();
  const answer = askHidden("Password: ", { input, output });
  input.write("abc\u0003");
  await assert.rejects(answer, /Cancelled/);
  await assert.rejects(askHidden("Password: ", { input: new PassThrough(), output }), /terminal window/);
});
