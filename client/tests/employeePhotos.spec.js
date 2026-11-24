import { test, expect } from "@playwright/test";

// Employee profile photos against a stateful fake API: adding, previewing, replacing, removing
// and the fallback avatar. The "photos" are plain coloured squares drawn in the test browser; no
// picture of a person and no real record is used. Server checks are in
// server/test/profilePhoto.test.js.

const person = (id, name, extra = {}) => ({ id, name, email: `${id.toLowerCase()}@example.test`, role: "Employee", department: "Software", status: "Active", countryCode: "LK", ...extra });

const fresh = () => ({
  calls: [], errors: [], photos: {}, failUploads: 0, created: 0,
  employees: [person("pw-hr", "Test HR", { role: "HR", department: "HR" }), person("CLN1", "Cleo Clean"), person("CLN2", "Dana Clean")],
});

const install = async (page, state) => {
  page.on("console", (message) => { if (message.type() === "error" && !/Failed to load resource|ERR_FAILED/.test(message.text())) state.errors.push(message.text()); });
  page.on("pageerror", (error) => state.errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["xhr", "fetch"].includes(request.resourceType()) || url.pathname.startsWith("/src/") || url.pathname.startsWith("/node_modules/") || url.pathname.startsWith("/@")) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const method = request.method();
    const path = url.pathname;
    const body = request.postDataJSON?.() ?? null;
    state.calls.push({ method, path, body });
    const json = (data, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(status < 400 ? { success: true, data } : { success: false, message: data }) });

    if (path === "/api/users/all") return json({ users: state.employees, total: state.employees.length });
    if (path === "/api/users/options") return json({ roles: ["Employee", "HR"], departments: ["Software", "HR"], statuses: ["Active", "Not Active"], countries: [{ code: "LK", name: "Sri Lanka" }], banksByCountry: {}, assignedTeamLeads: [] });
    if (path === "/api/users/photos") {
      const ids = url.searchParams.get("ids").split(",");
      return json(Object.fromEntries(ids.filter((id) => state.photos[id]).map((id) => [id, state.photos[id]])));
    }
    if (path === "/api/users" && method === "POST") {
      state.created += 1;
      const employee = person(`NEW${state.created}`, body.name, { email: body.email, department: body.department });
      state.employees = [employee, ...state.employees];
      return json(employee, 201);
    }
    const photo = path.match(/^\/api\/users\/([\w-]+)\/photo$/);
    if (photo) {
      const id = photo[1] === "me" ? "pw-hr" : photo[1];
      if (method === "GET") return json(state.photos[id] || null);
      if (state.failUploads > 0) {
        state.failUploads -= 1;
        return json("Could not save the profile photo.", 500);
      }
      if (method === "PUT") state.photos[id] = body;
      if (method === "DELETE") delete state.photos[id];
      return json(state.photos[id] || null);
    }
    const one = path.match(/^\/api\/users\/([\w-]+)$/);
    if (one && method === "GET") return json(state.employees.find((item) => item.id === one[1]));
    return json([]);
  });
};

// A coloured square in the requested format, drawn by the browser.
const picture = async (page, type, color = "#0f766e", size = 40) => {
  const data = await page.evaluate(([mime, fill, side]) => {
    const canvas = document.createElement("canvas");
    canvas.width = side;
    canvas.height = side;
    const context = canvas.getContext("2d");
    context.fillStyle = fill;
    context.fillRect(0, 0, side, side);
    return canvas.toDataURL(mime).split(",")[1];
  }, [type, color, size]);
  return { name: `square.${type.split("/")[1]}`, mimeType: type, buffer: Buffer.from(data, "base64") };
};

const open = async (page, state, path = "/employees") => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await install(page, state);
  await page.goto(path);
};
const row = (page, name) => page.getByRole("row").filter({ hasText: name });
const uploads = (state) => state.calls.filter((call) => call.method === "PUT" && call.path.endsWith("/photo"));

