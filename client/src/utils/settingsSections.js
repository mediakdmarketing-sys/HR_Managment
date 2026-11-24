// The categories of Main Settings. `roles` says who may see each one; the pages themselves are
// also protected by their routes and the server.
export const SETTINGS_GROUPS = [
  {
    title: "Company",
    sections: [
      { id: "general", title: "General", description: "Appearance, notification sound, company details and your profile.", roles: ["HR"] },
      { id: "security", title: "Security & Permissions", description: "Change your password and see who can sign in.", roles: ["HR"] },
    ],
  },
  {
    title: "People",
    sections: [
      { id: "employees", title: "Employees", description: "Directory, importing staff and the lists used on employee forms.", roles: ["HR"] },
      { id: "departments", title: "Departments", description: "Add, rename and review departments, and choose the department of each job.", roles: ["HR"] },
      { id: "leave", title: "Leave", description: "Leave types and policies.", roles: ["HR"] },
    ],
  },
  {
    title: "Recruitment and email",
    sections: [
      { id: "email", title: "Email Settings", description: "The company email address used to receive applications and write to candidates.", roles: ["HR"] },
      { id: "automation", title: "Email Automation & Templates", description: "Which emails go to candidates automatically, their wording, and what has been sent.", roles: ["HR"] },
      { id: "interview-scheduling", title: "Interview Scheduling", description: "How interviews are booked: days, times, meeting links and holidays.", roles: ["HR"] },
      { id: "reminders", title: "Interview Reminders", description: "When HR and candidates are reminded about interviews.", roles: ["HR"] },
    ],
  },
  {
    title: "Connections",
    sections: [
      { id: "ai", title: "AI CV Review", description: "Whether CVs can be reviewed and summarised.", roles: ["HR"] },
      // Technical connection status: left out of the list HR sees, still reachable at
      // /settings/integrations for whoever maintains the system.
      { id: "integrations", title: "API & Integrations", description: "Technical connection status, for the system administrator.", roles: ["HR"], hidden: true },
    ],
  },
];

export const settingsGroupsFor = (role) => SETTINGS_GROUPS
  .map((group) => ({ ...group, sections: group.sections.filter((section) => section.roles.includes(role) && !section.hidden) }))
  .filter((group) => group.sections.length);

// Addresses used before the categories were reorganised. Attendance and payroll had no settings
// of their own, so they lead to the list.
export const OLD_SETTINGS_IDS = { recruitment: "email", notifications: "email", attendance: "", payroll: "" };

export const findSettingsSection = (id, role) => SETTINGS_GROUPS.flatMap((group) => group.sections).find((section) => section.id === id && section.roles.includes(role)) || null;
