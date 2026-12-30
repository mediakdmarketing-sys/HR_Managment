const headerValue = (parsed, name) => {
  const value = parsed?.headers?.get?.(name);
  if (Array.isArray(value)) return value.map((item) => String(item || "")).join(" ");
  return String(value || "");
};

const domainOf = (address) => String(address || "").trim().toLowerCase().split("@")[1] || "";
const domainMatches = (domain, host) => domain === host || domain.endsWith(`.${host}`);

export const classifyEmailSource = (parsed, senderEmail = "") => {
  const allHeaders = [
    headerValue(parsed, "x-source"),
    headerValue(parsed, "x-email-source"),
    headerValue(parsed, "x-indeed"),
    headerValue(parsed, "x-linkedin"),
    headerValue(parsed, "x-website"),
    headerValue(parsed, "x-form"),
  ].join(" ").toLowerCase();
  const senderDomain = domainOf(senderEmail);
  const sourceHeader = allHeaders.trim();
  // Job boards send from their own mail domains and often put the board in the display name, the
  // reply-to address or the subject (QA U-4). Only these exact signals count.
  const fromName = String(parsed?.from?.value?.[0]?.name || "");
  const replyDomain = domainOf(parsed?.replyTo?.value?.[0]?.address || "");
  const subject = String(parsed?.subject || "");
  const isIndeed = domainMatches(senderDomain, "indeed.com") || domainMatches(senderDomain, "indeedemail.com") || domainMatches(replyDomain, "indeedemail.com") ||
    /indeed/i.test(allHeaders) || /\bindeed\b/i.test(fromName) || /\b(via|on|from) indeed\b|indeed apply/i.test(subject);
  const isLinkedIn = domainMatches(senderDomain, "linkedin.com") || domainMatches(replyDomain, "linkedin.com") ||
    /linkedin/i.test(allHeaders) || /\blinkedin\b/i.test(fromName) || /\b(via|on|from) linkedin\b/i.test(subject);

  if (isIndeed) {
    return { source: "Indeed", reason: "Sender domain or source header identifies Indeed" };
  }
  if (isLinkedIn) {
    return { source: "LinkedIn", reason: "Sender domain or source header identifies LinkedIn" };
  }
  if (/^direct email$/i.test(sourceHeader) || /direct email/i.test(sourceHeader)) {
    return { source: "Direct Email", reason: "An explicit source header identifies direct email" };
  }
  if (/website|webform|form/i.test(allHeaders)) {
    return { source: "Website", reason: "Source or website-form header identifies a website" };
  }

  return { source: "Other/Unknown", reason: "No sufficient source evidence was present" };
};
