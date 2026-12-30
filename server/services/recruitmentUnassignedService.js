// Candidates without a job application ("unassigned"): received by email with a CV that names
// no open job, added by HR without a job, or uploaded as a CV only. They are ordinary
// candidate records with no application; no placeholder job is ever created.
//
// The review status shown to HR is derived from real data, not stored separately:
//   Rejected  - candidate status Rejected
//   Archived  - HR archived the record
//   Assigned  - the candidate now has an application (they leave the unassigned list)
//   CV Processing - an AI analysis is waiting or running
//   Job Suggested - a completed AI analysis suggests one or more open jobs
//   Reviewed  - HR reviewed the record and kept it unassigned
//   Ready for Review - a CV is stored (details extracted or to be entered by HR)
//   Pending Review   - no CV yet
import { recruitmentFirestore } from "./recruitmentFirebaseService.js";
import { extractCvProfile } from "../utils/cvProfile.js";
import { EXTRACTION_MESSAGES } from "../utils/recruitmentResume.js";
import { isAiConfigured } from "../utils/cvReviewerClient.js";
import { groupSkills } from "../utils/cvResultQuality.js";
import { statusOf } from "../utils/applicationStatus.js";

export const UNASSIGNED_STATUSES = ["Pending Review", "Ready for Review", "CV Processing", "Job Suggested", "Reviewed", "Archived", "Rejected"];
const invalid = (message) => Object.assign(new Error(message), { code: "INVALID_PAYLOAD" });
const normalize = (value) => String(value || "").trim().toLowerCase();
const byNewest = (a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || ""));

const loadAll = async () => {
  const [candidates, applications, resumes, analyses, jobs] = await Promise.all([
    recruitmentFirestore.list("recruitmentCandidates", { limit: 1000 }),
    recruitmentFirestore.list("recruitmentApplications", { limit: 1000 }),
    recruitmentFirestore.list("recruitmentResumes", { limit: 1000 }),
    recruitmentFirestore.list("recruitmentAiResults", { limit: 1000 }),
    recruitmentFirestore.list("recruitmentJobs", { limit: 1000 }),
  ]);
  return { candidates, applications, resumes, analyses, jobs };
};

// AI job suggestions mapped to the real open jobs they name (by exact title).
const suggestionsFrom = (analysis, jobs) => {
  if (analysis?.status !== "Completed") return [];
  const open = jobs.filter((job) => job.status === "Open");
  return (analysis.result?.jobMatches || [])
    .map((match) => {
      const job = open.find((item) => normalize(item.title) === normalize(match.jobTitle));
      if (!job) return null;
      return {
        jobId: job.id,
        jobTitle: job.title,
        department: job.department || null,
        matchScore: typeof match.matchScore === "number" ? match.matchScore : null,
        recommendation: match.recommendation || null,
        matchingSkills: Array.isArray(match.matchingSkills) ? match.matchingSkills.slice(0, 20) : [],
        missingSkills: Array.isArray(match.missingSkills) ? match.missingSkills.slice(0, 20) : [],
        explanation: match.summary || null,
      };
    })
    .filter(Boolean)
    .sort((a, b) => (b.matchScore ?? -1) - (a.matchScore ?? -1));
};

const reviewStatus = ({ candidate, hasCv, analysis, suggestions }) => {
  if (normalize(candidate.status) === "rejected") return "Rejected";
  if (candidate.intakeReview?.archivedAt) return "Archived";
  // Waiting analyses only count as processing when an AI provider can actually run them.
  if (analysis && ["Pending", "Processing"].includes(analysis.status) && isAiConfigured()) return "CV Processing";
  if (suggestions.length) return "Job Suggested";
  if (candidate.intakeReview?.keptUnassignedAt) return "Reviewed";
  return hasCv ? "Ready for Review" : "Pending Review";
};

