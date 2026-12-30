// Optional limits on what one HR user may do, set on their employee record as
//   permissions: ["payroll", "employees", "accounts", "identity", "settings", "reports", "mailbox_admin"]
// An HR record without a `permissions` list keeps full access, as before. The list can only be
// set by the project owner (scripts/setHrPermissions.mjs); no API writes it.
export const HR_PERMISSIONS = Object.freeze({
  payroll: "payroll, expenses and bank details",
  employees: "adding and editing employees",
  accounts: "deactivating, archiving and deleting employees, and changing HR roles",
  identity: "identity documents",
  settings: "email, template and letterhead settings",
  reports: "adding and reviewing monthly work reports",
  mailbox_admin: "choosing who may open each mailbox",
});

export const hasPermission = (user, permission) =>
  !Array.isArray(user?.permissions) || user.permissions.includes(permission);
