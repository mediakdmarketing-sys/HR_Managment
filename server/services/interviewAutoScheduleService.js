// Automatic interview scheduling. HR configures it once; eligible shortlisted candidates are then
// given a slot and one of HR's saved meeting links of the chosen platform, in rotation.
//
// Eligibility is decided for each job application on its own: HR set its status to "Shortlisted",
// an AI CV review covers it, the candidate has a usable email address, and this application has no
// active or completed interview. An interview for another job does not count. An application whose
// interview was cancelled or missed waits for HR to choose "Schedule again". The status is HR's
// decision and is never changed here.
//
// Modes: "automatic" schedules and invites by itself (background run); "review" proposes slots
// and does nothing until HR approves them. Proposals are computed on demand, so they always
// follow the current settings; interviews already created are never moved by a settings change.
//
// Safety: nothing happens until there is an enabled, valid link for the chosen platform. Outside a live server, or with
// "test mode" on, invitations are recorded as Simulated and no email leaves.
import { isLiveRuntime } from "../utils/runtimeEnvironment.js";
import { randomUUID } from "node:crypto";
import { decryptSecret, encryptSecret, loadCredentialKey } from "../utils/credentialCrypto.js";
import {
  addDays, busyTimes, clockLabel, DEFAULT_RULES, freeSlots, HORIZON_DAYS, instantOf, isDateKey, isTimeZone,
  localPartsOf, minutesOfText, planSlots, SCHEDULING_RULES, slotProblem, timeText,
} from "../utils/interviewSlots.js";
import { ACTIVE_INTERVIEW_STATUSES } from "./recruitmentService.js";
import { analysisCovers, interviewBelongsTo, statusOf } from "../utils/applicationStatus.js";
import { INTERVIEW_PLATFORMS, meetingLinkMessage, platformOf } from "../utils/interviewPlatform.js";

const COLLECTION = "recruitmentScheduling";
export const MAX_LINKS = 50;
export const MODES = ["automatic", "review"];
const MAX_PER_RUN = 20;
const LOCK_MS = 5 * 60_000;

export const STATE_LABELS = {
  ready: "Ready to schedule",
  waiting_hr: "HR review pending",
  not_shortlisted: "Application not shortlisted",
  has_interview: "Interview already exists for this application",
  needs_hr: "Earlier interview was cancelled or missed",
  waiting_ai: "AI review pending",
  no_email: "Invalid email address",
  no_job: "Job missing",
};
// When several reasons apply, the first of these is the headline.
const REASON_ORDER = ["waiting_hr", "not_shortlisted", "has_interview", "needs_hr", "waiting_ai", "no_email", "no_job"];

const invalid = (message) => Object.assign(new Error(message), { code: "INVALID_PAYLOAD" });
const isEmail = (value) => /^[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]{2,}$/.test(String(value || "").trim());
const contextFor = (id) => `recruitment-scheduling:link:${id}`;
// Links saved before HR could manage a list were five fixed slots, encrypted by position.
const slotContext = (index) => `recruitment-scheduling:meeting-link:${index}`;
const LINK_ID = /^[A-Za-z0-9-]{1,40}$/;

export const meetingLinkProblem = (value) => {
  const text = String(value || "").trim();
  if (!text) return "missing";
  if (text.length > 500 || /\s/.test(text)) return "invalid";
  try {
    const url = new URL(text);
    return url.protocol === "https:" && url.hostname.includes(".") && !url.username && !url.password ? "" : "invalid";
  } catch { return "invalid"; }
};

// True on the hosted server; a developer's machine never runs the automation or sends on its own.
export { isLiveRuntime };

const choice = (value, allowed, message) => {
  if (!allowed.includes(Number(value))) throw invalid(message);
  return Number(value);
};
const blockedList = (value) => {
  if (!Array.isArray(value) || value.length > 200) throw invalid("Unavailable dates must be a list of up to 200 dates");
  const dates = new Map();
  for (const item of value) {
    if (!isDateKey(item?.date)) throw invalid("Each unavailable date needs a valid date");
    dates.set(item.date, { date: item.date, reason: String(item.reason || "").trim().slice(0, 120) });
  }
  return [...dates.values()].sort((a, b) => a.date.localeCompare(b.date));
};

