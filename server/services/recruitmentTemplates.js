// Recruitment email templates and automation switches, placeholder rendering, and the
// "send at most once" claim used for automated emails.
//
// Templates are plain text with {{placeholder}} fields. Only placeholders listed for a
// template are accepted, and rendering is strict: a placeholder without a real value stops
// the email (renderEmailStrict throws MISSING_VALUES) instead of sending a gap or a guess.
// The only exceptions are OPTIONAL placeholders; a line whose optional value is empty is
// dropped entirely. Earlier camelCase names ({{candidateName}}) are still accepted.
import { defaultCompany } from "../utils/companyDefaults.js";
import { PLATFORM_LINK_LABELS, platformOf } from "../utils/interviewPlatform.js";

export const PLACEHOLDERS = {
  candidate_name: "Candidate's name",
  job_title: "Job title",
  company_name: "Company name (Letter Templates settings)",
  application_date: "Date the application was received",
  interview_date: "Interview date",
  interview_time: "Interview time",
  timezone: "Time zone of the interview time",
  duration: "Interview duration",
  interview_mode: "Online, In person or Phone",
  interview_platform: "Zoom, WhatsApp Call or Custom Call Link (online interviews; optional)",
  location_label: "\"Zoom meeting link\", \"WhatsApp call link\", \"Call link\", \"Meeting link\", \"Address\" or \"Phone number\"",
  meeting_link: "Meeting link, address or phone number",
  instructions: "Interview instructions (optional)",
  hr_contact: "HR contact details (optional, from Automation settings)",
  reminder_time: "How long before the interview, e.g. \"24 hours\" (reminders only)",
  // Version 1 bulk interview email (PDF §9) names.
  first_name: "Candidate's first name",
  last_name: "Candidate's last name",
  recruiter_name: "Recruiter's name (the HR user sending)",
  recruiter_phone: "Recruiter's phone (Automation settings)",
  assessment_link: "The candidate's personal assessment link",
  assessment_expiry: "Date and time the assessment link stops working",
  assessment_duration: "Time allowed for the assessment (empty when there is no limit)",
};
// A line with an empty one of these is left out. The assessment ones are empty for an application
// without an assessment (and a duration is empty when there is no time limit).
export const OPTIONAL_PLACEHOLDERS = new Set(["instructions", "hr_contact", "recruiter_phone", "interview_platform", "assessment_link", "assessment_expiry", "assessment_duration"]);
const ALIASES = {
  candidateName: "candidate_name", jobTitle: "job_title", companyName: "company_name",
  date: "interview_date", time: "interview_time", mode: "interview_mode", location: "meeting_link",
  locationLabel: "location_label", applicationDate: "application_date", hrContact: "hr_contact",
  // PDF §9 variable names.
  FirstName: "first_name", LastName: "last_name", FullName: "candidate_name", Position: "job_title",
  CompanyName: "company_name", InterviewDate: "interview_date", InterviewTime: "interview_time",
  RecruiterName: "recruiter_name", RecruiterPhone: "recruiter_phone",
};
// PDF / camelCase names for each canonical placeholder, for clients that validate locally.
export const PLACEHOLDER_ALIASES = ALIASES;
// Names are matched without regard to case ({{firstname}}, {{FIRSTNAME}} and {{FirstName}}
// are the same placeholder), so a capitalisation slip is never sent literally.
const LOWER_NAMES = new Map([
  ...Object.keys(PLACEHOLDERS).map((name) => [name.toLowerCase(), name]),
  ...Object.entries(ALIASES).map(([alias, name]) => [alias.toLowerCase(), name]),
]);
const canonical = (name) => ALIASES[name] || (PLACEHOLDERS[name] ? name : LOWER_NAMES.get(String(name).toLowerCase()) || name);
const PLACEHOLDER_PATTERN = /\{\{\s*([a-zA-Z_]+)\s*\}\}/g;
// Anything written in double braces, valid or not (e.g. {{First Name}} or {{first-name}}).
const ANY_BRACES = /\{\{([^{}]*)\}\}/g;
// The PDF's suggested wording uses bracket tokens; pasted unchanged they would be sent as-is.
const BRACKET_TOKENS = {
  "[DATE/TIME]": "{{InterviewDate}} at {{InterviewTime}}",
  "[Company Name]": "{{CompanyName}}",
  "[Recruiter Name]": "{{RecruiterName}}",
  "[Phone Number]": "{{RecruiterPhone}}",
};

