// Says what the automatic email step actually did, from the results the server returned (QA U-12).
export const automationNote = (automation) => {
  if (!automation?.length) return "";
  const count = (...statuses) => automation.filter((item) => statuses.includes(item?.status)).length;
  const sent = count("Sent");
  const failed = count("Failed");
  const simulated = count("Simulated");
  const notSent = automation.length - sent - failed - simulated;
  const parts = [];
  if (sent) parts.push(sent === 1 ? "An email was sent to the candidate." : `${sent} emails were sent.`);
  if (simulated) parts.push("An email was prepared but not delivered (sending is switched off here).");
  if (failed) parts.push("An automatic email failed; see Email Templates for the reason.");
  if (notSent) parts.push("No email was sent; see Email Templates for why.");
  return ` ${parts.join(" ")}`;
};
