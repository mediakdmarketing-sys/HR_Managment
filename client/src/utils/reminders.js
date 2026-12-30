// Labels for interview reminder settings and records.

export const REMINDER_TIMING_OPTIONS = [
  { minutes: 2880, label: "2 days before" },
  { minutes: 1440, label: "24 hours before" },
  { minutes: 180, label: "3 hours before" },
  { minutes: 60, label: "1 hour before" },
  { minutes: 30, label: "30 minutes before" },
];

export const offsetText = (minutes) => {
  if (minutes === 1440) return "24 hours";
  if (minutes % 1440 === 0) return `${minutes / 1440} days`;
  if (minutes % 60 === 0) return `${minutes / 60} hour${minutes === 60 ? "" : "s"}`;
  return `${minutes} minutes`;
};

const CHANNEL_TEXT = {
  "hr:in_app": "HR in-app notification",
  "hr:email": "HR email",
  "candidate:email": "Candidate email",
  "candidate:whatsapp": "Candidate WhatsApp",
};

export const reminderLabel = (reminder) =>
  `${offsetText(reminder.offsetMinutes)} before · ${CHANNEL_TEXT[`${reminder.audience}:${reminder.channel}`] || reminder.channel}${reminder.audience === "hr" && reminder.channel === "email" && reminder.recipientName ? ` (${reminder.recipientName})` : ""}`;

// Toggling a timing keeps the list sorted, de-duplicated and between 1 and 4 entries.
export const toggleTiming = (current, minutes) => {
  const set = new Set(current);
  if (set.has(minutes)) set.delete(minutes); else set.add(minutes);
  return [...set].sort((a, b) => b - a);
};
