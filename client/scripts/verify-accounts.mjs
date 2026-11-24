// Run while the accounts sandbox is up (or through run-accounts.mjs): signs each test account in on the
// sign-in screen and checks what it may open. No password is printed.
import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";

const app = "http://localhost:5199";
const up = () => fetch(app, { signal: AbortSignal.timeout(2000) }).then((reply) => reply.ok, () => false);
const own = (await up()) ? null : spawn(process.execPath, ["scripts/run-isolated.mjs"], { stdio: "ignore" });
for (let seconds = 0; !(await up()); seconds += 1) {
  if (seconds > 600) throw new Error("The sandbox did not start.");
  await new Promise((resolve) => setTimeout(resolve, 1000));
}

const { passwords } = JSON.parse(readFileSync(path.join(homedir(), "HRMS-local-emulator", "accounts.json"), "utf8"));
const browser = await chromium.launch();
let failures = 0;
const check = (ok, text) => { if (!ok) failures += 1; console.log(`${ok ? "PASS" : "FAIL"} ${text}`); };
const PAGES = [["/employees", "/api/users/all"], ["/attendance", "/api/attendance"], ["/leave", "/api/leaves"], ["/payslip", "/api/payroll"], ["/salary", "/api/salary"], ["/settings", null], ["/recruitment/overview", "/api/recruitment"]];
for (const [email, password] of Object.entries(passwords)) {
  const staff = !["pavithana@example.test", "vithurshanan@example.test"].includes(email);
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${app}/login`);
  await page.getByPlaceholder("Email Address").fill(email);
  await page.getByPlaceholder("Password").fill(password);
  const reply = page.waitForResponse((response) => response.url().endsWith("/api/auth/login"), { timeout: 60000 });
  await page.locator('button[type="submit"]').click();
  const login = await reply;
  if (!staff) {
    check(login.status() === 403, `${email}: password accepted, HR system refused (HTTP ${login.status()}) as designed for an employee`);
  } else {
    check(login.status() === 200, `${email}: signed in (HTTP ${login.status()})`);
    await page.waitForURL(/dashboard/, { timeout: 60000 });
    for (const [route, api] of PAGES) {
      const refused = [];
      const seen = (response) => { if (response.url().includes("/api/") && [401, 403].includes(response.status())) refused.push(`${response.status()} ${new URL(response.url()).pathname}`); };
      page.on("response", seen);
      await page.goto(`${app}${route}`);
      await page.getByTestId("app-content").waitFor({ timeout: 60000 });
      await page.waitForTimeout(2500);
      page.off("response", seen);
      check(new URL(page.url()).pathname === route && !refused.length, `${email}: ${route}${api ? "" : " (screen)"} ${refused.join(", ")}`);
    }
  }
  await page.context().close();
}
await browser.close();
if (own) {
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(own.pid), "/T", "/F"], { stdio: "ignore" });
  else own.kill();
}
console.log(failures ? `${failures} check(s) failed` : "All account checks passed");
process.exit(failures ? 1 : 0);
