// Firestore collections each Recruitment page loads. A page that shows a count or list of
// related records must load that collection too (e.g. Jobs shows applications per job).
export const RECRUITMENT_PAGE_TABLES = {
  dashboard: ["recruitmentJobs", "recruitmentCandidates", "recruitmentApplications", "recruitmentInterviews", "recruitmentNotifications", "recruitmentAiResults"],
  overview: ["recruitmentJobs", "recruitmentCandidates", "recruitmentApplications", "recruitmentInterviews", "recruitmentNotifications", "recruitmentAiResults"],
  jobs: ["recruitmentJobs", "recruitmentApplications"],
  "job-details": ["recruitmentJobs", "recruitmentApplications", "recruitmentCandidates", "recruitmentAiResults"],
  candidates: ["recruitmentCandidates", "recruitmentApplications", "recruitmentJobs", "recruitmentAiResults"],
  "candidate-details": ["recruitmentCandidates", "recruitmentApplications", "recruitmentJobs", "recruitmentAiResults"],
  "candidate-profile": ["recruitmentCandidates", "recruitmentApplications", "recruitmentJobs"],
  "candidate-ai-analysis": ["recruitmentCandidates"],
  "name-review": [],
  // The ranking page loads its jobs and ranking itself.
  "applicant-ranking": [],
  // Unassigned candidates and CV review load their own data.
  unassigned: [],
  "candidate-cv-review": [],
  // AI results give each applicant's match score for the job applied for.
  applications: ["recruitmentApplications", "recruitmentCandidates", "recruitmentJobs", "recruitmentAiResults"],
  "candidate-chat": ["recruitmentCandidates", "recruitmentMessages"],
  "resume-viewer": [],
  "resume-upload": ["recruitmentCandidates", "recruitmentJobs"],
  "ai-results": ["recruitmentAiResults"],
  chats: ["recruitmentMessages", "recruitmentCandidates"],
  // Bulk Send, its history and the templates page load their own data via the campaign APIs.
  "bulk-send": ["recruitmentJobs"],
  "send-history": [],
  "email-templates": [],
  // The assessment pages load their own data.
  assessments: [],
  // The mailbox loads its own data through the /mail API.
  "mail-inbox": [],
  "mail-sent": [],
  // The scheduler loads eligible candidates (with their applications) itself.
  "schedule-interview": [],
  "all-interviews": ["recruitmentInterviews", "recruitmentCandidates", "recruitmentJobs"],
  notifications: ["recruitmentNotifications"],
  alerts: ["recruitmentNotifications"],
};

export const tablesForRecruitmentPage = (page) => RECRUITMENT_PAGE_TABLES[page] || [];

// Number of applications for one job: the same rule Applications Management uses
// (an application belongs to the job whose id is its jobId).
export const countApplicationsForJob = (applications, jobId) =>
  (Array.isArray(applications) ? applications : []).filter((application) => application?.jobId === jobId).length;
