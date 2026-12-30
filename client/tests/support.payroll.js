// The password step of payroll editing, against a fake check: the accepted password is "test-password".
export const fakePasswordCheck = (page) => page.route("**/src/utils/reauth.js*", (route) => route.fulfill({
  contentType: "application/javascript",
  body: `export const confirmPassword = async (password) => { if (password !== "test-password") throw new Error("Incorrect password. Please try again."); };
export const isReauthRequired = (error) => error.response?.data?.code === "REAUTH_REQUIRED";`,
}));

export const confirmWithPassword = async (page, password = "test-password") => {
  const dialog = page.getByRole("dialog", { name: /Confirm your password/ });
  await dialog.getByLabel("Your password").fill(password);
  await dialog.getByRole("button", { name: "Confirm" }).click();
};

// HR's attendance check in the payroll editor: classify every short day, then confirm.
export const verifyAttendance = async (scope, kind = "short_day") => {
  for (const select of await scope.getByLabel(/^Classification for /).all()) await select.selectOption(kind);
  await scope.getByLabel("I have checked the attendance and these figures").check();
};
