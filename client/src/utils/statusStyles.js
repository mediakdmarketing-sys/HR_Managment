// One colour per status across Recruitment (applications, candidates, interviews).
// Colours are CSS classes defined in index.css (.chip-*) with light and dark values, so every
// status chip stays readable in both themes. Red is reserved for Rejected / failures.
export const STATUS_CHIP = {
  Pending: "chip-slate",
  "No application": "chip-slate",
  New: "chip-blue",
  "To Be Reviewed": "chip-blue",
  Screening: "chip-violet",
  Shortlisted: "chip-teal",
  Interview: "chip-cyan",
  Scheduled: "chip-cyan",
  Rescheduled: "chip-cyan",
  Completed: "chip-green",
  Hired: "chip-green",
  Rejected: "chip-rose",
  Cancelled: "chip-slate",
  "No-show": "chip-amber",
};

export const statusChip = (status) => STATUS_CHIP[status] || "chip-slate";

// Solid colours for small charts (the pipeline bar); readable on light and dark backgrounds.
const SOLID = { "chip-slate": "#94a3b8", "chip-blue": "#60a5fa", "chip-violet": "#a78bfa", "chip-teal": "#2dd4bf", "chip-cyan": "#22d3ee", "chip-green": "#4ade80", "chip-rose": "#fb7185", "chip-amber": "#fbbf24" };
export const statusSolid = (status) => SOLID[statusChip(status)];
