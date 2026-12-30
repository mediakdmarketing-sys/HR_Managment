// The text of an uploaded personnel document, read on this server only: nothing is sent to any outside service.
//   PDF with selectable text and Word (.docx) / text files: the text is taken from the file.
//   Scanned PDF pages and photos (.png, .jpg): local OCR (tesseract.js, English data installed with the app).
// The stored file is only read. PDFs are read a few pages at a time so one web request stays short.
import { createRequire } from "node:module";
import path from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import mammoth from "mammoth";
import { contentMatches } from "./fileValidation.js";

const require = createRequire(import.meta.url);

export const READABLE_EXTENSIONS = [".pdf", ".docx", ".txt", ".png", ".jpg", ".jpeg"];
export const MAX_PAGES = 8;
const MAX_TEXT = 40_000; // per page
// Fewer characters than this (a scanner app's stamp, for example) means the page is a picture.
const MIN_TEXT_PER_PAGE = 80;
const OCR_PIXELS = 2200; // longest side of the picture given to OCR
// The hosted site cuts a request off after 60 seconds, so a page there must answer before that. On a local or
// own server there is no such limit, and a busy computer can need far longer than 50 seconds for one scan.
const PAGE_TIMEOUT_MS = process.env.K_SERVICE ? 50_000 : 150_000;
const IDLE_MS = 60_000;

const failure = (statusCode, message) => Object.assign(new Error(message), { statusCode });

// One OCR worker, one picture at a time: OCR is heavy, and two at once would only slow both.
let worker = null;
let idleTimer = null;
let queue = Promise.resolve();

const startWorker = async () => {
  const { createWorker } = require("tesseract.js");
  const data = path.dirname(require.resolve("@tesseract.js-data/eng/package.json"));
  // cacheMethod "none": the language data ships with the app, and a hosted server's folder is read-only.
  return createWorker("eng", 1, { langPath: path.join(data, "4.0.0_best_int"), cacheMethod: "none", gzip: true, errorHandler: () => {} });
};

const stopWorker = async () => {
  const running = worker;
  worker = null;
  if (running) await running.then((instance) => instance.terminate()).catch(() => {});
};

const recognise = (picture, timeoutMs = PAGE_TIMEOUT_MS) => {
  const run = async () => {
    clearTimeout(idleTimer);
    worker ??= startWorker();
    let timer;
    try {
      const instance = await worker;
      const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(failure(504, "Reading the page took too long.")), timeoutMs); });
      const { data } = await Promise.race([instance.recognize(picture), limit]);
      return { text: data.text, confidence: Math.round(data.confidence) };
    } catch (error) {
      await stopWorker();
      throw error;
    } finally {
      clearTimeout(timer);
      idleTimer = setTimeout(stopWorker, IDLE_MS);
      idleTimer.unref?.();
    }
  };
  const result = queue.then(run, run);
  queue = result.catch(() => {});
  return result;
};

const canvasFor = (width, height) => require("@napi-rs/canvas").createCanvas(Math.max(1, Math.ceil(width)), Math.max(1, Math.ceil(height)));

const openPdf = (bytes) => {
  const root = path.dirname(require.resolve("pdfjs-dist/package.json"));
  return getDocument({
    data: new Uint8Array(bytes), isEvalSupported: false, useSystemFonts: true, verbosity: 0,
    wasmUrl: `${root}/wasm/`, standardFontDataUrl: `${root}/standard_fonts/`,
  });
};

const textLayerOf = async (page) => {
  const content = await page.getTextContent();
  return content.items.map((item) => `${item.str || ""}${item.hasEOL ? "\n" : ""}`).join("");
};

// A page that takes too long is reported as such instead of losing the whole document: the caller asks for
// it again, and the other pages are still read.
const ocr = async (picture, number, timeoutMs) => {
  try {
    const read = await recognise(picture, timeoutMs);
    return { page: number, source: "ocr", confidence: read.confidence, text: read.text.slice(0, MAX_TEXT) };
  } catch (error) {
    if (error.statusCode !== 504) throw error;
    return { page: number, source: "ocr", confidence: 0, text: "", timedOut: true };
  }
};

const pdfPage = async (document, number, timeoutMs) => {
  const page = await document.getPage(number);
  const text = await textLayerOf(page);
  if (text.replace(/\s+/g, "").length >= MIN_TEXT_PER_PAGE) return { page: number, source: "text", confidence: 100, text: text.slice(0, MAX_TEXT) };
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: OCR_PIXELS / Math.max(base.width, base.height) });
  const canvas = canvasFor(viewport.width, viewport.height);
  await page.render({ canvas, viewport }).promise;
  return ocr(canvas.toBuffer("image/png"), number, timeoutMs);
};

const picture = async (bytes) => {
  const { loadImage } = require("@napi-rs/canvas");
  const image = await loadImage(bytes);
  const scale = Math.min(1, OCR_PIXELS / Math.max(image.width, image.height));
  const canvas = canvasFor(image.width * scale, image.height * scale);
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toBuffer("image/png");
};

/**
 * Pages of the document from `from`, stopping after `budgetMs` (at least one page is always read):
 * { pageCount, pages: [{ page, source: "text" | "ocr", confidence, text }], nextPage: number | null, truncated }
 */
export const readDocumentPages = async (bytes, extension, { from = 1, budgetMs = 20_000, clock = Date.now, timeoutMs } = {}) => {
  if (!READABLE_EXTENSIONS.includes(extension)) throw failure(422, "This file type cannot be read. Upload a PDF, Word (.docx), image or text file, or type the details.");
  if (!contentMatches(bytes, extension)) throw failure(422, "The stored file is not a valid file of its type, so it was not read.");
  const one = (page) => ({ pageCount: 1, pages: [page], nextPage: null, truncated: false });
  if (extension === ".txt") return one({ page: 1, source: "text", confidence: 100, text: bytes.toString("utf8").slice(0, MAX_TEXT) });
  if (extension === ".docx") return one({ page: 1, source: "text", confidence: 100, text: (await mammoth.extractRawText({ buffer: bytes })).value.replace(/\n\n/g, "\n").slice(0, MAX_TEXT) });
  if (extension !== ".pdf") {
    return one(await ocr(await picture(bytes), 1, timeoutMs));
  }
  const task = openPdf(bytes);
  try {
    let document;
    try {
      document = await task.promise;
    } catch (error) {
      throw failure(422, error?.name === "PasswordException" ? "This PDF is password protected, so it cannot be read." : "This PDF could not be opened.");
    }
    const last = Math.min(document.numPages, MAX_PAGES);
    if (!Number.isInteger(from) || from < 1 || from > last) throw failure(400, "That page does not exist in the document.");
    const pages = [];
    const started = clock();
    let number = from;
    do {
      pages.push(await pdfPage(document, number, timeoutMs));
      number += 1;
    } while (number <= last && !pages.at(-1).timedOut && clock() - started < budgetMs);
    return { pageCount: document.numPages, pages, nextPage: number <= last ? number : null, truncated: document.numPages > MAX_PAGES };
  } finally {
    await task.destroy().catch(() => {});
  }
};

export const closeDocumentReader = () => { clearTimeout(idleTimer); return stopWorker(); };