/**
 * Problems that would leave placeholder text in a sent email: names that are not placeholders
 * (as written by HR), malformed double-brace fields, and the PDF's bracket tokens. `allowed`
 * limits the accepted canonical names (a template's own list); omitted = every placeholder.
 */
export const placeholderProblems = (text, allowed = Object.keys(PLACEHOLDERS)) => {
  const value = String(text || "");
  const problems = [];
  for (const match of value.matchAll(ANY_BRACES)) {
    const written = match[1].trim();
    if (!/^[a-zA-Z_]+$/.test(written)) problems.push(`Unknown placeholder: {{${written}}}. Placeholder names contain letters and underscores only, e.g. {{FirstName}}`);
    else if (!allowed.includes(canonical(written))) problems.push(`Unknown placeholder: {{${written}}}`);
  }
  for (const [token, replacement] of Object.entries(BRACKET_TOKENS)) {
    if (value.toLowerCase().includes(token.toLowerCase())) problems.push(`Replace ${token} with ${replacement}`);
  }
  return [...new Set(problems)];
};

// True when rendered text still contains a placeholder (a final check before sending).
export const hasUnreplacedPlaceholder = (text) => /\{\{[^{}]*\}\}/.test(String(text || ""));

// Canonical name -> the name as HR wrote it (first occurrence), for messages.
export const writtenNames = (texts) => {
  const names = new Map();
  for (const text of texts) {
    for (const match of String(text || "").matchAll(PLACEHOLDER_PATTERN)) {
      const name = canonical(match[1]);
      if (!names.has(name)) names.set(name, match[1]);
    }
  }
  return names;
};

const signOff = ["", "Kind regards,", "{{company_name}} Recruitment Team", "{{hr_contact}}"];