const summarize = (candidate, data) => {
  const resumes = data.resumes.filter((row) => row.candidateId === candidate.id).sort(byNewest);
  const latestResume = resumes.find((row) => row.id === candidate.resumeId) || resumes[0] || null;
  const analysis = data.analyses.filter((row) => row.candidateId === candidate.id).sort(byNewest)[0] || null;
  const suggestions = suggestionsFrom(analysis, data.jobs);
  return {
    candidateId: candidate.id,
    name: candidate.name || null,
    nameSource: candidate.nameSource || null,
    email: candidate.email || "",
    phone: candidate.phone || "",
    source: candidate.source || "Manual",
    receivedAt: candidate.createdAt || null,
    status: reviewStatus({ candidate, hasCv: Boolean(latestResume), analysis, suggestions }),
    hasCv: Boolean(latestResume),
    cvExtraction: latestResume ? latestResume.extractionStatus || "completed" : null,
    aiStatus: analysis ? (analysis.status === "Pending" && !isAiConfigured() ? "Waiting for AI key" : analysis.status) : null,
    suggestedJobs: suggestions.slice(0, 3).map(({ jobId, jobTitle, matchScore }) => ({ jobId, jobTitle, matchScore })),
    skills: Array.isArray(candidate.skills) ? candidate.skills.slice(0, 8) : String(candidate.skills || "").split(/,\s*/).filter(Boolean).slice(0, 8),
    reviewedAt: candidate.intakeReview?.keptUnassignedAt || null,
    archivedAt: candidate.intakeReview?.archivedAt || null,
    _text: [candidate.name, candidate.email, candidate.phone, candidate.skills, candidate.summary, latestResume?.extractedText?.slice(0, 50_000)].flat().join("\n").toLowerCase(),
  };
};

/**
 * Candidates with no application. Filters: q (name, email, phone, skills or CV text), source,
 * status, from/to (received date, ISO dates). Archived and rejected candidates are only
 * listed when that status is asked for.
 */
export const listUnassignedCandidates = async ({ q = "", source = "", status = "", from = "", to = "" } = {}) => {
  const data = await loadAll();
  const withApplication = new Set(data.applications.map((row) => row.candidateId));
  const term = normalize(q);
  return data.candidates
    .filter((candidate) => !withApplication.has(candidate.id))
    .map((candidate) => summarize(candidate, data))
    .filter((row) => (status ? row.status === status : !["Archived", "Rejected"].includes(row.status)))
    .filter((row) => !source || normalize(row.source) === normalize(source))
    .filter((row) => !from || String(row.receivedAt || "") >= from)
    .filter((row) => !to || String(row.receivedAt || "").slice(0, 10) <= to)
    .filter((row) => !term || row._text.includes(term))
    .sort((a, b) => String(b.receivedAt || "").localeCompare(String(a.receivedAt || "")))
    .map(({ _text, ...row }) => row);
};

const PROFILE_FIELDS = ["name", "email", "phone", "location", "summary", "skills", "technicalSkills", "experience", "jobTitles", "education", "qualifications", "certifications", "yearsOfExperience"];

// Values from a completed AI analysis, in the same shape as the rule-based fields.
const aiFields = (analysis) => {
  const result = analysis?.status === "Completed" ? analysis.result || {} : null;
  if (!result) return null;
  const list = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === "string" && item.trim()) : []);
  return {
    name: result.candidateProfile?.name || null,
    email: result.candidateProfile?.email || null,
    phone: result.candidateProfile?.phone || null,
    location: result.candidateProfile?.location || null,
    summary: result.overallSummary || null,
    skills: groupSkills(result.skills).soft,
    // Grouping also reads analyses stored before languages were separated; spoken ones are left out.
    technicalSkills: (() => { const groups = groupSkills(result.skills); return [...new Set([...groups.programmingLanguages, ...groups.technical, ...groups.tools])]; })(),
    experience: result.experience?.summary || null,
    jobTitles: list(result.experience?.roles),
    education: list(result.education?.degrees).join("\n") || null,
    qualifications: list(result.education?.degrees),
    certifications: list(result.skills?.certifications),
    yearsOfExperience: typeof result.experience?.totalYears === "number" ? result.experience.totalYears : null,
  };
};

/**
 * Everything HR needs to review a candidate's CV details: the saved (HR) values, what the CV
 * text states (rule-based), what a completed AI analysis found, the CV itself, AI job
 * suggestions and the candidate's applications. Nothing here is saved.
 */