export const createInterviewAutoScheduler = ({ store, createInterview, invite, notify, syncReminders, env = () => process.env }) => {
  const doc = (id) => store.rawCollection(COLLECTION).doc(id);
  const read = async (id) => {
    const snapshot = await doc(id).get();
    return snapshot.exists ? snapshot.data() : {};
  };

  // ---- Settings ----
  const savedRows = (saved) => (Array.isArray(saved.links)
    ? saved.links.map((link) => ({ id: link.id, label: link.label || "", enabled: link.enabled !== false, platform: link.platform, stored: link.url, context: contextFor(link.id) }))
    : (saved.meetingLinks || []).map((stored, index) => ({ id: `slot-${index + 1}`, label: "", enabled: true, platform: saved.meetingPlatforms?.[index], stored, context: slotContext(index) })));

  const readLinks = (saved) => {
    let key = null;
    try { key = loadCredentialKey(); } catch { /* reported as unreadable below */ }
    return savedRows(saved).filter((row) => row.stored).map(({ stored, context, platform, ...row }, index) => {
      const link = { ...row, number: index + 1 };
      try {
        const url = decryptSecret(stored, key, context);
        // "tagged" is what an interview records. A link saved before platforms existed is only
        // tagged when its address says what it is (Zoom or WhatsApp).
        const tagged = platformOf({ mode: "Online", location: url, platform })
          || (meetingLinkMessage("WhatsApp Call", url) ? null : "WhatsApp Call");
        return { ...link, url, tagged, platform: tagged || "Custom Call Link", problem: meetingLinkProblem(url) };
      } catch { return { ...link, url: "", tagged: null, platform: platform || "Custom Call Link", problem: "unreadable" }; }
    });
  };

  // Links that may be handed out. With no platform chosen yet (older settings) all of them are used.
  const poolFor = (settings, platform) => settings.links
    .filter((link) => link.enabled && !link.problem && (!platform || link.platform === platform));
  const noLink = (platform) => `There is no enabled ${platform ? `${platform} ` : "meeting "}link. Add or enable one in Interview Scheduling Settings.`;

  const rulesFrom = (saved) => ({
    mode: MODES.includes(saved.mode) ? saved.mode : "automatic",
    workDays: Array.isArray(saved.workDays) && saved.workDays.length ? saved.workDays : DEFAULT_RULES.workDays,
    windowStart: saved.windowStart ?? DEFAULT_RULES.windowStart,
    windowEnd: saved.windowEnd ?? DEFAULT_RULES.windowEnd,
    timeZone: saved.timeZone || DEFAULT_RULES.timeZone,
    durationMinutes: SCHEDULING_RULES.durations.includes(saved.durationMinutes) ? saved.durationMinutes : DEFAULT_RULES.durationMinutes,
    gapMinutes: Number.isInteger(saved.gapMinutes) ? saved.gapMinutes : DEFAULT_RULES.gapMinutes,
    dailyCapacity: SCHEDULING_RULES.capacities.includes(saved.dailyCapacity) ? saved.dailyCapacity : DEFAULT_RULES.dailyCapacity,
    blockedDates: Array.isArray(saved.blockedDates) ? saved.blockedDates : [],
    instructions: saved.instructions || "",
    testEmails: saved.testEmails === true,
  });

  const loadSettings = async () => {
    const saved = await read("settings");
    const rules = rulesFrom(saved);
    const links = readLinks(saved);
    const autoPlatform = INTERVIEW_PLATFORMS.includes(saved.autoPlatform) ? saved.autoPlatform : "";
    return {
      ...rules,
      links,
      autoPlatform,
      configured: poolFor({ links }, autoPlatform).length > 0,
      testMode: rules.testEmails || !isLiveRuntime(env()),
      automationRunsHere: isLiveRuntime(env()) || env().INTERVIEW_AUTOMATION === "true",
    };
  };

  const publicSettings = (settings) => ({
    mode: settings.mode,
    workDays: settings.workDays,
    windowStart: timeText(settings.windowStart),
    windowEnd: timeText(settings.windowEnd),
    timeZone: settings.timeZone,
    durationMinutes: settings.durationMinutes,
    gapMinutes: settings.gapMinutes,
    dailyCapacity: settings.dailyCapacity,
    blockedDates: settings.blockedDates,
    instructions: settings.instructions,
    testEmails: settings.testEmails,
    links: settings.links.map(({ id, platform, label, url, enabled, problem }) => ({ id, platform, label, url, enabled, problem })),
    autoPlatform: settings.autoPlatform,
    linkCounts: Object.fromEntries(INTERVIEW_PLATFORMS.map((platform) => [platform, poolFor(settings, platform).length])),
    configured: settings.configured,
    testMode: settings.testMode,
    automationRunsHere: settings.automationRunsHere,
    limits: { earliestStart: timeText(SCHEDULING_RULES.windowStart), latestEnd: timeText(SCHEDULING_RULES.windowEnd), durations: SCHEDULING_RULES.durations, capacities: SCHEDULING_RULES.capacities, maxGap: SCHEDULING_RULES.maxGap },
  });

  const getSettings = async () => publicSettings(await loadSettings());

  const saveSettings = async (body, user) => {
    if (!MODES.includes(body?.mode)) throw invalid("Choose Automatic mode or Review mode");
    const workDays = [...new Set((Array.isArray(body.workDays) ? body.workDays : []).map(Number))].sort();
    if (!workDays.length || workDays.some((day) => !SCHEDULING_RULES.workDays.includes(day))) throw invalid("Choose working days from Monday to Saturday");
    const windowStart = minutesOfText(body.windowStart);
    const windowEnd = minutesOfText(body.windowEnd);
    if (windowStart === null || windowEnd === null) throw invalid("Enter the start and end time");
    if (windowStart < SCHEDULING_RULES.windowStart || windowEnd > SCHEDULING_RULES.windowEnd) throw invalid("Interview times must stay between 7:00 PM and 9:00 PM");
    const durationMinutes = choice(body.durationMinutes, SCHEDULING_RULES.durations, "Choose an interview length of 15 or 20 minutes");
    if (windowEnd - windowStart < durationMinutes) throw invalid("The time window is shorter than one interview");
    const gapMinutes = Number(body.gapMinutes);
    if (!Number.isInteger(gapMinutes) || gapMinutes < 0 || gapMinutes > SCHEDULING_RULES.maxGap) throw invalid(`The gap must be between 0 and ${SCHEDULING_RULES.maxGap} minutes`);
    const dailyCapacity = choice(body.dailyCapacity, SCHEDULING_RULES.capacities, "Choose 3, 4 or 5 interviews a day");
    if (!isTimeZone(body.timeZone)) throw invalid("Choose a valid time zone");
    const instructions = String(body.instructions || "").trim();
    if (instructions.length > 2000) throw invalid("Instructions must be 2,000 characters or fewer");
    if (!Array.isArray(body.links) || body.links.length > MAX_LINKS) throw invalid(`Save up to ${MAX_LINKS} meeting links`);
    const used = new Set();
    const links = body.links.map((entry, index) => {
      const number = index + 1;
      const platform = entry?.platform;
      const url = String(entry?.url || "").trim();
      const label = String(entry?.label || "").trim();
      if (!INTERVIEW_PLATFORMS.includes(platform)) throw invalid(`Choose the platform for link ${number}: ${INTERVIEW_PLATFORMS.join(", ")}`);
      if (label.length > 60) throw invalid(`The label of link ${number} must be 60 characters or fewer`);
      const message = meetingLinkProblem(url) ? (url ? "The link must be a complete https:// address." : "Enter the link or delete the row.") : meetingLinkMessage(platform, url);
      if (message) throw invalid(`Link ${number}: ${message}`);
      const id = typeof entry.id === "string" && LINK_ID.test(entry.id) && !used.has(entry.id) ? entry.id : randomUUID();
      used.add(id);
      return { id, platform, label, url, enabled: entry.enabled !== false };
    });
    const autoPlatform = body.autoPlatform;
    if (!INTERVIEW_PLATFORMS.includes(autoPlatform)) throw invalid("Choose the platform for automatic bookings");
    if (!links.some((link) => link.enabled && link.platform === autoPlatform)) throw invalid(`Add or enable at least one ${autoPlatform} link, or choose another platform for automatic bookings`);
    let key;
    try { key = loadCredentialKey(); } catch { key = null; }
    if (!key) throw invalid("Meeting links cannot be stored safely: RECRUITMENT_CREDENTIALS_KEY is not set on the server");
    await doc("settings").set({
      mode: body.mode, workDays, windowStart, windowEnd, timeZone: String(body.timeZone), durationMinutes, gapMinutes, dailyCapacity,
      blockedDates: blockedList(body.blockedDates || []), instructions, testEmails: body.testEmails === true,
      autoPlatform,
      links: links.map((link) => ({ ...link, url: encryptSecret(link.url, key, contextFor(link.id)) })),
      updatedAt: new Date().toISOString(), updatedBy: user?.name || user?.email || "HR",
    });
    await clearIssue("setup");
    return getSettings();
  };

  // ---- Records and eligibility ----
  const loadRecords = async () => {
    const [candidates, applications, jobs, interviews, results] = await Promise.all(
      ["recruitmentCandidates", "recruitmentApplications", "recruitmentJobs", "recruitmentInterviews", "recruitmentAiResults"]
        .map((name) => store.list(name, { limit: 1000 })),
    );
    return {
      candidates: new Map(candidates.map((row) => [row.id, row])),
      applications,
      jobs: new Map(jobs.map((row) => [row.id, row])),
      interviews,
      results,
    };
  };

  const shortDate = (value, timeZone) => {
    const time = Date.parse(value || "");
    return Number.isFinite(time) ? new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", year: "numeric" }).format(new Date(time)) : "an unknown date";
  };

  const applicationsOf = (records, candidateId) => records.applications.filter((item) => item.candidateId === candidateId);
  const isOpenInterview = (item) => ACTIVE_INTERVIEW_STATUSES.includes(item.status || "Scheduled");
  const interviewsOf = (records, application) => {
    const own = applicationsOf(records, application.candidateId);
    return records.interviews.filter((item) => interviewBelongsTo(item, application, own, { open: isOpenInterview(item) }));
  };

  // The interview that stops a new one: an active or completed interview of this application.
  const interviewReason = (records, application, { now, timeZone }) => {
    const own = interviewsOf(records, application);
    const active = own.filter(isOpenInterview);
    const unlinked = active.some((item) => !item.applicationId && !item.jobId) ? " It is not linked to a job application." : "";
    const upcoming = active.filter((item) => Date.parse(item.scheduledAt) > now).sort((a, b) => Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt))[0];
    if (upcoming) return { detail: `An interview is booked for ${shortDate(upcoming.scheduledAt, timeZone)}.${unlinked}` };
    if (active.length) {
      const dates = active.map((item) => shortDate(item.scheduledAt, timeZone)).join(" and ");
      return { detail: `${active.length === 1 ? "The interview" : `${active.length} interviews`} on ${dates} ${active.length === 1 ? "is" : "are"} still marked Scheduled.${unlinked} Record what happened (Completed, No-show or Cancelled) in All Interviews.`, pastOpen: true };
    }
    const completed = own.filter((item) => item.status === "Completed").sort((a, b) => String(b.scheduledAt).localeCompare(String(a.scheduledAt)))[0];
    return completed ? { detail: `The interview for this application was completed on ${shortDate(completed.scheduledAt, timeZone)}.` } : null;
  };

  // The AI review that covers this application: the newest completed one.
  const analysesOf = (records, application) => {
    const title = records.jobs.get(application.jobId)?.title;
    const stamp = (row) => String(row.analyzedAt || row.updatedAt || row.createdAt || "");
    return records.results.filter((row) => analysisCovers(row, application, title)).sort((a, b) => stamp(b).localeCompare(stamp(a)));
  };

  const aiReason = (records, application, candidate) => {
    const own = analysesOf(records, application);
    if (own.some((row) => row.status === "Completed")) return null;
    if (own.some((row) => row.status === "Pending")) return { detail: "The AI review has been requested but is not finished." };
    if (own.some((row) => row.status === "Failed")) return { detail: "The last AI review failed. Run it again." };
    if (records.results.some((row) => row.candidateId === candidate.id && row.status === "Completed")) {
      return { detail: "The completed AI review does not cover this job. Run the AI review for this application." };
    }
    if (!candidate.resumeId && !candidate.resumeAttachmentId) return { detail: "No AI review yet. Check that a CV is on file, then run the AI review." };
    return { detail: "No AI review yet. Run the AI review for this application." };
  };

  /** Every reason this application cannot be booked now; empty when it is ready. */
  const reasonsFor = (records, application, candidate, released, context) => {
    const reasons = [];
    const add = (code, detail, extra = {}) => reasons.push({ code, label: STATE_LABELS[code], detail, ...extra });
    const status = statusOf(application);
    if (status === "Pending") add("waiting_hr", "HR has not decided on this application yet. Open HR Review, check the CV and choose a status.");
    else if (status !== "Shortlisted") add("not_shortlisted", `HR set this application to ${status}. Only applications HR sets to Shortlisted are booked.`);
    const interview = interviewReason(records, application, context);
    if (interview) add("has_interview", interview.detail, interview.pastOpen ? { pastOpen: true } : {});
    else {
      const since = released[application.id] || "";
      if (interviewsOf(records, application).some((item) => ["Cancelled", "No-show"].includes(item.status) && (item.applicationId || item.jobId) && String(item.updatedAt || item.createdAt || "") > since)) {
        add("needs_hr", "Choose Schedule again if this candidate should get a new interview.");
      }
    }
    const ai = aiReason(records, application, candidate);
    if (ai) add("waiting_ai", ai.detail);
    if (!isEmail(candidate.email)) add("no_email", candidate.email ? "The saved email address is not valid. Correct it on the candidate's profile." : "No email address is saved on the candidate's profile.");
    if (!records.jobs.has(application.jobId)) add("no_job", "The job for this application no longer exists.");
    return reasons.sort((a, b) => REASON_ORDER.indexOf(a.code) - REASON_ORDER.indexOf(b.code));
  };

  const rowFor = (records, application, candidate, released, context) => {
    const reasons = reasonsFor(records, application, candidate, released, context);
    const state = reasons[0]?.code || "ready";
    return {
      candidateId: candidate.id, applicationId: application.id,
      name: candidate.name || candidate.email || "Candidate",
      jobTitle: records.jobs.get(application.jobId)?.title || null,
      state, stateLabel: STATE_LABELS[state], reasons,
    };
  };

  /**
   * One row per application HR set to Shortlisted, with every reason it cannot be booked yet.
   * Longest waiting first.
   */
  const shortlisted = (records, released, context) => records.applications
    .filter((application) => statusOf(application) === "Shortlisted" && records.candidates.has(application.candidateId))
    .sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")) || a.id.localeCompare(b.id))
    .map((application) => rowFor(records, application, records.candidates.get(application.candidateId), released, context));

  /**
   * What HR needs to review one candidate, application by application: the decision and its
   * history, the CV on file, the AI review that covers it and whether it can be booked
   * automatically. Reads only.
   */
  const applicationReview = async (candidateId, { now = Date.now() } = {}) => {
    const candidate = await store.get("recruitmentCandidates", candidateId);
    const [settings, records, state, resumes] = await Promise.all([loadSettings(), loadRecords(), read("state"), store.list("recruitmentResumes", { candidateId })]);
    records.candidates.set(candidate.id, candidate);
    const newest = [...resumes].sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    const context = { now, timeZone: settings.timeZone };
    const applications = applicationsOf(records, candidateId)
      .sort((a, b) => String(b.appliedAt || b.createdAt || "").localeCompare(String(a.appliedAt || a.createdAt || "")))
      .map((application) => {
        const cv = newest.find((row) => row.applicationId === application.id && row.attachmentId)
          || newest.find((row) => row.id === candidate.resumeId && row.attachmentId)
          || newest.find((row) => row.attachmentId) || null;
        const analyses = analysesOf(records, application);
        const analysis = analyses.find((row) => row.status === "Completed") || analyses[0] || null;
        const title = records.jobs.get(application.jobId)?.title || null;
        const match = (analysis?.result?.jobMatches || []).find((entry) => String(entry.jobTitle || "").trim().toLowerCase() === String(title || "").trim().toLowerCase());
        const row = rowFor(records, application, candidate, state.released || {}, context);
        const completed = analysis?.status === "Completed";
        return {
          applicationId: application.id,
          jobId: application.jobId || null,
          jobTitle: title,
          appliedAt: application.appliedAt || application.createdAt || null,
          source: application.source || null,
          status: statusOf(application),
          statusUpdatedAt: application.statusUpdatedAt || null,
          statusUpdatedBy: application.statusUpdatedBy || null,
          statusHistory: (application.statusHistory || []).slice(-10).reverse().map(({ from, to, at, byName }) => ({ from, to, at, byName })),
          cv: cv ? { attachmentId: cv.attachmentId || candidate.resumeAttachmentId, forThisApplication: cv.applicationId === application.id }
            : candidate.resumeAttachmentId ? { attachmentId: candidate.resumeAttachmentId, forThisApplication: false } : null,
          ai: analysis ? {
            status: analysis.status,
            analyzedAt: analysis.analyzedAt || null,
            score: completed ? (match?.matchScore ?? (analysis.jobId === application.jobId ? analysis.score ?? null : null)) : null,
            recommendation: completed ? (match?.recommendation ?? (analysis.jobId === application.jobId ? analysis.recommendation ?? null : null)) : null,
            summary: completed ? analysis.result?.overallSummary || analysis.summary || null : null,
          } : null,
          scheduling: { eligible: row.state === "ready", reasons: row.reasons },
        };
      });
    return {
      candidate: { id: candidate.id, name: candidate.name || null, email: candidate.email || "", phone: candidate.phone || "" },
      applications,
    };
  };

  // ---- Failures HR needs to see ----
  const listIssues = async () => Object.values((await read("issues")).items || {}).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const writeIssues = async (change) => {
    const items = { ...((await read("issues")).items || {}) };
    const result = change(items);
    await doc("issues").set({ items });
    return result;
  };
  // HR is notified once for each new problem, not on every background run.
  const recordIssue = async (key, issue) => {
    const isNew = await writeIssues((items) => {
      const changed = items[key]?.reason !== issue.reason;
      items[key] = { ...issue, key, at: changed ? new Date().toISOString() : items[key].at };
      return changed;
    });
    if (isNew) {
      await notify({
        type: issue.kind === "invitation" ? "interview_invitation_failed" : "interview_scheduling_failed",
        category: "Recruitment",
        title: issue.kind === "invitation" ? "Interview invitation not sent" : "Interview could not be scheduled",
        message: `${issue.name ? `${issue.name}: ` : ""}${issue.reason}`.slice(0, 300),
        candidateId: issue.candidateId || null,
        interviewId: issue.interviewId || null,
      }).catch(() => {});
    }
  };
  const clearIssue = async (key) => {
    if (((await read("issues")).items || {})[key]) await writeIssues((items) => { delete items[key]; });
  };

  // ---- Planning ----
  const planFor = (settings, records, rows, rotation, now, startDate) => {
    const pool = poolFor(settings, settings.autoPlatform);
    if (!pool.length) return [];
    const { starts } = planSlots({
      ...settings, count: rows.length, busy: busyTimes(records.interviews), now,
      // Never the same day: a candidate invited today is interviewed tomorrow at the earliest.
      startDate: startDate || addDays(localPartsOf(now, settings.timeZone).date, 1),
    });
    return starts.map((start, index) => {
      const local = localPartsOf(start, settings.timeZone);
      const link = pool[(rotation + index) % pool.length];
      return {
        ...rows[index], scheduledAt: new Date(start).toISOString(), date: local.date, time: timeText(local.minutes), timeLabel: clockLabel(local.minutes),
        durationMinutes: settings.durationMinutes, meetingLinkNumber: link.number, meetingLink: link.url,
        meetingLinkLabel: link.label || null, meetingPlatform: link.tagged,
      };
    });
  };

  const overview = async ({ now = Date.now() } = {}) => {
    const [settings, records, state] = await Promise.all([loadSettings(), loadRecords(), read("state")]);
    const rows = shortlisted(records, state.released || {}, { now, timeZone: settings.timeZone });
    const ready = rows.filter((row) => row.state === "ready");
    const proposals = settings.configured ? planFor(settings, records, ready, state.rotation || 0, now) : [];
    const busy = busyTimes(records.interviews);
    const today = localPartsOf(now, settings.timeZone).date;
    const availability = [];
    for (let offset = 1; offset <= HORIZON_DAYS && availability.length < 7; offset += 1) {
      const date = addDays(today, offset);
      const slots = freeSlots({ ...settings, date, busy, now });
      if (slots.length) availability.push({ date, times: slots.map((start) => clockLabel(localPartsOf(start, settings.timeZone).minutes)) });
    }
    const upcoming = records.interviews
      .filter((item) => ACTIVE_INTERVIEW_STATUSES.includes(item.status || "Scheduled") && Date.parse(item.scheduledAt) > now)
      .sort((a, b) => Date.parse(a.scheduledAt) - Date.parse(b.scheduledAt))
      .map((item) => {
        const local = localPartsOf(Date.parse(item.scheduledAt), settings.timeZone);
        return {
          id: item.id, candidateId: item.candidateId || null, applicationId: item.applicationId || null,
          name: records.candidates.get(item.candidateId)?.name || "Candidate",
          jobTitle: records.jobs.get(item.jobId)?.title || null,
          scheduledAt: item.scheduledAt, date: local.date, timeLabel: clockLabel(local.minutes), status: item.status || "Scheduled",
          durationMinutes: item.durationMinutes || null, meetingLinkNumber: item.meetingLinkNumber || null,
          meetingLinkLabel: item.meetingLinkLabel || null,
          platform: platformOf(item),
          automatic: item.scheduledBy === "automatic" || item.scheduledBy === "approved",
          invitationStatus: item.invitation?.outdated ? "Outdated" : item.invitation?.status || "Not sent yet",
          history: (item.history || []).slice(-10),
        };
      });
    const readyIds = new Set(ready.flatMap((row) => [row.applicationId, row.candidateId]));
    const interviewsById = new Map(records.interviews.map((item) => [item.id, item]));
    const failures = (await listIssues()).filter((issue) => {
      if (issue.kind === "invitation") {
        const interview = interviewsById.get(issue.interviewId);
        return Boolean(interview) && interview.status !== "Cancelled" && !["Sent", "Simulated"].includes(interview.invitation?.status);
      }
      return !issue.candidateId || readyIds.has(issue.applicationId || issue.candidateId);
    });
    return {
      settings: publicSettings(settings),
      candidates: rows,
      proposals,
      upcoming,
      failures,
      availability,
      blockedDates: settings.blockedDates.filter((item) => item.date >= today),
      counts: {
        eligible: ready.length,
        shortlisted: rows.length,
        waiting: rows.length - ready.length,
        scheduled: upcoming.length,
        failed: failures.length,
      },
    };
  };

  // ---- Creating interviews ----
  // One scheduling action at a time, so two runs or two HR users cannot fill the same slot.
  const withLock = async (work) => {
    const ref = doc("lock");
    const owner = randomUUID();
    await store.rawTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      if (snapshot.exists && snapshot.data().expiresAt > Date.now()) {
        throw Object.assign(new Error("Scheduling is already running. Try again in a moment."), { code: "DUPLICATE_RECORD", busy: true });
      }
      transaction.set(ref, { owner, expiresAt: Date.now() + LOCK_MS });
    });
    try { return await work(); } finally { await ref.delete().catch(() => {}); }
  };

  const sendInvitation = async (settings, interviewId, row, { resend = false, user = null } = {}) => {
    const key = `invitation:${interviewId}`;
    let result;
    try {
      result = await invite(interviewId, { dryRun: settings.testMode, resend, user });
    } catch (error) {
      result = { status: "Failed", reason: error.message };
    }
    if (["Sent", "Simulated", "Skipped"].includes(result.status)) await clearIssue(key);
    else await recordIssue(key, { kind: "invitation", interviewId, candidateId: row.candidateId, name: row.name, reason: result.reason || `Invitation ${String(result.status).toLowerCase()}` });
    return { status: result.status, reason: result.reason || null };
  };

  const execute = async (entries, { settings, now, source, user }) => {
    const [records, state] = await Promise.all([loadRecords(), read("state")]);
    const rows = new Map(shortlisted(records, state.released || {}, { now, timeZone: settings.timeZone }).map((row) => [row.applicationId, row]));
    const busy = busyTimes(records.interviews);
    let rotation = state.rotation || 0;
    const results = [];
    const ordered = [...entries].sort((a, b) => String(a.scheduledAt).localeCompare(String(b.scheduledAt)));
    const done = new Set();
    for (const entry of ordered) {
      const row = rows.get(entry.applicationId);
      const outcome = { candidateId: row?.candidateId || null, applicationId: entry.applicationId, name: row?.name || "Candidate", jobTitle: row?.jobTitle || null, scheduledAt: entry.scheduledAt || null, created: false };
      const fail = async (reason) => {
        results.push({ ...outcome, error: reason });
        await recordIssue(`schedule:${entry.applicationId}`, { kind: "schedule", candidateId: outcome.candidateId, applicationId: entry.applicationId, name: outcome.name, reason });
      };
      // Checked again now: the calendar or the candidate may have changed since the proposal.
      if (!row || row.state !== "ready" || done.has(entry.applicationId)) {
        results.push({ ...outcome, error: row ? (done.has(entry.applicationId) ? "Listed twice" : row.stateLabel) : "This application is not shortlisted" });
        continue;
      }
      const problem = slotProblem({ ...settings, scheduledAt: entry.scheduledAt, busy, now });
      if (problem) { await fail(problem); continue; }
      const pool = poolFor(settings, settings.autoPlatform);
      if (!pool.length) { await fail(noLink(settings.autoPlatform)); continue; }
      const link = pool[rotation % pool.length];
      let interview;
      try {
        interview = await createInterview(
          { candidateId: row.candidateId, applicationId: row.applicationId },
          { scheduledAt: new Date(Date.parse(entry.scheduledAt)).toISOString(), durationMinutes: settings.durationMinutes, mode: "Online", platform: link.tagged, location: link.url, instructions: settings.instructions || null, status: "Scheduled" },
        );
      } catch (error) {
        await fail(error.code === "DUPLICATE_RECORD" ? "This candidate already has an interview at that time"
          : error.code === "INTERVIEW_EXISTS" ? error.message : "The interview could not be created");
        continue;
      }
      done.add(entry.applicationId);
      busy.push(...busyTimes([interview]));
      rotation += 1;
      await doc("state").set({ rotation, released: state.released || {} });
      await store.update("recruitmentInterviews", interview.id, { scheduledBy: source, meetingLinkNumber: link.number, meetingLinkLabel: link.label || null }, { internal: true });
      await clearIssue(`schedule:${entry.applicationId}`);
      await clearIssue(`schedule:${row.candidateId}`);
      const invitation = await sendInvitation(settings, interview.id, row, { user });
      results.push({ ...outcome, scheduledAt: interview.scheduledAt, created: true, interviewId: interview.id, meetingLinkNumber: link.number, invitation });
    }
    return results;
  };

  const requireConfigured = async (settings) => {
    if (settings.configured) return;
    const reason = noLink(settings.autoPlatform);
    await recordIssue("setup", { kind: "schedule", candidateId: null, name: "", reason });
    throw invalid(reason);
  };

  const scheduleReady = async ({ now, source, user }) => {
    const [settings, records, state] = await Promise.all([loadSettings(), loadRecords(), read("state")]);
    const ready = shortlisted(records, state.released || {}, { now, timeZone: settings.timeZone }).filter((row) => row.state === "ready").slice(0, MAX_PER_RUN);
    if (!ready.length) return { created: 0, results: [] };
    await requireConfigured(settings);
    const proposals = planFor(settings, records, ready, state.rotation || 0, now);
    const results = await execute(proposals, { settings, now, source, user });
    for (const row of ready.slice(proposals.length)) {
      await recordIssue(`schedule:${row.applicationId}`, { kind: "schedule", candidateId: row.candidateId, applicationId: row.applicationId, name: row.name, reason: `No free slot in the next ${HORIZON_DAYS} days` });
    }
    return { created: results.filter((result) => result.created).length, results };
  };

  /** Automatic mode: schedule everyone who is ready. Does nothing in review mode. */
  const runAutomatic = async ({ now = Date.now(), user = null, background = false } = {}) => {
    const settings = await loadSettings();
    if (settings.mode !== "automatic") return { skipped: "review-mode", created: 0, results: [] };
    // Unconfigured: the background run stays quiet until HR has set scheduling up.
    if (background && (!settings.automationRunsHere || !settings.configured)) return { skipped: settings.configured ? "not-live" : "not-configured", created: 0, results: [] };
    return withLock(() => scheduleReady({ now, source: "automatic", user }));
  };

  // HR may give a date and a time as they read it in the scheduling time zone.
  const asInstant = (settings, entry) => {
    if (!entry?.date && !entry?.time) return entry?.scheduledAt;
    const minutes = minutesOfText(entry.time);
    return isDateKey(entry.date) && minutes !== null ? new Date(instantOf(entry.date, minutes, settings.timeZone)).toISOString() : "";
  };

  /** Review mode (or a one-off approval): create exactly the slots HR approved. */
  const approve = async (body, { now = Date.now(), user = null } = {}) => {
    const slots = Array.isArray(body?.slots) ? body.slots : [];
    if (!slots.length || slots.length > 50 || slots.some((slot) => typeof slot?.applicationId !== "string")) throw invalid("Choose between 1 and 50 proposed interviews to approve");
    const settings = await loadSettings();
    await requireConfigured(settings);
    const entries = slots.map((slot) => ({ applicationId: slot.applicationId, scheduledAt: asInstant(settings, slot) }));
    return withLock(() => execute(entries, { settings, now, source: "approved", user }));
  };

  /** Moves one interview to the next free slot (or a time HR gives) and sends the new details. */
  const reschedule = async (interviewId, body = {}, { now = Date.now(), user = null } = {}) => {
    const settings = await loadSettings();
    return withLock(async () => {
      const [records, state] = await Promise.all([loadRecords(), read("state")]);
      const interview = records.interviews.find((item) => item.id === interviewId);
      if (!interview) throw Object.assign(new Error("The interview was not found"), { code: "NOT_FOUND" });
      if (!ACTIVE_INTERVIEW_STATUSES.includes(interview.status || "Scheduled")) throw invalid("Only a scheduled interview can be rescheduled");
      // The current time stays blocked while looking, so the interview really moves.
      const busy = busyTimes(records.interviews);
      let scheduledAt = asInstant(settings, body);
      if (!scheduledAt && (body.date || body.time)) throw invalid("Enter both a date and a time");
      if (scheduledAt) {
        const problem = slotProblem({ ...settings, scheduledAt, busy: busyTimes(records.interviews.filter((item) => item.id !== interviewId)), now });
        if (problem) throw invalid(problem);
      } else {
        const { starts } = planSlots({ ...settings, count: 1, busy, now, startDate: addDays(localPartsOf(now, settings.timeZone).date, 1) });
        if (!starts.length) throw invalid(`No free slot in the next ${HORIZON_DAYS} days`);
        scheduledAt = new Date(starts[0]).toISOString();
      }
      const rotation = state.rotation || 0;
      const wanted = platformOf(interview) || settings.autoPlatform;
      const pool = poolFor(settings, wanted);
      if (!pool.length) throw invalid(noLink(wanted));
      const link = pool[rotation % pool.length];
      const updated = await store.update("recruitmentInterviews", interviewId, {
        scheduledAt: new Date(Date.parse(scheduledAt)).toISOString(), location: link.url, platform: link.tagged, mode: "Online", durationMinutes: settings.durationMinutes, status: "Rescheduled",
      }, { user });
      await doc("state").set({ rotation: rotation + 1, released: state.released || {} });
      await store.update("recruitmentInterviews", interviewId, { meetingLinkNumber: link.number, meetingLinkLabel: link.label || null }, { internal: true });
      await syncReminders(interviewId);
      const name = records.candidates.get(interview.candidateId)?.name || "Candidate";
      const invitation = await sendInvitation(settings, interviewId, { candidateId: interview.candidateId, name }, { resend: true, user });
      return { interviewId, scheduledAt: updated.scheduledAt, meetingLinkNumber: link.number, invitation };
    });
  };

  const retryInvitation = async (interviewId, { user = null } = {}) => {
    const settings = await loadSettings();
    const interview = await store.get("recruitmentInterviews", interviewId);
    const candidate = await store.get("recruitmentCandidates", interview.candidateId).catch(() => null);
    return sendInvitation(settings, interviewId, { candidateId: interview.candidateId, name: candidate?.name || "Candidate" }, { resend: Boolean(interview.invitation?.outdated), user });
  };

  /** HR's "Schedule again" after a cancelled or missed interview. */
  const release = async (applicationId) => {
    if (typeof applicationId !== "string" || !applicationId) throw invalid("Choose the application");
    await store.get("recruitmentApplications", applicationId);
    const state = await read("state");
    await doc("state").set({ rotation: state.rotation || 0, released: { ...(state.released || {}), [applicationId]: new Date().toISOString() } });
    return { applicationId };
  };

  // ---- Daily reminder ----
  // Once for each HR user on each Sri Lanka calendar day.
  const reminderOf = (user, now) => {
    const date = localPartsOf(now, "Asia/Colombo").date;
    return { date, ref: doc(`reminder_${user.id}_${date}`) };
  };

  /** Whether today's reminder is still to be shown, and which links are ready. Reads only. */
  const dailyReminder = async (user, { now = Date.now() } = {}) => {
    const { date, ref } = reminderOf(user, now);
    if ((await ref.get()).exists) return { show: false, date };
    const settings = await loadSettings();
    return { show: true, date, counts: publicSettings(settings).linkCounts, autoPlatform: settings.autoPlatform, ready: settings.configured };
  };

  /** Records that it is being shown. Only the first caller of the day is told to show it. */
  const markReminderShown = async (user, { now = Date.now() } = {}) => {
    const { date, ref } = reminderOf(user, now);
    try {
      await ref.create({ userId: user.id, date, shownAt: new Date(now).toISOString() });
    } catch (error) {
      if (error.code === 6 || error.code === "already-exists") return { first: false, date };
      throw error;
    }
    return { first: true, date };
  };

  return { dailyReminder, markReminderShown, getSettings, saveSettings, overview, applicationReview, runAutomatic, approve, reschedule, retryInvitation, release, exclusive: withLock };
};