export const TEMPLATE_KINDS = {
  application_acknowledgement: {
    label: "Application received",
    trigger: "A new application is received by email (or an email is linked to a job by HR).",
    placeholders: ["candidate_name", "job_title", "company_name", "application_date", "hr_contact", "assessment_link", "assessment_expiry", "assessment_duration"],
    defaults: {
      name: "Application acknowledgement",
      enabled: false,
      subject: "We received your application for {{job_title}}",
      body: [
        "Dear {{candidate_name}},",
        "",
        "Thank you for applying for the {{job_title}} position at {{company_name}}.",
        "",
        "We have successfully received your application. Our recruitment team will review your application and contact you if your profile matches our requirements.",
        "",
        "Thank you for your interest.",
        ...signOff,
      ].join("\n"),
    },
  },
  interview_invitation: {
    label: "Interview scheduled",
    trigger: "HR schedules an interview with “Email an invitation” ticked (ticked by default when this automation is on).",
    placeholders: ["candidate_name", "job_title", "company_name", "interview_date", "interview_time", "timezone", "duration", "interview_mode", "interview_platform", "location_label", "meeting_link", "instructions", "hr_contact"],
    defaults: {
      name: "Interview invitation",
      enabled: false,
      subject: "Interview invitation: {{job_title}} at {{company_name}}",
      body: [
        "Dear {{candidate_name}},",
        "",
        "We are pleased to invite you to an interview for the {{job_title}} position.",
        "",
        "Date: {{interview_date}}",
        "Time: {{interview_time}} ({{timezone}})",
        "Duration: {{duration}}",
        "Interview mode: {{interview_mode}}",
        "{{location_label}}: {{meeting_link}}",
        "Instructions: {{instructions}}",
        "",
        "Please reply to this email to confirm your attendance, or contact us if you have any questions.",
        ...signOff,
      ].join("\n"),
    },
  },
  candidate_shortlisted: {
    label: "Candidate shortlisted",
    trigger: "An application's status changes to Shortlisted from another status.",
    placeholders: ["candidate_name", "job_title", "company_name", "application_date", "hr_contact"],
    defaults: {
      name: "Shortlisted notification",
      enabled: false,
      subject: "Your application for {{job_title}} has been shortlisted",
      body: [
        "Dear {{candidate_name}},",
        "",
        "We are pleased to inform you that your application for the {{job_title}} position has been shortlisted.",
        "",
        "Our recruitment team will contact you regarding the next stage of the selection process.",
        "",
        "Thank you for your interest.",
        ...signOff,
      ].join("\n"),
    },
  },
  candidate_rejected: {
    label: "Candidate rejected",
    trigger: "An application's status changes to Rejected from another status.",
    placeholders: ["candidate_name", "job_title", "company_name", "application_date", "hr_contact"],
    defaults: {
      name: "Rejection notification",
      enabled: false,
      subject: "Your application for {{job_title}} at {{company_name}}",
      body: [
        "Dear {{candidate_name}},",
        "",
        "Thank you for your interest in the {{job_title}} position at {{company_name}}.",
        "",
        "After reviewing your application, we regret to inform you that we will not be progressing with your application at this time.",
        "",
        "We appreciate the time you invested and wish you success in your future career. You are welcome to apply for future opportunities with us.",
        ...signOff,
      ].join("\n"),
    },
  },
};

// The assessment link sent on its own (or sent again). HR sends it from the Assessments page.
TEMPLATE_KINDS.assessment_invitation = {
  label: "Assessment invitation",
  managedBy: "assessments",
  trigger: "HR emails a candidate's assessment link from the Assessments page.",
  placeholders: ["candidate_name", "job_title", "company_name", "assessment_link", "assessment_expiry", "assessment_duration", "hr_contact"],
  mustContain: "assessment_link",
  defaults: {
    name: "Assessment invitation",
    enabled: false,
    subject: "Your assessment for {{job_title}} at {{company_name}}",
    body: [
      "Dear {{candidate_name}},",
      "",
      "Please complete the assessment for the {{job_title}} position using your personal link:",
      "{{assessment_link}}",
      "",
      "The link is valid until {{assessment_expiry}}.",
      "Time allowed once you start: {{assessment_duration}}",
      "Please do not share this link with anyone.",
      ...signOff,
    ].join("\n"),
  },
};

// Candidate interview reminder email. Its wording is edited here; whether it is sent is set
// in the interview reminder settings (candidate email), which start off.
TEMPLATE_KINDS.interview_reminder = {
  label: "Candidate interview reminder",
  managedBy: "reminders",
  trigger: "An interview reminder is due and candidate email reminders are turned on in Interview reminders.",
  placeholders: ["candidate_name", "job_title", "company_name", "interview_date", "interview_time", "timezone", "duration", "interview_mode", "interview_platform", "location_label", "meeting_link", "instructions", "hr_contact", "reminder_time"],
  defaults: {
    name: "Interview reminder",
    enabled: false,
    subject: "Reminder: your interview for {{job_title}} in {{reminder_time}}",
    body: [
      "Dear {{candidate_name}},",
      "",
      "This is a reminder of your interview for the {{job_title}} position at {{company_name}}.",
      "",
      "Date: {{interview_date}}",
      "Time: {{interview_time}} ({{timezone}})",
      "Interview mode: {{interview_mode}}",
      "{{location_label}}: {{meeting_link}}",
      "Instructions: {{instructions}}",
      "",
      "If you can no longer attend, please reply to this email.",
      "",
      "Kind regards,",
      "{{company_name}} Recruitment Team",
      "{{hr_contact}}",
    ].join("\n"),
  },
};

