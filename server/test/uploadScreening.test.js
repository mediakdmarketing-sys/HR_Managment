// PDF screening and the virus-scan hook. Generated files and a local stand-in for clamd only.
import assert from "node:assert/strict";
import net from "node:net";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { screenPdfUpload } from "../utils/uploadScreening.js";
import { pdfFile } from "./support/pdf.js";

const screen = (bytes, env = {}) => screenPdfUpload(bytes, { env });
const refused = { statusCode: 400, code: "FILE_REJECTED" };

test("an ordinary PDF is accepted, including one with a web link or compressed content", async () => {
  await screen(pdfFile());
  await screen(pdfFile({
    page: "/Annots[4 0 R]",
    objects: ["<</Type/Annot/Subtype/Link/Rect[0 0 10 10]/A<</S/URI/URI(https://example.test/JS/Launch)>>>>"],
  }));
  const content = deflateSync(Buffer.from("BT /F1 12 Tf (/JavaScript) Tj ET"));
  await screen(pdfFile({ page: "/Contents 4 0 R", objects: [`<</Length ${content.length}/Filter/FlateDecode>>\nstream\n${content.toString("latin1")}\nendstream`] }));
});

test("scripts, embedded files and launch actions are refused, however the name is written", async () => {
  const script = "<</S/JavaScript/JS(app.alert(1))>>";
  for (const [label, file] of [
    ["open action", pdfFile({ catalog: `/OpenAction ${script}` })],
    ["escaped name", pdfFile({ catalog: "/OpenAction <</S/J#61vaScript/J#53(app.alert(1))>>" })],
    ["page action", pdfFile({ page: `/AA<</O ${script}>>` })],
    ["launch", pdfFile({ catalog: "/OpenAction <</S/Launch/F(cmd.exe)>>" })],
    ["embedded file", pdfFile({ catalog: "/Names<</EmbeddedFiles<</Names[]>>>>" })],
  ]) {
    await assert.rejects(screen(file), refused, label);
  }
});

test("a file that is not a readable PDF is refused", async () => {
  await assert.rejects(screen(Buffer.from("%PDF-1.4\nnot really\n%%EOF")), refused);
});

test("with a virus scanner configured, its verdict decides, and no answer means no upload", async () => {
  const received = [];
  let verdict = "stream: OK\0";
  const clamd = net.createServer((socket) => {
    let data = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      data = Buffer.concat([data, chunk]);
      if (data.length >= 4 && data.subarray(-4).equals(Buffer.alloc(4))) { received.push(data); socket.end(verdict); }
    });
  });
  await new Promise((resolve) => clamd.listen(0, "127.0.0.1", resolve));
  const env = { CLAMAV_HOST: "127.0.0.1", CLAMAV_PORT: String(clamd.address().port) };
  try {
    await screen(pdfFile(), env);
    assert.ok(received[0].subarray(0, 10).equals(Buffer.from("zINSTREAM\0")));
    assert.ok(received[0].includes(pdfFile()), "the whole file is sent");
    verdict = "stream: Eicar-Signature FOUND\0";
    await assert.rejects(screen(pdfFile(), env), refused);
    verdict = "INSTREAM size limit exceeded. ERROR\0";
    await assert.rejects(screen(pdfFile(), env), { code: "SCAN_UNAVAILABLE" });
  } finally {
    await new Promise((resolve) => clamd.close(resolve));
  }
  await assert.rejects(screen(pdfFile(), env), { statusCode: 503, code: "SCAN_UNAVAILABLE" });
});
