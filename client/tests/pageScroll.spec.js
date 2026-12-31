import { test, expect } from "@playwright/test";

// Only the page area scrolls. Screen-reader labels and icons far down it must not make the whole
// window scroll too, which showed an empty strip under the app.
test("content far down the page does not make the window scroll", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  });
  await page.route("**/*", (route) => {
    const request = route.request();
    if (!["xhr", "fetch"].includes(request.resourceType())) return route.continue();
    if (new URL(request.url()).host !== "localhost:5000") return route.abort();
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, data: [] }) });
  });
  await page.goto("/help");
  await expect(page.getByRole("heading", { name: "Help", level: 1 })).toBeVisible({ timeout: 25000 });
  const extra = await page.evaluate(() => {
    const area = document.querySelector("div.overflow-y-auto.h-screen");
    const spacer = document.createElement("div");
    spacer.style.height = "3000px";
    const label = document.createElement("span");
    label.className = "sr-only";
    label.textContent = "far label";
    area.append(spacer, label);
    return document.documentElement.scrollHeight - window.innerHeight;
  });
  expect(extra).toBeLessThanOrEqual(0);
});
