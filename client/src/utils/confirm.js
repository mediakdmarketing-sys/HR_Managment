// Asking HR to confirm an action, in the app instead of the browser's own dialog. ConfirmHost
// (mounted once, in App) shows the question; the call resolves true or false.
let host = null;

export const registerConfirmHost = (ask) => {
  host = ask;
  return () => { if (host === ask) host = null; };
};

/**
 * `message` says what will happen. Options: title, confirmLabel, cancelLabel and
 * tone ("danger" for something that removes or discards). With nowhere to ask, the answer is no.
 */
export const confirmAction = (message, options = {}) => (host
  ? host({ title: "Please confirm", confirmLabel: "Confirm", cancelLabel: "Cancel", tone: "primary", ...options, message })
  : Promise.resolve(false));
