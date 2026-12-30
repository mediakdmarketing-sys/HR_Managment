// What a person is told when something happens. Technical text (stack traces, database codes,
// keys, "Request failed with status code 500") is replaced by plain guidance; the detail stays in
// the server logs. Pure and unit-tested.
export const GENERIC_ERROR = "Something went wrong. Please try again. If it keeps happening, tell your system administrator.";

const TECHNICAL = [
  /\n\s+at\s|\bat \S+ \([^)]*:\d+:\d+\)/,
  /\b(TypeError|ReferenceError|SyntaxError|RangeError|FirebaseError|FirestoreError)\b/,
  /\bE(CONNREFUSED|CONNRESET|NOTFOUND|TIMEDOUT|AI_AGAIN|PIPE|ACCES|HOSTUNREACH)\b/,
  /\b(FAILED_PRECONDITION|PERMISSION_DENIED|DEADLINE_EXCEEDED|RESOURCE_EXHAUSTED|UNAUTHENTICATED|INVALID_ARGUMENT)\b|permission-denied/,
  /\((auth|storage|firestore)\/[a-z-]+\)/,
  /AIza[0-9A-Za-z_-]{10,}|\b(sk|gsk)[-_][A-Za-z0-9_-]{10,}|Bearer [A-Za-z0-9._-]{12,}|-----BEGIN [A-Z ]*KEY/,
  /\[object Object\]|Cannot read propert|is not a function|Unexpected token|^(undefined|null)$/,
];

export const isTechnical = (text) => TECHNICAL.some((pattern) => pattern.test(String(text || "")));

const BY_STATUS = {
  401: "Your session has ended. Please sign in again.",
  403: "You don't have permission to do that.",
  404: "That record could not be found. Refresh the page and try again.",
  413: "That file is too large.",
  429: "Too many attempts. Please wait a moment and try again.",
};

export const friendlyMessage = (text, fallback = GENERIC_ERROR) => {
  const value = String(text ?? "").trim();
  if (!value) return fallback;
  if (/^network error$/i.test(value) || /failed to fetch/i.test(value)) return "We couldn't reach the server. Check your connection and try again.";
  if (/^timeout of \d+ms exceeded$/i.test(value)) return "The server took too long to answer. Please try again.";
  const status = value.match(/^Request failed with status code (\d{3})$/i);
  if (status) return BY_STATUS[status[1]] || fallback;
  if (isTechnical(value)) return fallback;
  return value.length > 400 ? `${value.slice(0, 397)}…` : value;
};

/** The server's explanation of a failed request when it is fit to show, otherwise `fallback`. */
export const errorMessage = (error, fallback = GENERIC_ERROR) =>
  friendlyMessage(error?.response?.data?.message || (error?.response ? "" : error?.message), fallback);