// Bulk interview invitation email (PDF §8 default wording, editable). Sent only by HR from
// the Applicant Ranking page, never automatically.
TEMPLATE_KINDS.bulk_interview_invitation = {
  label: "Bulk interview invitation",
  managedBy: "bulk",
  trigger: "HR selects ranked applicants and clicks Send Interview Email (never automatic).",
  placeholders: ["first_name", "last_name", "candidate_name", "job_title", "company_name", "interview_date", "interview_time", "timezone", "recruiter_name", "recruiter_phone", "hr_contact"],
  defaults: {
    name: "You Have Been Shortlisted for an Interview",
    enabled: false,
    subject: "You Have Been Shortlisted for an Interview",
    body: [
      "Hello {{FirstName}},",
      "",
      "Thank you for your interest in joining our team.",
      "",
      "Based on your application and qualifications, you have been shortlisted for an interview for the {{Position}} position.",
      "",
      "We would like to schedule an interview with you. Please reply to this email with your availability around the following time:",
      "",
      "Proposed Interview Time: {{InterviewDate}} at {{InterviewTime}} ({{timezone}})",
      "",
      "Please let us know if this time works for you. If not, kindly provide a few alternative times that suit your schedule.",
      "",
      "We look forward to speaking with you.",
      "",
      "Thank you,",
      "{{CompanyName}}",
      "{{RecruiterName}}",
      "{{RecruiterPhone}}",
    ].join("\n"),
  },
};

export const INTERVIEW_MODES = ["Online", "In person", "Phone"];
export const LOCATION_LABELS = { Online: "Meeting link", "In person": "Address", Phone: "Phone number" };
const DEFAULT_TIMEZONE = "Asia/Colombo";

const invalid = (message) => Object.assign(new Error(message), { code: "INVALID_PAYLOAD" });

export const recruitmentTimezone = () => {
  const zone = process.env.RECRUITMENT_TIMEZONE || DEFAULT_TIMEZONE;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: zone });
    return zone;
  } catch {
    return DEFAULT_TIMEZONE;
  }
};

export const placeholdersIn = (text) =>
  [...new Set([...String(text || "").matchAll(PLACEHOLDER_PATTERN)].map((match) => canonical(match[1])))];

const present = (value) => value !== undefined && value !== null && String(value).trim() !== "";

// Placeholders used in the texts that have no real value.
export const missingValues = (texts, values) =>
  [...new Set(texts.flatMap(placeholdersIn))].filter((name) => !OPTIONAL_PLACEHOLDERS.has(name) && !present(values[name]));

const renderText = (text, values) => String(text || "")
  .split(/\r?\n/)
  // A line whose optional placeholder is empty is left out (e.g. "Instructions: ").
  .filter((line) => !placeholdersIn(line).some((name) => OPTIONAL_PLACEHOLDERS.has(name) && !present(values[name])))
  .map((line) => line.replace(PLACEHOLDER_PATTERN, (_, name) => String(values[canonical(name)] ?? "")))
  .join("\n");

// Header-safe single line for a subject.
const subjectLine = (text) => String(text || "").replace(/[\r\n]+/g, " ").trim().slice(0, 300);

// Renders without checks (previews). Missing values render as empty text.
export const renderEmail = (template, values) => ({
  subject: subjectLine(renderText(template.subject, values)),
  body: renderText(template.body, values).replace(/\n{3,}/g, "\n\n").trim(),
});

// Renders for sending: refuses when any required placeholder has no real value.
export const renderEmailStrict = (template, values) => {
  const missing = missingValues([template.subject, template.body], values);
  if (missing.length) {
    const written = writtenNames([template.subject, template.body]);
    throw Object.assign(new Error(`Missing information for: ${missing.map((name) => `{{${written.get(name) || name}}}`).join(", ")}`), {
      code: "MISSING_VALUES",
      missing,
    });
  }
  return renderEmail(template, values);
};

