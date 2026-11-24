// Dumps NON-SECRET evidence from the sandbox emulator + control API into a folder. Never reads the settings collections.
import fs from "node:fs";
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true });
const base = "http://127.0.0.1:8085/v1/projects/demo-hrms-test/databases/(default)/documents"; const H = { Authorization: "Bearer owner" };
const plain = (v) => { if (!v) return null; if ("stringValue" in v) return v.stringValue; if ("integerValue" in v) return Number(v.integerValue); if ("booleanValue" in v) return v.booleanValue; if ("timestampValue" in v) return v.timestampValue; if ("nullValue" in v) return null;
  if ("mapValue" in v) return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k, x]) => [k, plain(x)])); if ("arrayValue" in v) return (v.arrayValue.values || []).map(plain); return null; };
const SECRET = /pass|secret|token|key/i;
const scrub = (o) => (o && typeof o === "object") ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, SECRET.test(k) ? "[removed]" : scrub(v)])) : o;
const list = async (c) => { const o = await fetch(`${base}/${c}?pageSize=300`, { headers: H }).then((r) => r.json()); return (o.documents || []).map((d) => ({ id: d.name.split("/").pop(), ...scrub(plain({ mapValue: { fields: d.fields || {} } })) })); };
for (const c of ["recruitmentSentEmails", "emailOutbox", "recruitmentApplications", "recruitmentEmailReplies"]) {
  let rows = await list(c);
  if (c === "recruitmentApplications") rows = rows.map((r) => ({ id: r.id, jobId: r.jobId, status: r.status, acknowledgement: r.acknowledgement }));
  if (c === "recruitmentEmailReplies") rows = rows.map((r) => ({ id: r.id, mailboxId: r.mailboxId, subject: r.subject, receivedAt: r.receivedAt, applicationId: r.applicationId }));
  fs.writeFileSync(`${out}/${c}.json`, JSON.stringify(rows, null, 2)); console.log(c, rows.length);
}
const st = await fetch("http://127.0.0.1:5066/state").then((r) => r.json());
fs.writeFileSync(`${out}/guard-held-and-sent-messages.json`, JSON.stringify(st.held, null, 2));
fs.writeFileSync(`${out}/guard-event-log.json`, JSON.stringify(st.log, null, 2)); console.log("guard events", st.log.length, "messages", st.held.length);