const fillNewEmployee = async (page, name) => {
  await page.getByRole("button", { name: /Add employee/i }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.locator('input[name="name"]').fill(name);
  await dialog.locator('input[name="email"]').fill(`${name.toLowerCase().replace(/\s+/g, ".")}@example.test`);
  await dialog.locator('select[name="role"]').selectOption("Employee");
  await dialog.locator('select[name="department"]').selectOption("Software");
  return dialog;
};
const submit = (dialog) => dialog.getByRole("button", { name: "Add employee", exact: true }).click();

test("an employee can be added without a photo, and the list shows initials", async ({ page }) => {
  const state = fresh();
  await open(page, state);
  await expect(row(page, "Cleo Clean").getByTestId("avatar-fallback")).toHaveText("C", { timeout: 20000 });
  const dialog = await fillNewEmployee(page, "Nina Nophoto");
  await submit(dialog);
  await expect(row(page, "Nina Nophoto").getByTestId("avatar-fallback")).toHaveText("N");
  expect(state.created).toBe(1);
  expect(uploads(state)).toEqual([]);
  expect(state.errors).toEqual([]);
});

test("JPG, PNG and WebP photos are previewed, can be dropped before saving, and are saved with the new employee", async ({ page }) => {
  const state = fresh();
  await open(page, state);
  await expect(row(page, "Cleo Clean")).toBeVisible({ timeout: 20000 });

  let number = 0;
  for (const type of ["image/jpeg", "image/png", "image/webp"]) {
    number += 1;
    const name = `Photo Person${number}`;
    const dialog = await fillNewEmployee(page, name);
    const input = dialog.locator('input[type="file"]');
    await input.setInputFiles(await picture(page, type));
    const field = dialog.getByTestId("photo-field");
    await expect(field.getByTestId("avatar-photo")).toBeVisible();
    await field.getByRole("button", { name: "Remove photo" }).click();
    await expect(field.getByTestId("avatar-photo")).toHaveCount(0);
    await input.setInputFiles(await picture(page, type, "#7c3aed"));
    await expect(field.getByTestId("avatar-photo")).toBeVisible();
    expect(uploads(state)).toHaveLength(number - 1); // nothing is sent before saving
    await submit(dialog);
    await expect(row(page, name).getByTestId("avatar-photo")).toBeVisible();
    expect(uploads(state)).toHaveLength(number);
    expect(uploads(state).at(-1).body.mime).toBe("image/jpeg"); // resized before upload
  }
  expect(state.created).toBe(3);
  expect(state.errors).toEqual([]);
});

test("when the photo upload fails the employee is kept and only the photo is retried", async ({ page }) => {
  const state = fresh();
  state.failUploads = 1;
  await open(page, state);
  await expect(row(page, "Cleo Clean")).toBeVisible({ timeout: 20000 });
  const dialog = await fillNewEmployee(page, "Rita Retry");
  await dialog.locator('input[type="file"]').setInputFiles(await picture(page, "image/png"));
  await expect(dialog.getByTestId("avatar-photo")).toBeVisible();
  await submit(dialog);
  const banner = page.getByTestId("photo-retry");
  await expect(banner).toContainText("Rita Retry was added, but the profile photo was not saved. Could not save the profile photo.");
  await expect(row(page, "Rita Retry").getByTestId("avatar-fallback")).toBeVisible();
  await banner.getByRole("button", { name: "Retry photo upload" }).click();
  await expect(banner).toHaveCount(0);
  await expect(row(page, "Rita Retry").getByTestId("avatar-photo")).toBeVisible();
  expect(state.created, "retrying never creates a second employee").toBe(1);
});

test("unsupported, corrupted, empty and oversized files are refused before any upload", async ({ page }) => {
  const state = fresh();
  await open(page, state, "/employees/CLN1");
  const editor = page.getByTestId("photo-editor");
  await expect(editor).toBeVisible({ timeout: 20000 });
  const input = editor.locator('input[type="file"]');
  for (const [file, message] of [
    [{ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") }, /Unsupported format/],
    [{ name: "tool.exe", mimeType: "application/x-msdownload", buffer: Buffer.from("MZ") }, /Unsupported format/],
    [{ name: "broken.png", mimeType: "image/png", buffer: Buffer.from("this is not a png") }, /not an image we can read/],
    [{ name: "empty.jpg", mimeType: "image/jpeg", buffer: Buffer.alloc(0) }, /empty/],
    [{ name: "huge.jpg", mimeType: "image/jpeg", buffer: Buffer.alloc(5 * 1024 * 1024 + 1) }, /too large/],
  ]) {
    await input.setInputFiles(file);
    await expect(editor.getByRole("alert")).toContainText(message);
    await expect(editor.getByRole("button", { name: "Save photo" })).toHaveCount(0);
  }
  expect(uploads(state)).toEqual([]);
});

test("replacing, a failed replacement, persistence, removal and the fallback on a broken image", async ({ page }) => {
  const state = fresh();
  await open(page, state, "/employees/CLN1");
  const editor = page.getByTestId("photo-editor");
  await expect(editor.getByTestId("avatar-fallback")).toHaveText("C", { timeout: 20000 });
  const input = editor.locator('input[type="file"]');

  // Preview, then cancel: nothing is sent.
  await input.setInputFiles(await picture(page, "image/png", "#b91c1c"));
  await expect(editor.getByText("Preview: not saved yet.")).toBeVisible();
  await editor.getByRole("button", { name: "Cancel" }).click();
  await expect(editor.getByTestId("avatar-fallback")).toBeVisible();
  expect(uploads(state)).toEqual([]);

  await input.setInputFiles(await picture(page, "image/png", "#1d4ed8"));
  await editor.getByRole("button", { name: "Save photo" }).click();
  await expect(editor.getByRole("button", { name: "Remove photo" })).toBeVisible();
  const first = state.photos.CLN1.data;
  const shown = await editor.getByTestId("avatar-photo").getAttribute("src");

  // A failed replacement keeps the old photo.
  state.failUploads = 1;
  await input.setInputFiles(await picture(page, "image/png", "#15803d"));
  await editor.getByRole("button", { name: "Save photo" }).click();
  await expect(editor.getByRole("alert")).toContainText("Could not save the profile photo.");
  expect(state.photos.CLN1.data).toBe(first);
  await editor.getByRole("button", { name: "Cancel" }).click();
  await expect(editor.getByTestId("avatar-photo")).toHaveAttribute("src", shown);

  await input.setInputFiles(await picture(page, "image/png", "#15803d"));
  await editor.getByRole("button", { name: "Save photo" }).click();
  await expect(editor.getByTestId("avatar-photo")).not.toHaveAttribute("src", shown);
  expect(state.photos.CLN1.data).not.toBe(first);

  // Still there after a refresh, and in the list.
  await page.reload();
  await expect(page.getByTestId("photo-editor").getByTestId("avatar-photo")).toBeVisible({ timeout: 20000 });
  await page.goto("/employees");
  await expect(row(page, "Cleo Clean").getByTestId("avatar-photo")).toBeVisible();
  await expect(row(page, "Dana Clean").getByTestId("avatar-fallback")).toBeVisible();

  // The edit popup can remove it, and closing the popup afterwards asks nothing.
  await page.getByRole("button", { name: "Edit Cleo Clean" }).click();
  const dialog = page.getByRole("dialog").filter({ hasText: "Edit Cleo Clean" });
  await dialog.getByRole("button", { name: "Remove photo" }).click();
  await page.getByRole("button", { name: "Remove photo", exact: true }).last().click();
  await expect(dialog.getByTestId("photo-editor").getByTestId("avatar-fallback")).toBeVisible();
  expect(state.photos.CLN1).toBeUndefined();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(row(page, "Cleo Clean").getByTestId("avatar-fallback")).toBeVisible();

  // A stored photo that cannot be displayed falls back to the initial, never a broken image.
  state.photos.CLN2 = { mime: "image/jpeg", data: "AAAA" };
  await page.reload();
  await expect(row(page, "Dana Clean").getByTestId("avatar-fallback")).toHaveText("D", { timeout: 20000 });
  await expect(row(page, "Dana Clean").getByTestId("avatar-photo")).toHaveCount(0);
  expect(state.errors).toEqual([]);
});

test("the photo controls fit a phone screen in dark mode", async ({ page }) => {
  const state = fresh();
  await open(page, state, "/employees/CLN1");
  await expect(page.getByTestId("photo-editor")).toBeVisible({ timeout: 20000 });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  const box = await page.getByTestId("photo-editor").boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(391);
});
