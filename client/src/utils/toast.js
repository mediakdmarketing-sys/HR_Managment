// The one way the app shows a notification: the same look, position and timing everywhere. Errors
// stay until closed, the same message is never stacked twice, and technical text is not shown.
import { toast as show } from "react-toastify";
import { friendlyMessage } from "./friendlyMessage.js";

export const DURATIONS = { success: 4000, info: 5000, warn: 8000, error: false };
const FALLBACK = { error: "Something went wrong. Please try again.", warn: "Please check this and try again.", success: "Done.", info: "Something changed." };

const notify = (kind) => (content, options = {}) => {
  // Older calls ask for their own theme; every notification now looks the same.
  const rest = { ...options };
  delete rest.theme;
  const message = typeof content === "string" ? friendlyMessage(content, FALLBACK[kind]) : content;
  const toastId = rest.toastId ?? (typeof message === "string" ? `${kind}:${message}` : undefined);
  return show[kind](message, { autoClose: DURATIONS[kind], ...rest, ...(toastId === undefined ? {} : { toastId }) });
};

export const toast = {
  success: notify("success"),
  error: notify("error"),
  info: notify("info"),
  warn: notify("warn"),
  warning: notify("warn"),
  dismiss: (id) => show.dismiss(id),
};
