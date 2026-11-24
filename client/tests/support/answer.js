import { expect } from "@playwright/test";

// The app asks its questions in its own dialog, not the browser's. Call this after the action that
// asks; it answers and returns everything the question said.
export const answer = async (page, choice) => {
  const question = page.getByRole("alertdialog");
  const text = await question.innerText();
  await question.getByTestId(choice === "accept" ? "confirm-accept" : "confirm-cancel").click();
  await expect(question).toHaveCount(0);
  return text;
};