export const candidateCvReview = async (candidateId) => {
  const candidate = await recruitmentFirestore.get("recruitmentCandidates", candidateId);
  const data = await loadAll();
  const resumes = data.resumes.filter((row) => row.candidateId === candidate.id).sort(byNewest);
  const resume = resumes.find((row) => row.id === candidate.resumeId) || resumes[0] || null;
  const analysis = data.analyses.filter((row) => row.candidateId === candidate.id).sort(byNewest)[0] || null;
  const extracted = resume?.extractedText ? extractCvProfile(resume.extractedText) : null;
  const jobTitle = new Map(data.jobs.map((job) => [job.id, job]));
  const extractionStatus = resume ? resume.extractionStatus || "completed" : null;
  return {
    candidate: {
      id: candidate.id,
      ...Object.fromEntries(PROFILE_FIELDS.map((field) => [field, candidate[field] ?? null])),
      nameSource: candidate.nameSource || null,
      status: candidate.status || "New",
      source: candidate.source || "Manual",
      receivedAt: candidate.createdAt || null,
      reviewedAt: candidate.profileReview?.reviewedAt || null,
      reviewedBy: candidate.profileReview?.reviewedBy || null,
      intakeReview: candidate.intakeReview || null,
    },
    cv: resume ? {
      resumeId: resume.id,
      attachmentId: resume.attachmentId || null,
      uploadedAt: resume.createdAt || null,
      extractionStatus,
      extractionMessage: EXTRACTION_MESSAGES[extractionStatus] || null,
      count: resumes.length,
    } : null,
    extracted: extracted ? { ...extracted.fields, name: extracted.fields.fullName } : null,
    extractedFound: extracted?.found || [],
    ai: {
      status: analysis ? (analysis.status === "Pending" && !isAiConfigured() ? "Waiting for AI key" : analysis.status) : null,
      configured: isAiConfigured(),
      error: analysis?.status === "Failed" ? analysis.errorMessage || null : null,
      fields: aiFields(analysis),
      suggestions: suggestionsFrom(analysis, data.jobs),
    },
    applications: data.applications.filter((row) => row.candidateId === candidate.id).map((row) => ({
      applicationId: row.id, jobId: row.jobId, jobTitle: jobTitle.get(row.jobId)?.title || null, status: statusOf(row),
    })),
    openJobs: data.jobs.filter((job) => job.status === "Open").map((job) => ({ id: job.id, title: job.title, department: job.department || null, description: String(job.description || "").slice(0, 600), requirements: String(job.requirements || "").slice(0, 600) })),
  };
};

const text = (value, max) => (value === null || value === undefined ? null : String(value).replace(/\r\n/g, "\n").trim().slice(0, max) || null);
const list = (value, maxItems = 40) => {
  const items = Array.isArray(value) ? value : String(value || "").split(/\n|,/);
  return [...new Set(items.map((item) => String(item).trim().slice(0, 80)).filter(Boolean))].slice(0, maxItems);
};

/**
 * Saves the details HR confirmed on the review screen. Only the fields sent are changed; the
 * name becomes HR-verified. Automatic extraction and AI never overwrite these afterwards.
 */
export const saveCandidateProfileReview = async (candidateId, payload = {}, { user } = {}) => {
  const current = await recruitmentFirestore.get("recruitmentCandidates", candidateId);
  const changes = {};
  if (payload.name !== undefined) changes.name = payload.name;
  if (payload.email !== undefined) {
    const email = String(payload.email || "").trim().toLowerCase();
    if (email && !/^[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]{2,}$/.test(email)) throw invalid("Enter a valid email address");
    changes.email = email;
  }
  if (payload.phone !== undefined) {
    const phone = text(payload.phone, 40) || "";
    if (phone && phone.replace(/\D/g, "").length < 7) throw invalid("Enter a valid phone number");
    changes.phone = phone;
  }
  for (const [field, max] of [["location", 200], ["summary", 2000], ["experience", 5000], ["education", 3000]]) {
    if (payload[field] !== undefined) changes[field] = text(payload[field], max) || "";
  }
  for (const field of ["skills", "technicalSkills", "jobTitles", "qualifications", "certifications"]) {
    if (payload[field] !== undefined) changes[field] = list(payload[field]);
  }
  if (payload.yearsOfExperience !== undefined) {
    const years = payload.yearsOfExperience === null || payload.yearsOfExperience === "" ? null : Number(payload.yearsOfExperience);
    if (years !== null && !(Number.isFinite(years) && years >= 0 && years <= 60)) throw invalid("Years of experience must be between 0 and 60");
    changes.yearsOfExperience = years;
  }
  if (!Object.keys(changes).length) throw invalid("Nothing to save");
  if (changes.name !== undefined && changes.name === (current.name || "") && current.nameSource === "hr_verified") delete changes.name;
  if (Object.keys(changes).length) await recruitmentFirestore.update("recruitmentCandidates", candidateId, changes, { user });
  await recruitmentFirestore.update("recruitmentCandidates", candidateId, {
    profileReview: { reviewedAt: new Date().toISOString(), reviewedBy: user?.name || user?.uid || "HR", fields: Object.keys(changes) },
  }, { internal: true });
  return candidateCvReview(candidateId);
};

