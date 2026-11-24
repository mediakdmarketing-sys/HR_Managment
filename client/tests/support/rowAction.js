// A payroll row shows one main button; the rest are under "More". Returns the named button, opening
// the menu first when it is in there.
export const rowAction = async (page, name, scope = page) => {
  const more = scope.getByRole("button", { name: /^More actions for/ }).first();
  await more.waitFor({ timeout: 25000 });
  const button = scope.getByRole("button", { name, exact: true });
  if (!(await button.count())) await more.click();
  return button.first();
};
