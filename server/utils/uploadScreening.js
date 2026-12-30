/**
 * Checks on an uploaded PDF before it is stored.
 *
 * 1. Structure: a PDF that carries scripts, embedded files or actions that start programs or send
 *    data is refused, as is one that cannot be read or is password protected. This is not virus
 *    scanning: it does not recognise malicious code hidden in fonts or images.
 * 2. Virus scan: only when CLAMAV_HOST names a ClamAV daemon (clamd). If it is set and cannot be
 *    reached, the file is not accepted.
 */
import net from "node:net";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const MAX_PAGES = 500;
const SCAN_TIMEOUT_MS = 20_000;

const refused = (message) => Object.assign(new Error(message), { statusCode: 400, code: "FILE_REJECTED" });
const active = () => refused("This PDF contains scripts, attached files or actions, which are not accepted. Print it to a new PDF and upload that.");
const unavailable = () => Object.assign(new Error("The file could not be virus-checked just now. Nothing was saved; please try again."), { statusCode: 503, code: "SCAN_UNAVAILABLE" });

// Names written in the file itself. Stream contents and text strings are removed first, so
// compressed data or a web address cannot be mistaken for one.
const ACTIVE_NAMES = /\/(JavaScript|JS|Launch|EmbeddedFiles?|RichMedia|XFA|SubmitForm|ImportData|GoToE)(?![A-Za-z0-9])/;
const hasActiveNames = (bytes) => ACTIVE_NAMES.test(Buffer.from(bytes).toString("latin1")
  .replace(/stream\r?\n[\s\S]*?endstream/g, "stream endstream")
  .replace(/\((?:\\[\s\S]|[^\\()])*\)/g, "()")
  .replace(/#([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))));

// What the PDF reader itself finds, including what is packed inside compressed objects.
const inspect = async (bytes) => {
  const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true, verbosity: 0 });
  try {
    let document;
    try {
      document = await task.promise;
    } catch (error) {
      throw Object.assign(refused(error?.name === "PasswordException"
        ? "This PDF is password protected. Remove the password and upload it again."
        : "This file could not be read as a PDF."), { unreadable: true });
    }
    if (document.numPages > MAX_PAGES) throw refused(`The PDF may have at most ${MAX_PAGES} pages.`);
    if (await document.getJSActions() || Object.keys(await document.getAttachments() || {}).length) throw active();
    for (let number = 1; number <= document.numPages; number += 1) {
      const page = await document.getPage(number);
      if (await page.getJSActions()) throw active();
      // A link to anything but a web or mail address (for example a program on the computer).
      const annotations = await page.getAnnotations();
      if (annotations.some((item) => item.subtype === "FileAttachment" || (item.unsafeUrl && !/^(https?|mailto|tel):/i.test(item.unsafeUrl)))) throw active();
    }
  } finally {
    await task.destroy().catch(() => {});
  }
};

// clamd's INSTREAM protocol: length-prefixed chunks, ended by an empty one.
export const scanWithClamav = (bytes, { host, port = 3310, timeout = SCAN_TIMEOUT_MS } = {}) => new Promise((resolve, reject) => {
  let reply = "";
  const socket = net.connect({ host, port: Number(port) }, () => {
    socket.write("zINSTREAM\0");
    for (let offset = 0; offset < bytes.length; offset += 65536) {
      const chunk = bytes.subarray(offset, offset + 65536);
      const size = Buffer.alloc(4);
      size.writeUInt32BE(chunk.length);
      socket.write(size);
      socket.write(chunk);
    }
    socket.write(Buffer.alloc(4));
  });
  socket.setTimeout(timeout, () => socket.destroy(new Error("timeout")));
  socket.on("data", (data) => { reply += data; });
  socket.on("error", () => reject(unavailable()));
  socket.on("close", () => {
    if (/\bFOUND\b/.test(reply)) return reject(refused("The virus check flagged this file, so it was not accepted."));
    return /\bOK\b/.test(reply) ? resolve() : reject(unavailable());
  });
});

// `allowUnreadable` is for CVs: a scanned or damaged PDF that the reader cannot open is still kept
// for HR (who enter the details by hand), but only after the byte-level check for scripts and
// launch actions and the virus scan. A file the reader CAN open gets the full structural check.
export const screenPdfUpload = async (bytes, { env = process.env, allowUnreadable = false } = {}) => {
  if (hasActiveNames(bytes)) throw active();
  try {
    await inspect(bytes);
  } catch (error) {
    if (!(allowUnreadable && error.unreadable)) throw error;
  }
  const host = String(env.CLAMAV_HOST || "").trim();
  if (host) await scanWithClamav(bytes, { host, port: env.CLAMAV_PORT || 3310 });
};
