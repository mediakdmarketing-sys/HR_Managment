// Editing helpers for the acknowledgement question lists (the server validates on save).
export const QUESTION_KIND_LABELS = {
  text: "Written answer",
  voice: "Voice recording",
  url: "Web address (GitHub / portfolio)",
};

export const newQuestion = (common = false) => ({
  id: `q_${Math.random().toString(36).slice(2, 10)}`,
  label: "",
  text: "",
  kind: "text",
  required: true,
  enabled: true,
  ...(common ? { placement: "start" } : {}),
});

/** The list with the item at `index` moved one step; unchanged when it cannot move. */
export const moveQuestion = (questions, index, step) => {
  const target = index + step;
  if (index < 0 || index >= questions.length || target < 0 || target >= questions.length) return questions;
  const next = [...questions];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
};

/** A message naming the first question that cannot be saved, or "". */
export const questionProblem = (questions) => {
  const index = questions.findIndex((question) => !question.text.trim());
  return index < 0 ? "" : `Question ${index + 1} has no text.`;
};

const sameKey = (value) => String(value || "").trim().replace(/\s+/g, " ").toLowerCase();

export const findSet = (sets, department, position = "") =>
  sets.find((set) => sameKey(set.department) === sameKey(department) && sameKey(set.position) === sameKey(position)) || null;

/** The status shown for a department in the settings list. */
export const departmentState = (row) => {
  if (!row.configured) return { label: "Not configured", tone: "slate" };
  if (!row.ready) return { label: "Draft (not used yet)", tone: "amber" };
  return { label: "Ready", tone: "green" };
};