export const formatDate = (value, timezone = recruitmentTimezone()) => {
  const date = new Date(value || "");
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat("en-GB", { timeZone: timezone, day: "numeric", month: "long", year: "numeric" }).format(date)
    : "";
};

// Placeholder values for an interview. Missing details stay empty so strict rendering
// refuses the invitation rather than sending placeholders such as "To be confirmed".
export const interviewValues = ({ interview, candidateName, jobTitle, companyName, hrContact = "", timezone = recruitmentTimezone() }) => {
  const date = new Date(interview.scheduledAt);
  const valid = Number.isFinite(date.getTime());
  const minutes = Number(interview.durationMinutes) || 0;
  return {
    candidate_name: candidateName,
    job_title: jobTitle,
    company_name: companyName,
    hr_contact: hrContact,
    interview_date: valid ? new Intl.DateTimeFormat("en-GB", { timeZone: timezone, weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(date) : "",
    interview_time: valid ? new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hour12: true }).format(date) : "",
    timezone,
    duration: minutes ? `${minutes} minutes` : "",
    interview_mode: interview.mode || "",
    interview_platform: platformOf(interview) || "",
    location_label: PLATFORM_LINK_LABELS[platformOf(interview)] || LOCATION_LABELS[interview.mode] || "",
    meeting_link: interview.location || "",
    instructions: interview.instructions || "",
  };
};

// Clearly marked sample data for previews; never used for sending.
export const SAMPLE_VALUES = {
  candidate_name: "[Sample] Jane Applicant",
  job_title: "[Sample] Software Developer",
  company_name: "[Sample] Your company",
  application_date: "[Sample] 24 November 2026",
  interview_date: "[Sample] Monday, 30 November 2026",
  interview_time: "[Sample] 10:30 am",
  timezone: "[Sample] Asia/Colombo",
  duration: "[Sample] 45 minutes",
  interview_mode: "[Sample] Online",
  interview_platform: "[Sample] Zoom",
  location_label: "Meeting link",
  meeting_link: "[Sample] https://meet.example.com/abc",
  instructions: "[Sample] Please bring your portfolio.",
  hr_contact: "[Sample] hr@example.com",
  reminder_time: "[Sample] 24 hours",
  assessment_link: "[Sample] https://hr.example.com/assessment#t=sample",
  assessment_expiry: "[Sample] 1 December 2026, 5:00 pm",
  assessment_duration: "[Sample] 30 minutes",
  first_name: "[Sample] Jane",
  last_name: "[Sample] Applicant",
  recruiter_name: "[Sample] Helen HR",
  recruiter_phone: "[Sample] +94 11 000 0000",
};

const docId = (kind) => `template_${kind}`;
const AUTOMATION_SETTINGS_DOC = "recruitment_automation_settings";

