import { test, expect } from "@playwright/test";
import { createOfferLetterService } from "../../server/services/offerLetterService.js";
import { createPayRateService } from "../../server/services/payRateService.js";
import { createFakeFirestore } from "../../server/test/support/fakeFirestore.js";

// The Full Day Rate form and the review of what an Offer Letter says. A fake API stands in for the server, but
// the reading and the rate rules are the server's own services on an in-memory database. Everything is
// invented; nothing leaves this computer.

const HR = { id: "HR1", name: "Test HR" };
const COMPLETE = `Date: November 05, 2026
Dear Ms. Quin Clean,
Position: Junior Test Developer
Department: Design
Start Date: November 05, 2026
The full day rate is LKR 1,600 with effect from December 2026.
This includes an increment of LKR 10,000 from December 2026.
Working Hours: 8:00 AM to 6:00 PM
Breaks: 1 hour in total`;
const INCOMPLETE = "Dear Ms. Quin Clean,\nWe are pleased to offer you a place with us. Details will follow.";

const fresh = (text) => {
  const person = { id: "EX-1", name: "Quin Clean", email: "quin@example.test", department: "SEO", designation: "Intern", joiningDate: "" };
  const database = createFakeFirestore({
    employees: { "EX-1": person },
    personnelDocuments: { d1: { employeeId: "EX-1", category: "Offer Letter", title: "Fictional letter", fileName: "letter.txt", version: 1, uploadedAt: "2026-11-05T00:00:00.000Z", fileData: `data:text/plain;base64,${Buffer.from(text).toString("base64")}` } },
  });
  return { person, letters: createOfferLetterService({ database }), rates: createPayRateService({ database }), reauth: false, patches: [], errors: [] };
};

const open = async (page, state) => {
  page.on("pageerror", (error) => state.errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.addInitScript(() => {
    localStorage.setItem("token", "playwright-fake-token");
    localStorage.setItem("user", JSON.stringify({ id: "pw-hr", name: "Test HR", role: "HR" }));
    localStorage.setItem("sessionStartedAt", String(Date.now()));
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["xhr", "fetch"].includes(request.resourceType()) || /^\/(src|node_modules|@)/.test(url.pathname)) return route.continue();
    if (url.host !== "localhost:5000") return route.abort();
    const path = url.pathname.replace(/^\/api/, "");
    const reply = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    const ok = (data) => reply(200, { success: true, data });
    try {
      let match;
      if (path === "/salary/employees/EX-1/pay-rates") {
        if (request.method() === "GET") return ok(await state.rates.list("EX-1"));
        if (state.reauth) return reply(403, { success: false, code: "REAUTH_REQUIRED", message: "Please confirm your password to continue." });
        return ok(await state.rates.save("EX-1", request.postDataJSON(), HR));
      }
      if (path === "/salary/employees/EX-1/offer-letters") return ok(await state.letters.list("EX-1"));
      if ((match = /^\/salary\/employees\/EX-1\/offer-letters\/([^/]+)\/pages$/.exec(path))) return ok(await state.letters.readPages("EX-1", match[1], url.searchParams.get("from"), HR));
      if (path === "/salary/employees/EX-1/offer-letters/parse") return ok(await state.letters.parse("EX-1", request.postDataJSON()));
      if (path === "/users/EX-1" && request.method() === "PATCH") { state.patches.push(request.postDataJSON()); return ok({}); }
      if (path === "/users/all") return ok({ users: [state.person], total: 1 });
      if (path === "/users/photos") return ok({});
      if (path === "/salary/employees/EX-1") return ok({ terms: [] });
      return ok([]);
    } catch (error) {
      return reply(error.statusCode || 500, { success: false, message: error.message });
    }
  });
  await page.goto("/salary");
  await expect(page.getByTestId("salary-employee")).toBeVisible({ timeout: 20000 });
  await page.getByTestId("salary-employee").selectOption("EX-1");
  await expect(page.getByTestId("offer-letter")).toBeVisible({ timeout: 20000 });
};

test("a complete letter fills the rate form and offers the employee details; nothing is saved by reading", async ({ page }) => {
  const state = fresh(COMPLETE);
  await open(page, state);
  await expect(page.getByTestId("current-rate")).toHaveText("Rate not set");
  await expect(page.getByTestId("read-job")).toContainText("Junior Test Developer");
  await expect(page.getByTestId("read-job")).toContainText("1 hour in total");
  await page.getByRole("button", { name: "Fill Full Day Rate form" }).click();
  const rates = page.getByTestId("pay-rates");
  await expect(rates.getByLabel("Rate starts in month")).toHaveValue("2026-12");
  await expect(rates.getByLabel("Full Day Rate (LKR, 9 hours)")).toHaveValue("1600");
  await expect(rates.getByLabel("Increment included (LKR, optional)")).toHaveValue("10000");

  // The server wants the password again: HR is asked, and cancelling saves nothing.
  state.reauth = true;
  await rates.getByRole("button", { name: "Save rate" }).click();
  await expect(page.getByRole("dialog")).toContainText("Confirm your password to save");
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).last().click();
  await expect(rates.getByRole("alert")).toContainText("confirm your password");
  expect((await state.rates.list("EX-1")).rates).toEqual([]);
  state.reauth = false;
  await rates.getByRole("button", { name: "Save rate" }).click();
  await expect(rates.getByTestId("rate-history")).toContainText("1,600.00");

  // Empty record fields are ticked; values that would replace existing ones are not.
  const review = page.getByTestId("letter-employee");
  await expect(review.getByLabel(/Joining date/)).toBeChecked();
  await expect(review.getByLabel(/Job title/)).not.toBeChecked();
  await expect(review.getByLabel(/Department/)).not.toBeChecked();
  expect(state.patches).toEqual([]);
  await review.getByLabel(/Job title/).check();
  const save = review.getByRole("button", { name: "Save ticked details to the employee" });
  await expect(save).toBeDisabled();
  await review.getByLabel(/Reason for setting the joining date/).fill("Taken from the signed offer letter");
  await save.click();
  await expect(page.getByRole("alertdialog")).toContainText('Job title: "Intern" becomes "Junior Test Developer"');
  expect(state.patches).toEqual([]);
  await page.getByRole("alertdialog").getByRole("button", { name: "Replace" }).click();
  await expect(review.getByRole("status")).toContainText("Saved");
  expect(state.patches).toHaveLength(1);
  expect(Object.keys(state.patches[0]).sort()).toEqual(["designation", "joiningDate", "joiningDateSource"]);
  expect(state.patches[0].joiningDate).toBe("2026-11-05");
  expect(state.errors).toEqual([]);
});

test("an incomplete letter states nothing and invents nothing", async ({ page }) => {
  const state = fresh(INCOMPLETE);
  await open(page, state);
  const job = page.getByTestId("read-job");
  await expect(job).toContainText("Job title: not stated");
  await expect(job).toContainText("Full Day Rate: not stated");
  await expect(page.getByRole("button", { name: "Fill Full Day Rate form" })).toHaveCount(0);
  await expect(page.getByTestId("offer-letter")).toContainText("No monthly salary was found.");
  // Only the name was read, and it already matches.
  await expect(page.getByTestId("letter-employee").getByRole("checkbox")).toHaveCount(1);
  await expect(page.getByTestId("letter-employee").getByRole("button")).toBeDisabled();
  expect(state.patches).toEqual([]);
  expect(state.errors).toEqual([]);
});
