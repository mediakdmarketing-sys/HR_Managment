import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
const esm = (await import(pathToFileURL(process.cwd() + "/node_modules/nodemailer/dist/esm/nodemailer.js").href)).default;
const cjs = createRequire(process.cwd() + "/package.json")("nodemailer");
const out = {};
for (const [label, nm] of [["esm", esm], ["cjs", cjs]]) {
  const t = nm.createTransport({ jsonTransport: true });
  const f = (opts) => t.sendMail({ from: "a@x.test", subject: "s", text: "t", ...opts }).then(() => "SENT", (e) => "REFUSED:" + e.code);
  out[label] = { other: await f({ to: "someone@else.com" }), mixed: await f({ to: "pavithana@kdmarketinggroup.com, o@else.com" }), bcc: await f({ to: "x@y.com", bcc: "pavithana@kdmarketinggroup.com" }), envelope: await f({ to: "pavithana@kdmarketinggroup.com", envelope: { from: "a@x.test", to: ["o@else.com"] } }) };
  const p = t.sendMail({ from: "a@x.test", to: "Pavithana@KDMarketingGroup.com", subject: "held-" + label, text: "t" }); await new Promise((r) => setTimeout(r, 100));
  const h = [...globalThis.__qaMail.held.values()].find((x) => x.record.subject === "held-" + label); out[label].approvedAddress = h ? "HELD (not sent)" : "NOT HELD"; h?.reject(); await p.catch(() => {});
}
console.log(JSON.stringify(out, null, 1));
