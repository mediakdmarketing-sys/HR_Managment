// Applicant ranking for a job (PDF §4) and a candidate's communication history (PDF §12).
// Ranking uses real AI scores only: an applicant without a completed analysis is listed as
// "Not analysed" and is not given a rank or a score.
import { recruitmentFirestore } from "./recruitmentFirebaseService.js";
import { statusOf } from "../utils/applicationStatus.js";

const sameTitle = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
const isEmail = (value) => /^[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]{2,}$/.test(String(value || "").trim());

// The AI score for this candidate and job: an analysis made for the job, otherwise the job's
// entry in the candidate's latest completed analysis. Null when there is none.
const scoreFor = (analyses, job) => {
  const completed = analyses
    .filter((item) => item.status === "Completed")
    .sort((a, b) => String(b.analyzedAt || b.updatedAt || b.createdAt || "").localeCompare(String(a.analyzedAt || a.updatedAt || a.createdAt || "")));
  const forJob = completed.find((item) => item.jobId === job.id && typeof item.score === "number");
  if (forJob) return { score: forJob.score, source: "Analysis for this job" };
  for (const item of completed) {
    const match = (item.result?.jobMatches || []).find((entry) => sameTitle(entry.jobTitle, job.title) && typeof entry.matchScore === "number");
    if (match) return { score: match.matchScore, source: "Job match in CV analysis" };
  }
  return null;
};

export const rankApplicantsForJob = async (jobId) => {
  const job = await recruitmentFirestore.get("recruitmentJobs", jobId);
  const [applications, candidates, analyses] = await Promise.all([
    recruitmentFirestore.list("recruitmentApplications", { jobId }),
    recruitmentFirestore.list("recruitmentCandidates", { limit: 1000 }),
    recruitmentFirestore.list("recruitmentAiResults", { limit: 1000 }),
  ]);
  const candidateById = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  const rows = applications
    .map((application) => {
      const candidate = candidateById.get(application.candidateId) || {};
      const own = analyses.filter((item) => item.candidateId === application.candidateId);
      const scored = scoreFor(own, job);
      const latest = own.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))[0];
      return {
        candidateId: application.candidateId,
        applicationId: application.id,
        name: candidate.name || null,
        nameConfirmed: Boolean(candidate.name),
        email: candidate.email || "",
        hasValidEmail: isEmail(candidate.email),
        score: scored ? scored.score : null,
        scoreSource: scored?.source || null,
        analysisStatus: scored ? "Completed" : latest?.status || "Not analysed",
        applicationStatus: statusOf(application),
        interviewEmail: application.interviewEmail
          ? { status: application.interviewEmail.status, sentAt: application.interviewEmail.sentAt || null, respondedAt: application.interviewEmail.respondedAt || null, reason: application.interviewEmail.reason || null }
          : null,
        appliedAt: application.appliedAt || application.createdAt || null,
      };
    })
    .sort((a, b) => {
      if (a.score === null && b.score === null) return String(a.appliedAt || "").localeCompare(String(b.appliedAt || ""));
      if (a.score === null) return 1;
      if (b.score === null) return -1;
      return b.score - a.score || String(a.appliedAt || "").localeCompare(String(b.appliedAt || ""));
    });
  let rank = 0;
  return {
    job: { id: job.id, title: job.title, status: job.status },
    applicants: rows.map((row) => ({ ...row, rank: row.score === null ? null : ++rank })),
  };
};

/**
 * Everything sent to or received from one candidate, newest first: received emails, emails
 * sent from the HRMS (replies, manual, automated, reminders), Bulk Send deliveries, candidate
 * reminders, and automated emails that could not be sent (with the reason). No bodies.
 */
export const candidateCommunications = async (candidateId) => {
  await recruitmentFirestore.get("recruitmentCandidates", candidateId);
  const [received, sent, campaignRows, reminders, applications, events] = await Promise.all([
    recruitmentFirestore.mailbox.receivedForCandidate(candidateId),
    recruitmentFirestore.mailbox.sentForCandidate(candidateId),
    recruitmentFirestore.rawCollection("recruitmentCampaignRecipients").where("candidateId", "==", candidateId).get(),
    recruitmentFirestore.rawCollection("recruitmentReminders").where("candidateId", "==", candidateId).get(),
    recruitmentFirestore.list("recruitmentApplications", { candidateId }),
    recruitmentFirestore.rawCollection("recruitmentEvents").where("candidateId", "==", candidateId).get(),
  ]);
  const campaigns = new Map();
  for (const doc of campaignRows.docs) {
    const campaignId = doc.data().campaignId;
    if (!campaigns.has(campaignId)) {
      const snapshot = await recruitmentFirestore.rawCollection("recruitmentCampaigns").doc(campaignId).get();
      campaigns.set(campaignId, snapshot.exists ? snapshot.data() : {});
    }
  }
  const items = [
    ...received.filter((row) => !row.deletedAt).map((row) => ({
      at: row.receivedAt || row.createdAt, direction: "in", channel: "email", type: "Email received",
      subject: row.subject || "", status: "Received", link: { kind: "received", id: row.id },
    })),
    ...sent.filter((row) => !row.deletedAt).map((row) => ({
      at: row.sentAt || row.createdAt, direction: "out", channel: "email", type: row.emailType || "Email",
      subject: row.subject || "", status: row.deliveryMode === "simulated" ? "Simulated" : row.status, reason: row.error || null,
      link: { kind: "sent", id: row.id },
    })),
    ...campaignRows.docs.flatMap((doc) => {
      const row = doc.data();
      const campaign = campaigns.get(row.campaignId) || {};
      const entries = [];
      for (const [field, channel] of [["emailDelivery", "email"]]) {
        const delivery = row[field];
        if (!delivery) continue;
        entries.push({
          at: delivery.lastAttemptAt || row.createdAt, direction: "out", channel,
          type: campaign.campaignType === "interview_invitation" ? "Interview invitation (bulk)" : `Bulk Send: ${campaign.name || "campaign"}`,
          subject: channel === "email" ? delivery.subject || campaign.subject || "" : "", status: delivery.status, reason: delivery.reason || null,
          campaignId: row.campaignId,
        });
      }
      if (row.respondedAt) entries.push({ at: row.respondedAt, direction: "in", channel: "email", type: "Candidate responded", subject: "", status: "Received", campaignId: row.campaignId });
      return entries;
    }),
    ...reminders.docs.map((doc) => doc.data()).filter((row) => row.audience === "candidate" && !["Pending", "Cancelled"].includes(row.status)).map((row) => ({
      at: row.lastAttemptAt || row.dueAt, direction: "out", channel: row.channel, type: "Interview reminder", subject: "", status: row.status, reason: row.reason || null,
    })),
    ...applications.filter((row) => row.acknowledgement && !["Sent", "Simulated"].includes(row.acknowledgement.status)).map((row) => ({
      at: row.acknowledgement.at || row.acknowledgement.updatedAt, direction: "out", channel: "email", type: "Application acknowledgement",
      subject: "", status: row.acknowledgement.status, reason: row.acknowledgement.reason || null,
    })),
    ...events.docs.map((doc) => doc.data()).filter((row) => row.delivery && !["Sent", "Simulated"].includes(row.status)).map((row) => ({
      at: row.delivery.at || row.updatedAt, direction: "out", channel: "email", type: row.type === "candidate_rejected" ? "Rejection notification" : "Shortlist notification",
      subject: "", status: row.status, reason: row.delivery.reason || null,
    })),
  ];
  return items
    .filter((item) => item.at)
    .sort((a, b) => String(b.at).localeCompare(String(a.at)));
};
