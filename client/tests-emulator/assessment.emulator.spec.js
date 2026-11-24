import { test, expect } from "@playwright/test";

// Candidate assessment end to end: HR writes and publishes a questionnaire, assigns it, a candidate
// (no account, a separate browser session) answers through the private link, and HR marks the
// written answer and records the decision. Real screens, routes and Firestore transactions on the
// local Firebase EMULATORS. Fictional people only; no email can leave this computer.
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

test("a candidate completes an assessment through a private link and HR reviews it", async ({ page, browser }) => {
  test.setTimeout(240000);
  await guard(page);
  expect((await fetch(`${API}/__test/reset`, { method: "POST" })).ok).toBe(true);
  await signIn(page);

  // HR writes the questionnaire.
  await page.goto("/recruitment/assessments?tab=questionnaires");
  await page.getByRole("button", { name: "New questionnaire" }).click();
  await page.getByLabel("Questionnaire name").fill("Developer screening");
  await page.getByLabel("Department", { exact: true }).fill("Web Development");
  await page.getByLabel(/^Job position/).fill("Software Developer");
  await page.getByLabel(/^Time limit/).fill("30");
  await page.getByLabel(/^Pass mark/).selectOption("percentage");
  await page.getByLabel("Value", { exact: true }).fill("50");
  await page.getByRole("button", { name: "Multiple choice (one answer)" }).click();
  await page.getByLabel("Question 1 text").fill("Which one is a fruit?");
  await page.getByLabel("Question 1 option 1", { exact: true }).fill("Apple");
  await page.getByLabel("Question 1 option 2", { exact: true }).fill("Brick");
  await page.getByLabel("Question 1 option 1 is correct").check();
  await page.getByLabel("Question 1 marks").fill("2");
  await page.getByRole("button", { name: "Multiple select (several answers)" }).click();
  await page.getByLabel("Question 2 text").fill("Which are numbers?");
  await page.getByLabel("Question 2 option 1", { exact: true }).fill("One");
  await page.getByLabel("Question 2 option 2", { exact: true }).fill("Blue");
  await page.getByRole("button", { name: "Add option" }).nth(1).click();
  await page.getByLabel("Question 2 option 3", { exact: true }).fill("Two");
  await page.getByLabel("Question 2 option 1 is correct").check();
  await page.getByLabel("Question 2 option 3 is correct").check();
  await page.getByLabel("Question 2 marks").fill("3");
  await page.getByRole("button", { name: "Written answer" }).click();
  await page.getByLabel("Question 3 text").fill("Describe a project you enjoyed.");
  await page.getByLabel("Question 3 marks").fill("5");
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByText("Published v1", { exact: true })).toBeVisible({ timeout: 30000 });
  await page.getByRole("button", { name: "Back to the list" }).click();
  await expect(page.getByTestId("questionnaire-row")).toContainText("Published v1");

  // Assign it to Ana (applied for Software Developer) and take her link.
  await page.getByRole("tab", { name: "Candidates" }).click();
  await page.getByRole("button", { name: /Open Ana Fictional/ }).click();
  await expect(page.getByTestId("stage")).toHaveText("To Be Reviewed");
  await page.getByRole("button", { name: "Assign questionnaire" }).click();
  await expect(page.getByText("Developer screening").first()).toBeVisible();
  await page.getByRole("button", { name: "Copy a link" }).click();
  const url = (await page.getByTestId("assessment-link").textContent()).trim();
  expect(url).toMatch(/\/assessment#t=app-cand-ana\.[\w-]{43}$/);
  const token = url.split("#t=")[1];
  await expect(page.getByTestId("stage")).toHaveText("Assessment Pending");

  // The candidate, in a separate session without any sign-in.
  const guest = await browser.newContext({ baseURL: "http://localhost:5199" });
  const candidate = await guest.newPage();
  await guard(candidate);
  await candidate.goto(`/assessment#t=${token}`);
  await expect(candidate.getByRole("heading", { name: "Candidate Assessment" })).toBeVisible();
  await expect(candidate.getByText("Software Developer")).toBeVisible();
  await expect(candidate.getByText(/Time allowed: 30 minutes/)).toBeVisible();
  await expect(candidate.getByText("Which one is a fruit?")).toHaveCount(0);
  await candidate.getByRole("button", { name: "Start assessment" }).click();
  await expect(candidate.getByRole("timer")).toContainText("left");
  await candidate.getByLabel("Apple").check();
  await expect(candidate.getByText("Saved", { exact: true })).toBeVisible({ timeout: 15000 });

  // A refresh keeps the answers and the running attempt.
  await candidate.reload();
  await expect(candidate.getByLabel("Apple")).toBeChecked();
  await expect(candidate.getByRole("timer")).toContainText("left");

  // Required questions are checked before submitting.
  await candidate.getByRole("button", { name: "Submit assessment" }).click();
  await candidate.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(candidate.getByText("Please answer the required questions: 2, 3")).toBeVisible();
  await expect(candidate.getByTestId("question-2")).toContainText("This question needs an answer.");
  await candidate.getByLabel("One").check();
  await candidate.getByLabel("Two").check();
  await candidate.getByLabel("Answer to question 3").fill("A small booking site for a local clinic.");
  await candidate.getByRole("button", { name: "Submit assessment" }).click();
  await candidate.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(candidate.getByTestId("assessment-submitted")).toBeVisible({ timeout: 30000 });
  await candidate.reload();
  await expect(candidate.getByTestId("assessment-submitted")).toBeVisible();
  await expect(candidate.getByRole("button", { name: /Start/ })).toHaveCount(0);

  // A wrong link says so and shows nothing about anyone.
  await candidate.goto(`/assessment#t=app-cand-ben.${"A".repeat(43)}`);
  await expect(candidate.getByRole("alert")).toContainText("not valid");
  await candidate.goto("/assessment");
  await expect(candidate.getByRole("alert")).toContainText("not valid");
  await guest.close();

  // HR sees the automatic score, marks the written answer and records the result.
  await page.reload();
  await expect(page.getByTestId("stage")).toHaveText("HR Review Pending");
  await expect(page.getByText("5 of 5", { exact: true })).toBeVisible();
  await expect(page.getByText("waiting for marks").first()).toBeVisible();
  await page.getByLabel("Marks for question 3").fill("4");
  await page.getByLabel("Comment on question 3").fill("Clear and specific");
  await page.getByLabel("HR comments").fill("Invite to interview");
  await page.getByLabel("Assessment result").selectOption("Passed");
  await page.getByRole("button", { name: "Save review" }).click();
  await expect(page.getByTestId("stage")).toHaveText("Assessment Reviewed", { timeout: 30000 });
  await expect(page.getByText("9 of 10", { exact: true })).toBeVisible();
  await expect(page.getByText("Meets the pass mark")).toBeVisible();

  // The result does not move the application; HR does that separately.
  await page.reload();
  await expect(page.getByLabel("Marks for question 3")).toHaveValue("4");
  await expect(page.getByLabel("Application decision")).toHaveValue("Pending");
  await page.getByLabel("Application decision").selectOption("Shortlisted");
  await page.getByRole("button", { name: "Save status" }).click();
  await expect(page.getByTestId("stage")).toHaveText("Shortlisted", { timeout: 30000 });
  await expect(page.getByTestId("stage-history")).toContainText("Assessment Submitted");
  await expect(page.getByTestId("stage-history")).toContainText("Assessment Reviewed");

  // The list shows it all in one line.
  await page.goto("/recruitment/assessments");
  const line = page.getByTestId("assessment-row").filter({ hasText: "Ana Fictional" });
  await expect(line).toContainText("Software Developer");
  await expect(line).toContainText("5 / 5");
  await expect(line).toContainText("Passed");
  await expect(line).toContainText("Shortlisted");
});
