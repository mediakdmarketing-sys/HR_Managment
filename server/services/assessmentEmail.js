// The assessment link inside an outgoing email.
import { appLinkBase } from "../config/origins.js";
import { createLinkSecret } from "./assessmentService.js";
import { recruitmentTimezone, renderEmail } from "./recruitmentTemplates.js";

const expiryText = (value) => new Intl.DateTimeFormat("en-GB", {
  timeZone: recruitmentTimezone(), day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true, timeZoneName: "short",
}).format(new Date(value));

// The token follows "#t=", a part of the address that browsers never send to a server.
export const assessmentUrl = (base, applicationId, secret) => `${base}/assessment#t=${applicationId}.${secret}`;

export const assessmentLinkValues = ({ url, expiresAt, timeLimitMinutes }) => ({
  assessment_link: url,
  assessment_expiry: expiryText(expiresAt),
  assessment_duration: timeLimitMinutes ? `${timeLimitMinutes} minutes` : "",
});

/**
 * A new link for this application, with the values an email needs. `hash` is stored by the caller
 * once the email is certain to be sent. Returns null when the app's web address is not configured.
 */
export const assessmentEmail = ({ applicationId, plan, requestOrigin = null }) => {
  const base = appLinkBase(requestOrigin);
  if (!base) return null;
  const { secret, hash } = createLinkSecret();
  // The same expiry the assessment will have once the link is added (see addLink).
  const renewed = new Date(Date.now() + plan.settings.linkValidDays * 86_400_000).toISOString();
  const current = plan.existing?.expiresAt;
  const expiresAt = plan.existing?.attempts?.length || (current && current > renewed) ? current : renewed;
  const url = assessmentUrl(base, applicationId, secret);
  return { hash, url, values: assessmentLinkValues({ url, expiresAt, timeLimitMinutes: plan.timeLimitMinutes }) };
};

/** A template that does not place {{assessment_link}} itself gets HR's assessment wording appended. */
export const withAssessmentSection = (rendered, section, values) => (rendered.body.includes(values.assessment_link)
  ? rendered
  : { ...rendered, body: `${rendered.body}\n\n${renderEmail({ subject: "", body: section }, values).body}` });
