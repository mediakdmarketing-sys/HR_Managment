import { test, expect } from "@playwright/test";

// Logos, signatures, saved templates and issued letters in the letter editor. The API is a fake; no data is real.
const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const asset = (id, kind, name, isDefault = false) => ({ id, kind, name, owner: kind === "signature" ? "HR Department" : "", fileName: `${id}.png`, mime: "image/png", data: PIXEL, createdAt: "2026-12-01T00:00:00Z", isDefault });
const ASSETS = [asset("l1", "logo", "Main logo", true), asset("l2", "logo", "Second logo"), asset("l3", "logo", "Third logo"), asset("s1", "signature", "Signature A", true)];

const open = async (page) => {
  const sent = [];
  await page.addInitScript(() => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["xhr", "fetch"].includes(request.resourceType())) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const json = (data) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data }) });
    if (request.method() !== "GET") sent.push({ path: url.pathname, body: request.postDataJSON() });
    if (url.pathname === "/api/templates/settings") return json({ logo: ASSETS[0], signature: ASSETS[3], stamp: null, company: { name: "Fictional Ltd" }, appearance: { themeColor: "#3b7a2f", preset: "classic", headerStyle: "rule", footerStyle: "rule" } });
    if (url.pathname.startsWith("/api/templates/assets")) return json(ASSETS);
    if (url.pathname === "/api/users/all") return json({ users: [{ id: "EX-1", name: "Nila Fictional", email: "nila@example.test", role: "Employee", department: "Design", status: "Active", joiningDate: "2026-11-05" }], total: 1 });
    if (url.pathname === "/api/templates/letter-templates") return json(request.method() === "GET" ? [] : [{ id: "offer-dev", type: "offer", name: "Developer", version: 1, fields: {} }]);
    if (url.pathname.includes("options")) return json({ departments: [], roles: [] });
    return json([]);
  });
  await page.goto("/templates");
  return sent;
};

test("the image library lists every image with one default and keeps the others", async ({ page }) => {
  const sent = await open(page);
  const library = page.getByTestId("image-library");
  await expect(library.getByTestId("library-image")).toHaveCount(4, { timeout: 25000 });
  await library.getByTestId("library-image").filter({ hasText: "Second logo" }).getByRole("button", { name: "Make default" }).click();
  await expect.poll(() => sent.at(-1)?.path).toBe("/api/templates/assets/l2/default");
  await expect(library.getByTestId("library-image").filter({ hasText: "Main logo" }).getByRole("button")).toHaveCount(0);
});

test("the editor offers every image, saves the wording as a template and leaves the person's details out", async ({ page }) => {
  const sent = await open(page);
  await page.getByRole("button", { name: "Offer letter" }).first().click({ timeout: 25000 });
  const panel = page.getByTestId("letter-library");
  await panel.locator("summary").click();
  await expect(panel.getByLabel("Logo").locator("option")).toHaveCount(5);
  await panel.getByLabel("Logo").selectOption("l3");
  await panel.getByLabel("Save this wording as a template").fill("Developer");
  await panel.getByRole("button", { name: "Save template" }).click();
  await expect.poll(() => sent.find((item) => item.path === "/api/templates/letter-templates")?.body.name).toBe("Developer");
  const { body } = sent.find((item) => item.path === "/api/templates/letter-templates");
  expect(body.assets.logoId).toBe("l3");
  expect(Object.keys(body.fields)).toContain("leavePolicy");
  for (const personal of ["fullName", "address", "nationalId", "salaryAmount", "startDate"]) expect(Object.keys(body.fields)).not.toContain(personal);
  await expect(panel.getByLabel("Use a saved template")).toContainText("Developer (version 1)");
});

test("a new contract prints the full agreement and leaves unconfirmed clauses out until chosen", async ({ page }, testInfo) => {
  test.setTimeout(120000);
  const sent = await open(page);
  await page.getByRole("button", { name: "Contract", exact: true }).first().click({ timeout: 25000 });
  const editor = page.getByRole("dialog", { name: "Contract form" });
  const clauses = editor.getByTestId("contract-clauses");
  await expect(clauses.getByRole("checkbox")).toHaveCount(4);
  for (const box of await clauses.getByRole("checkbox").all()) await expect(box).not.toBeChecked();
  await editor.getByLabel("Monthly salary").fill("50000");
  await editor.getByLabel("Duties of the role").fill("Maintain the fictional website.\nReport progress weekly.");
  await editor.getByLabel("Referee 1 name").fill("Fictional Referee");
  await expect(editor.getByText("Updating preview…")).toHaveCount(0, { timeout: 60000 });
  const download = page.waitForEvent("download");
  await editor.getByRole("button", { name: "Download PDF" }).click();
  await (await download).saveAs(testInfo.outputPath("contract.pdf"));
  await editor.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => sent.find((item) => item.path === "/api/templates/contracts")?.body.contract.format).toBe("standard");
  expect(sent.find((item) => item.path === "/api/templates/contracts").body.contract.referee1Name).toBe("Fictional Referee");
});
