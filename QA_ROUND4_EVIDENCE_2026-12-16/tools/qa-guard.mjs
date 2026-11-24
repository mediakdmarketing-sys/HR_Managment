// QA safety preload for the "real SMTP, approved recipient only" sandbox.
//  - does not load server/.env; points Firebase at the emulators only (never the live project)
//  - network: loopback allowed; the only outside connections allowed are to the SMTP host(s) in
//    QA_SMTP_HOSTS on ports 465/587. Everything else (Firebase live, SMS, WhatsApp, Gemini...) is blocked.
//  - mail: every sendMail() is checked. Any recipient other than QA_ALLOWED_RECIPIENT is refused.
//    Messages to the allowed recipient are HELD until approved through the control API.
import net from "node:net";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";

process.env.DOTENV_CONFIG_PATH = "test/support/no-env-file";
process.env.HRMS_ISOLATED_TEST = "true";
process.env.FIREBASE_CONFIG = JSON.stringify({ projectId: "demo-hrms-test", storageBucket: "demo-hrms-test.appspot.com" });
process.env.GCLOUD_PROJECT = "demo-hrms-test";
delete process.env.ENABLE_BACKGROUND_JOBS;

const ALLOWED = String(process.env.QA_ALLOWED_RECIPIENT || "").trim().toLowerCase();
const SMTP_HOSTS = String(process.env.QA_SMTP_HOSTS || "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
if (!ALLOWED) throw new Error("QA_ALLOWED_RECIPIENT is required");

const LOCAL = /^(localhost|127(\.\d{1,3}){3}|::1|0\.0\.0\.0|::|(.+\.)?(localhost|test|invalid|example))$/i;
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function qaConnect(...args) {
  const [first, second] = Array.isArray(args[0]) ? args[0] : args;
  const host = typeof first === "object" && first ? (first.path ? "localhost" : first.host || "localhost")
    : typeof first === "number" ? (typeof second === "string" ? second : "localhost") : "localhost";
  const port = typeof first === "object" && first ? Number(first.port) : typeof first === "number" ? first : 0;
  const clean = String(host).replace(/^\[|\]$/g, "").toLowerCase();
  if (LOCAL.test(clean)) return connect.apply(this, args);
  if (SMTP_HOSTS.includes(clean) && (port === 465 || port === 587)) return connect.apply(this, args);
  console.error(`[qa guard] blocked a connection to ${clean}:${port}`);
  process.nextTick(() => this.destroy(Object.assign(new Error(`QA sandbox may not connect to ${clean}:${port}`), { code: "ENOTFOUND" })));
  return this;
};

const state = { held: new Map(), log: [] };
globalThis.__qaMail = state;
const note = (entry) => { state.log.push({ at: new Date().toISOString(), ...entry }); };

const addresses = (...fields) => {
  const text = fields.filter(Boolean).map((f) => (typeof f === "string" ? f : JSON.stringify(f))).join(" ");
  return [...new Set((text.match(/[A-Z0-9._%+'-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || []).map((a) => a.toLowerCase()))];
};
const flat = (value) => (value == null ? "" : typeof value === "string" ? value : value.address ? `${value.name ? `${value.name} ` : ""}<${value.address}>` : Array.isArray(value) ? value.map(flat).join(", ") : JSON.stringify(value));
const strip = (html) => String(html || "").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<br\s*\/?>|<\/p>|<\/div>|<\/li>|<\/tr>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\n{3,}/g, "\n\n").trim();

const require = createRequire(`${process.env.QA_SERVER_DIR}/package.json`);
// nodemailer 10 ships two copies (CommonJS and ESM); the server imports the ESM one, so BOTH are patched
// at the Mailer.sendMail level, which every transport goes through.
const wrapMailer = (Mailer, label) => {
  if (!Mailer?.prototype?.sendMail) throw new Error("QA guard: cannot find Mailer.sendMail in " + label);
  const realSend = Mailer.prototype.sendMail;
  Mailer.prototype.sendMail = function qaSendMail(options, callback) {
    const transport = this;
    const run = () => {
      const recipients = addresses(options.to, options.cc, options.bcc, options.envelope?.to);
      const bad = recipients.filter((a) => a !== ALLOWED);
      if (!recipients.length || bad.length) {
        note({ event: "BLOCKED", reason: "recipient not permitted", subject: options.subject });
        return Promise.reject(Object.assign(new Error("QA guard: only the approved test address may receive email."), { code: "QA_RECIPIENT_BLOCKED" }));
      }
      const id = randomUUID().slice(0, 8);
      const record = {
        id, status: "held", from: flat(options.from), envelopeFrom: options.envelope?.from || null, to: flat(options.to),
        cc: flat(options.cc) || null, bcc: flat(options.bcc) || null, subject: options.subject || "",
        text: options.text || strip(options.html), attachments: (options.attachments || []).map((a) => a.filename || a.path || "attachment"),
        heldAt: new Date().toISOString(),
      };
      note({ event: "HELD", id, subject: record.subject });
      return new Promise((resolve, reject) => {
        state.held.set(id, {
          record,
          approve: () => { record.status = "sending"; realSend.call(transport, options).then((info) => { record.status = "sent"; record.accepted = (info.accepted || []).length; record.response = String(info.response || "").slice(0, 120); note({ event: "SENT", id }); resolve(info); },
            (error) => { record.status = "failed"; record.error = String(error.message || error).slice(0, 200); note({ event: "SEND_FAILED", id, error: record.error }); reject(error); }); },
          reject: () => { record.status = "rejected"; note({ event: "REJECTED", id }); reject(Object.assign(new Error("QA: not approved."), { code: "QA_NOT_APPROVED" })); },
        });
      });
    };
    const promise = run();
    if (typeof callback === "function") { promise.then((info) => callback(null, info), (error) => callback(error)); return undefined; }
    return promise;
  };
};
const root = process.env.QA_SERVER_DIR + "/node_modules/nodemailer";
wrapMailer(require("nodemailer/lib/mailer"), "cjs");
const esmMailer = await import(pathToFileURL(root + "/dist/esm/mailer/index.js").href);
wrapMailer(esmMailer.default, "esm");
console.log(`[qa guard] active: outside connections only to ${SMTP_HOSTS.join(", ") || "(none)"} on 465/587; email only to the approved address; sends are held until approved.`);
