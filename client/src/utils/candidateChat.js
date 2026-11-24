// Candidate notes: internal HR notes (never sent). Messages stored before SMS was removed
// (type "sms") are kept and shown as read-only history. Pure helpers, unit-tested.

export const chatTime = (message) => message?.sentAt || message?.receivedAt || message?.createdAt || null;

// Oldest first; each message once.
export const orderChat = (messages) => {
  const seen = new Set();
  return (Array.isArray(messages) ? messages : [])
    .filter((message) => message?.id && !seen.has(message.id) && seen.add(message.id))
    .sort((a, b) => String(chatTime(a) || "").localeCompare(String(chatTime(b) || "")));
};

export const isSms = (message) => message?.type === "sms";

/** How one entry is presented: kind ("note" | "history"), label, status. */
export const describeChatEntry = (message) => {
  if (!isSms(message)) return { kind: "note", label: "Internal note · not sent to the candidate", status: null, error: null };
  return {
    kind: "history",
    label: message.direction === "inbound" ? "Earlier text message from the candidate (SMS is no longer used)" : "Earlier text message to the candidate (SMS is no longer used)",
    status: message.direction === "inbound" ? "Received" : message.status || "Sent",
    error: null,
  };
};
