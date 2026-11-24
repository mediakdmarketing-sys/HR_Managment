// OFFLINE proof, loopback only, fake credentials, no real mail: which password does a held message use?
import net from "node:net";
import { pathToFileURL } from "node:url";
const nm = (await import(pathToFileURL(process.env.QA_SERVER_DIR + "/node_modules/nodemailer/dist/esm/nodemailer.js").href)).default;
const seen = [];
const server = net.createServer((c) => {
  let mode = null, user = null, data = false, buf = "";
  const w = (s) => c.write(s + "\r\n"); w("220 fake ESMTP");
  c.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\r\n")) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 2);
    if (data) { if (line === ".") { data = false; w("250 queued"); } continue; }
    if (mode === "user") { user = Buffer.from(line, "base64").toString(); mode = "pass"; w("334 UGFzc3dvcmQ6"); continue; }
    if (mode === "pass") { seen.push(user + " / " + Buffer.from(line, "base64").toString()); mode = null; w("235 ok"); continue; }
    const u = line.toUpperCase();
    if (u.startsWith("EHLO")) w("250-fake\r\n250 AUTH PLAIN LOGIN");
    else if (u.startsWith("AUTH PLAIN")) { const p = Buffer.from(line.split(" ")[2] || "", "base64").toString().split("\0"); seen.push(p[1] + " / " + p[2]); w("235 ok"); }
    else if (u === "AUTH LOGIN") { mode = "user"; w("334 VXNlcm5hbWU6"); }
    else if (u === "DATA") { data = true; w("354 go"); }
    else if (u === "QUIT") { w("221 bye"); c.end(); }
    else w("250 ok"); } });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r)); const port = server.address().port;
const mk = (pass) => nm.createTransport({ host: "127.0.0.1", port, secure: false, ignoreTLS: true, auth: { user: "mailbox@example.test", pass } });
const mail = (s) => ({ from: "x@example.test", to: "pavithanasabarethinam@gmail.com", subject: s, text: "t" });
const tOld = mk("OLD-PLACEHOLDER");              // built when the acknowledgement was created
const heldOld = tOld.sendMail(mail("created-before-password-saved")).catch(() => {});
const tNew = mk("NEW-SAVED-PASSWORD");           // built after the user saved the real password
const heldNew = tNew.sendMail(mail("created-after-password-saved")).catch(() => {});
await new Promise((r) => setTimeout(r, 200));
const held = [...globalThis.__qaMail.held.values()];
console.log("held:", held.map((h) => h.record.subject).join(", "));
held.forEach((h) => h.approve());               // approve both, same as the harness does
await Promise.all([heldOld, heldNew]); await new Promise((r) => setTimeout(r, 300));
console.log("credentials the server actually received (in order):"); seen.forEach((s) => console.log("  ", s));
server.close(); process.exit(0);