export const createRecruitmentTemplates = ({ database, now = () => new Date().toISOString() }) => {
  const kindInfo = (kind) => {
    const info = TEMPLATE_KINDS[kind];
    if (!info) throw invalid("Unknown email template");
    return info;
  };

  const get = async (kind) => {
    const info = kindInfo(kind);
    const snapshot = await database.collection("recruitmentSettings").doc(docId(kind)).get();
    const stored = snapshot.exists ? snapshot.data() : {};
    const saved = stored.value || {};
    return {
      kind,
      label: info.label,
      trigger: info.trigger,
      placeholders: info.placeholders,
      // Other accepted spellings ({{FirstName}} for {{first_name}}) of this template's placeholders.
      aliases: Object.fromEntries(Object.entries(ALIASES).filter(([, name]) => info.placeholders.includes(name))),
      managedBy: info.managedBy || null,
      optionalPlaceholders: info.placeholders.filter((name) => OPTIONAL_PLACEHOLDERS.has(name)),
      name: saved.name || info.defaults.name,
      enabled: typeof saved.enabled === "boolean" ? saved.enabled : info.defaults.enabled,
      subject: saved.subject || info.defaults.subject,
      body: saved.body || info.defaults.body,
      version: Number(stored.version) || 1,
      customized: Boolean(stored.value),
      updatedAt: stored.updatedAt || null,
      updatedBy: stored.updatedBy || null,
    };
  };

  const list = async () => Promise.all(Object.keys(TEMPLATE_KINDS).map(get));

  const write = async (kind, value, user) => {
    const ref = database.collection("recruitmentSettings").doc(docId(kind));
    const timestamp = now();
    await database.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      const version = (Number(snapshot.exists ? snapshot.data().version : 0) || (snapshot.exists ? 1 : 0)) + 1;
      transaction.set(ref, {
        key: docId(kind),
        value,
        version,
        updatedAt: timestamp,
        updatedBy: user?.name || user?.email || user?.uid || null,
        createdAt: snapshot.exists ? snapshot.data().createdAt || timestamp : timestamp,
      });
    });
    return get(kind);
  };

  const save = async (kind, payload, user) => {
    const info = kindInfo(kind);
    const subject = typeof payload?.subject === "string" ? subjectLine(payload.subject) : "";
    const body = typeof payload?.body === "string" ? payload.body.replace(/\r\n/g, "\n").trim() : "";
    const name = typeof payload?.name === "string" && payload.name.trim() ? payload.name.trim().slice(0, 100) : info.defaults.name;
    if (!subject || subject.length > 300) throw invalid("Subject is required (up to 300 characters)");
    if (!body || body.length > 10_000) throw invalid("Message is required (up to 10,000 characters)");
    if (typeof payload.enabled !== "boolean") throw invalid("Choose whether this automation is on or off");
    const problems = placeholderProblems(`${subject}\n${body}`, info.placeholders);
    if (problems.length) throw invalid(problems[0]);
    if (info.mustContain && !placeholdersIn(body).includes(info.mustContain)) throw invalid(`The message must contain {{${info.mustContain}}}`);
    return write(kind, { name, enabled: payload.enabled, subject, body }, user);
  };

  // Restores the default wording. The automation's on/off state is kept.
  const restoreDefault = async (kind, user) => {
    const current = await get(kind);
    const info = kindInfo(kind);
    return write(kind, { ...info.defaults, enabled: current.enabled }, user);
  };

  const getAutomationSettings = async () => {
    const snapshot = await database.collection("recruitmentSettings").doc(AUTOMATION_SETTINGS_DOC).get();
    const value = snapshot.exists ? snapshot.data().value || {} : {};
    return {
      hrContact: typeof value.hrContact === "string" ? value.hrContact : "",
      recruiterPhone: typeof value.recruiterPhone === "string" ? value.recruiterPhone : "",
    };
  };

  const saveAutomationSettings = async (payload, user) => {
    const hrContact = typeof payload?.hrContact === "string" ? payload.hrContact.replace(/\r\n/g, "\n").trim() : "";
    if (hrContact.length > 500) throw invalid("HR contact details can be up to 500 characters");
    // A field that is not sent keeps its saved value.
    const recruiterPhone = typeof payload?.recruiterPhone === "string"
      ? payload.recruiterPhone.trim().slice(0, 40)
      : (await getAutomationSettings()).recruiterPhone;
    await database.collection("recruitmentSettings").doc(AUTOMATION_SETTINGS_DOC).set({
      key: AUTOMATION_SETTINGS_DOC,
      value: { hrContact, recruiterPhone },
      updatedAt: now(),
      updatedBy: user?.name || user?.email || user?.uid || null,
    });
    return getAutomationSettings();
  };

  // Interview reminder settings. HR reminders are on by default; candidate reminders stay off
  // until HR/Admin turns them on.
  const REMINDER_DEFAULTS = { offsetsMinutes: [1440, 60], hrInApp: true, hrEmail: true, candidateEmail: false, candidateWhatsapp: false };
  const getReminderSettings = async () => {
    const snapshot = await database.collection("recruitmentSettings").doc("recruitment_reminder_settings").get();
    const value = snapshot.exists ? snapshot.data().value || {} : {};
    const pick = (key) => (typeof value[key] === "boolean" ? value[key] : REMINDER_DEFAULTS[key]);
    return {
      offsetsMinutes: Array.isArray(value.offsetsMinutes) && value.offsetsMinutes.length ? value.offsetsMinutes : REMINDER_DEFAULTS.offsetsMinutes,
      hrInApp: pick("hrInApp"),
      hrEmail: pick("hrEmail"),
      candidateEmail: pick("candidateEmail"),
      candidateWhatsapp: pick("candidateWhatsapp"),
      updatedAt: snapshot.exists ? snapshot.data().updatedAt || null : null,
      updatedBy: snapshot.exists ? snapshot.data().updatedBy || null : null,
    };
  };
  const saveReminderSettings = async (payload, user) => {
    const offsets = Array.isArray(payload?.offsetsMinutes) ? [...new Set(payload.offsetsMinutes.map(Number))] : [];
    if (!offsets.length || offsets.length > 4 || !offsets.every((minutes) => Number.isInteger(minutes) && minutes >= 15 && minutes <= 10080)) {
      throw invalid("Choose 1 to 4 reminder times between 15 minutes and 7 days before the interview");
    }
    const flags = ["hrInApp", "hrEmail", "candidateEmail", "candidateWhatsapp"];
    if (!flags.every((key) => typeof payload[key] === "boolean")) throw invalid("Choose on or off for every reminder channel");
    await database.collection("recruitmentSettings").doc("recruitment_reminder_settings").set({
      key: "recruitment_reminder_settings",
      value: { offsetsMinutes: offsets.sort((a, b) => b - a), ...Object.fromEntries(flags.map((key) => [key, payload[key]])) },
      updatedAt: now(),
      updatedBy: user?.name || user?.email || user?.uid || null,
    });
    return getReminderSettings();
  };

  const companyName = async () => {
    const snapshot = await database.collection("settings").doc("letterCompany").get();
    return (snapshot.exists && String(snapshot.data().name || "").trim()) || defaultCompany.name;
  };

  // Claims the right to send `field` (e.g. "acknowledgement") for one record, at most once.
  // Inside a transaction: refuses when it was already sent or is being sent (a "Sending"
  // claim older than 10 minutes is treated as abandoned). Each claim counts as an attempt.
  const claimNotice = async (collection, id, field, { allowResend = false } = {}) => {
    const ref = database.collection(collection).doc(id);
    return database.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists) throw Object.assign(new Error("Record was not found"), { code: "NOT_FOUND" });
      const record = { id: snapshot.id, ...snapshot.data() };
      const current = record[field] || {};
      const stale = current.status === "Sending" && Date.now() - Date.parse(current.claimedAt || 0) > 10 * 60 * 1000;
      if (current.status === "Sending" && !stale) return { claimed: false, record, reason: "in-progress" };
      if ((current.status === "Sent" || current.status === "Simulated") && !allowResend) return { claimed: false, record, reason: "already-sent" };
      const timestamp = now();
      transaction.set(ref, {
        [field]: { ...current, status: "Sending", claimedAt: timestamp, lastAttemptAt: timestamp, attempts: (Number(current.attempts) || 0) + 1 },
      }, { merge: true });
      return { claimed: true, record };
    });
  };

  const completeNotice = async (collection, id, field, state) => {
    await database.collection(collection).doc(id).set({
      [field]: { ...state, updatedAt: now() },
      updatedAt: now(),
    }, { merge: true });
  };

  return {
    get, list, save, restoreDefault, getAutomationSettings, saveAutomationSettings, getReminderSettings, saveReminderSettings,
    companyName, claimNotice, completeNotice,
  };
};
