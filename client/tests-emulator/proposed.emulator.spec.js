import { test, expect } from "@playwright/test";

// The proposed questionnaires for the other job positions, in the real HR screens on the local
// Firebase EMULATORS: HR adds them as drafts (nothing is published), then edits one completely,
// publishes it, moves it to another department, unpublishes it and switches it back on.
// Fictional people only; no email can leave this computer.
//
// Run with: npm run test:e2e:emulator
const API = "http://localhost:5055";
const PASSWORD = "Test-pass-12345";

const guard = async (page) => {
  await page.route("**/*", (route) => (["localhost", "127.0.0.1"].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort()));
};
const signIn = async (page) => {
  await page.goto("/login");
  await page.getByPlaceholder("Email Address").fill("hana@example.test");
  await page.getByPlaceholder("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Login", exact: true }).click();
  await expect(page).toHaveURL(/dashboard/, { timeout: 30000 });
};

test("HR adds the proposals as drafts, edits one fully, publishes, moves, unpublishes and switches it on", async ({ page }) => {
  test.setTimeout(240000);
  await guard(page);
  expect((await fetch(`${API}/__test/reset`, { method: "POST" })).ok).toBe(true);
  await signIn(page);
  await page.goto("/recruitment/assessments?tab=questionnaires");

  const panel = page.getByTestId("proposed-questionnaires");
  await expect(panel).toBeVisible({ timeout: 30000 });
  await expect(panel.getByRole("checkbox")).toHaveCount(15);
  // The job whose posting says nothing is flagged, with the assumption written out.
  await expect(panel.getByTestId("proposed-notes-junior-software-developer")).toContainText("Assumption");
  await expect(panel.getByText("Needs HR input")).toBeVisible();

  await panel.getByRole("button", { name: "Add 15 as drafts" }).click();
  await page.getByRole("button", { name: "Add as drafts" }).click();
  const rows = page.getByTestId("questionnaire-row");
  await expect(rows).toHaveCount(15, { timeout: 30000 });
  await expect(rows.filter({ hasText: "Draft" })).toHaveCount(15);
  await expect(rows.filter({ hasText: "Published" })).toHaveCount(0);

  // HR edits one questionnaire completely.
  const row = rows.filter({ hasText: "Frontend Web Developer screening questionnaire" });
  await row.getByRole("button", { name: /^Edit/ }).click();
  const editor = page.getByTestId("questionnaire-editor");
  await expect(editor).toBeVisible();
  const before = await editor.getByTestId("editor-question").count();
  expect(before).toBe(11);
  await editor.getByLabel("Question 1 text").fill("How many years of frontend experience do you have? (reworded)");
  await editor.getByLabel("Question 1 answer type").selectOption("long");
  await editor.getByTestId("editor-question").nth(0).getByLabel("Required").uncheck();
  await editor.getByRole("button", { name: "Move question 1 down" }).click();
  await expect(editor.getByLabel("Question 2 text")).toHaveValue("How many years of frontend experience do you have? (reworded)");
  await editor.getByRole("button", { name: "Remove question 3" }).click();
  await editor.getByRole("button", { name: "Yes / No" }).click();
  await editor.getByLabel(`Question ${before} text`).fill("A question HR added");
  const saveDraft = editor.getByRole("button", { name: "Save draft" });
  await expect(saveDraft).toBeEnabled();
  await saveDraft.click();
  // Saved: the button switches itself off until the next change (a toast can come and go too quickly to rely on).
  await expect(saveDraft).toBeDisabled({ timeout: 30000 });

  // Publishing makes version 1; changing the department and position is allowed afterwards.
  await editor.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(editor.getByText("Published v1", { exact: true })).toBeVisible({ timeout: 15000 });
  await editor.getByLabel("Department", { exact: true }).fill("SEO");
  await editor.getByLabel(/Job position/).fill("Frontend Web Developer");
  await editor.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(editor.getByText("Published v2", { exact: true })).toBeVisible({ timeout: 15000 });
  await editor.getByRole("button", { name: "Back to the list" }).click();

  const moved = page.getByTestId("questionnaire-row").filter({ hasText: "Frontend Web Developer screening questionnaire" });
  await expect(moved).toContainText("SEO");
  await expect(moved).toContainText("Published v2");

  // Unpublish keeps it (and every answer given to it), and it can be switched back on.
  await moved.getByRole("button", { name: /^Unpublish/ }).click();
  await page.getByRole("button", { name: "Unpublish", exact: true }).click();
  await expect(moved).toContainText("Archived", { timeout: 15000 });
  await moved.getByRole("button", { name: /^Switch on/ }).click();
  await expect(moved).toContainText("Published v2", { timeout: 15000 });

  // Never-published drafts can still be deleted.
  const draft = page.getByTestId("questionnaire-row").filter({ hasText: "HR Executive screening questionnaire" });
  await draft.getByRole("button", { name: /^Delete/ }).click();
  await page.getByRole("button", { name: "Delete draft" }).click();
  await expect(page.getByTestId("questionnaire-row")).toHaveCount(14, { timeout: 15000 });
});