/**
 * Creates the candidate's application for an open job chosen by HR. Never replaces another
 * application; the same job twice is refused. The candidate's newest CV that is not yet
 * linked to an application is linked to this one (CVs sent for another job stay there).
 */
export const assignCandidateToJob = async (candidateId, jobId, { user } = {}) => {
  if (typeof jobId !== "string" || !jobId) throw invalid("Choose a job");
  const candidate = await recruitmentFirestore.get("recruitmentCandidates", candidateId);
  const job = await recruitmentFirestore.get("recruitmentJobs", jobId);
  if (job.status !== "Open") throw invalid("This job is closed; only open jobs can be assigned");
  const existing = await recruitmentFirestore.list("recruitmentApplications", { candidateId });
  if (!existing.length && normalize(candidate.status) === "rejected") throw invalid("This candidate is rejected; undo the rejection before assigning a job");
  if (existing.some((row) => row.jobId === jobId)) {
    throw Object.assign(new Error("This candidate already has an application for this job"), { code: "DUPLICATE_RECORD" });
  }
  let application;
  try {
    application = await recruitmentFirestore.create("recruitmentApplications", {
      candidateId, jobId, status: "Pending", source: "HR assignment", appliedAt: candidate.createdAt || new Date().toISOString(),
    });
  } catch (error) {
    if (error.code === "DUPLICATE_RECORD") throw Object.assign(new Error("This candidate already has an application for this job"), { code: "DUPLICATE_RECORD" });
    throw error;
  }
  const resumes = (await recruitmentFirestore.list("recruitmentResumes", { candidateId })).sort(byNewest);
  const unlinked = resumes.find((row) => row.id === candidate.resumeId && !row.applicationId) || resumes.find((row) => !row.applicationId);
  if (unlinked) await recruitmentFirestore.update("recruitmentResumes", unlinked.id, { applicationId: application.id, jobId });
  // An intake email that was waiting for a job is now processed.
  const emails = await recruitmentFirestore.list("recruitmentEmailReplies", { candidateId });
  for (const email of emails.filter((row) => row.processingStatus === "Needs Review" && !row.applicationId && !row.deletedAt)) {
    await recruitmentFirestore.update("recruitmentEmailReplies", email.id, {
      applicationId: application.id, processingStatus: "Processed", processingNote: `Assigned to ${job.title} by ${user?.name || "HR"}`,
    }, { internal: true });
  }
  await recruitmentFirestore.update("recruitmentCandidates", candidateId, {
    intakeReview: { ...(candidate.intakeReview || {}), assignedAt: new Date().toISOString(), assignedBy: user?.name || user?.uid || "HR", assignedJobId: jobId, archivedAt: null },
  }, { internal: true });
  return { application, job: { id: job.id, title: job.title }, cvLinked: Boolean(unlinked) };
};

/**
 * HR decisions for an unassigned candidate: keep unassigned (reviewed), archive / unarchive,
 * or reject (the candidate's status becomes Rejected, as on the Candidates page).
 */
export const setUnassignedDecision = async (candidateId, action, { user } = {}) => {
  const candidate = await recruitmentFirestore.get("recruitmentCandidates", candidateId);
  const by = user?.name || user?.uid || "HR";
  const now = new Date().toISOString();
  const review = candidate.intakeReview || {};
  if (action === "keep_unassigned") {
    await recruitmentFirestore.update("recruitmentCandidates", candidateId, { intakeReview: { ...review, keptUnassignedAt: now, keptUnassignedBy: by, archivedAt: null } }, { internal: true });
  } else if (action === "archive") {
    await recruitmentFirestore.update("recruitmentCandidates", candidateId, { intakeReview: { ...review, archivedAt: now, archivedBy: by } }, { internal: true });
  } else if (action === "unarchive") {
    await recruitmentFirestore.update("recruitmentCandidates", candidateId, { intakeReview: { ...review, archivedAt: null, archivedBy: null } }, { internal: true });
  } else if (action === "reject" || action === "reopen") {
    // The candidate record carries a decision only while there is no application. With
    // applications, HR's status on each application is the decision.
    const applications = await recruitmentFirestore.list("recruitmentApplications", { candidateId });
    if (applications.length) throw invalid("This candidate has a job application. Set the status on the application instead.");
    await recruitmentFirestore.update("recruitmentCandidates", candidateId, { status: action === "reject" ? "Rejected" : "New" }, { user });
  } else {
    throw invalid("Unknown action");
  }
  return candidateCvReview(candidateId);
};
