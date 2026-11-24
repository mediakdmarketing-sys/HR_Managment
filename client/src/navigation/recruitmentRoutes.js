export const RECRUITMENT_NAVIGATION = [
  {
    label: "Overview",
    path: "/recruitment/overview",
    page: "dashboard",
  },
  {
    label: "Jobs",
    path: "/recruitment/jobs",
    page: "jobs",
  },
  {
    label: "Candidates",
    path: "/recruitment/candidates",
    page: "candidates",
  },
  {
    label: "Applications",
    path: "/recruitment/applications",
    page: "applications",
  },
  {
    label: "Assessments",
    path: "/recruitment/assessments",
    page: "assessments",
  },
  {
    label: "Interviews",
    children: [
      {
        label: "Schedule Interview",
        path: "/recruitment/schedule-manage/schedule-interview",
        page: "schedule-interview",
      },
      {
        label: "All Interviews",
        path: "/recruitment/schedule-manage/all-interviews",
        page: "all-interviews",
      },
    ],
  },
  {
    label: "Conversations / Messages",
    children: [
      {
        label: "Inbox",
        path: "/recruitment/conversations/mail-inbox",
        page: "mail-inbox",
      },
      {
        label: "Sent Mail",
        path: "/recruitment/conversations/mail-sent",
        page: "mail-sent",
      },
      {
        label: "Mailboxes",
        path: "/recruitment/conversations/mailboxes",
        page: "mailboxes",
      },
      {
        label: "Bulk Send",
        path: "/recruitment/conversations/bulk-send",
        page: "bulk-send",
      },
      {
        label: "Bulk Send History",
        path: "/recruitment/conversations/send-history",
        page: "send-history",
      },
      {
        label: "Email Templates & Automation",
        path: "/recruitment/conversations/email-templates",
        page: "email-templates",
      },
      {
        label: "Chats",
        path: "/recruitment/conversations/chats",
        page: "chats",
      },
    ],
  },
  {
    label: "Hiring Alerts",
    path: "/recruitment/alerts",
    page: "notifications",
  },
];

export const getRecruitmentPage = (pathname) => {
  if (pathname === "/recruitment/dashboard" || pathname === "/recruitment/overview") return "dashboard";
  if (pathname === "/recruitment/notifications" || pathname === "/recruitment/alerts") return "notifications";
  if (pathname === "/recruitment/applications") return "applications";
  if (pathname === "/recruitment/interviews") return "all-interviews";
  if (pathname === "/recruitment/name-review") return "name-review";
  if (pathname === "/recruitment/applicant-ranking") return "applicant-ranking";
  if (pathname === "/recruitment/unassigned") return "unassigned";

  for (const item of RECRUITMENT_NAVIGATION) {
    if (item.path === pathname) return item.page;
    const child = item.children?.find(({ path }) => path === pathname);
    if (child) return child.page;
  }
  if (/^\/recruitment\/jobs\/[^/]+$/.test(pathname)) return "job-details";
  if (/^\/recruitment\/candidates\/[^/]+\/chat$/.test(pathname)) return "candidate-chat";
  if (/^\/recruitment\/candidates\/[^/]+\/profile$/.test(pathname)) return "candidate-profile";
  if (/^\/recruitment\/candidates\/[^/]+\/ai-analysis$/.test(pathname)) return "candidate-ai-analysis";
  if (/^\/recruitment\/candidates\/[^/]+\/cv-review$/.test(pathname)) return "candidate-cv-review";
  if (/^\/recruitment\/candidates\/[^/]+$/.test(pathname)) return "candidate-details";
  if (/^\/recruitment\/resumes\/[^/]+$/.test(pathname)) return "resume-viewer";
  if (/^\/recruitment\/ai-analysis\/resume-upload$/.test(pathname)) return "resume-upload";
  if (/^\/recruitment\/ai-analysis\/ai-results$/.test(pathname)) return "ai-results";
  return null;
};

export const getRecruitmentGroupForPath = (pathname) =>
  RECRUITMENT_NAVIGATION.find((item) =>
    item.children?.some((child) => child.path === pathname),
  )?.label || (pathname.startsWith("/recruitment/candidates/") ? "Candidates" : null);

export const getRecruitmentRecordId = (pathname, page) => {
  const expressions = {
    "job-details": /^\/recruitment\/jobs\/([^/]+)$/,
    "candidate-details": /^\/recruitment\/candidates\/([^/]+)$/,
    "candidate-profile": /^\/recruitment\/candidates\/([^/]+)\/profile$/,
    "candidate-chat": /^\/recruitment\/candidates\/([^/]+)\/chat$/,
    "candidate-ai-analysis": /^\/recruitment\/candidates\/([^/]+)\/ai-analysis$/,
    "candidate-cv-review": /^\/recruitment\/candidates\/([^/]+)\/cv-review$/,
    "resume-viewer": /^\/recruitment\/resumes\/([^/]+)$/,
  };
  const match = pathname.match(expressions[page] || /$a/);
  return match ? decodeURIComponent(match[1]) : null;
};

export const getRecruitmentRecordRoute = (type) => {
  if (type?.includes("assessment")) return "/recruitment/assessments";
  if (type?.includes("interview")) return "/recruitment/schedule-manage/all-interviews";
  if (type?.includes("candidate") || type?.includes("application")) return "/recruitment/candidates";
  if (type?.includes("job")) return "/recruitment/jobs";
  return "/recruitment";
};

// Where "Back" goes when there is no earlier page in this tab (a link opened directly):
// the page's parent. The overview is the top and has no Back.
export const recruitmentBackFallback = (page, recordId = null) => {
  const candidate = recordId ? `/recruitment/candidates/${encodeURIComponent(recordId)}` : "/recruitment/candidates";
  const targets = {
    "job-details": ["/recruitment/jobs", "Jobs"],
    "candidate-details": ["/recruitment/candidates", "Candidates"],
    "candidate-profile": [candidate, "Candidate"],
    "candidate-chat": [candidate, "Candidate"],
    "candidate-ai-analysis": [candidate, "Candidate"],
    "candidate-cv-review": [candidate, "Candidate"],
    "resume-viewer": ["/recruitment/candidates", "Candidates"],
    "resume-upload": ["/recruitment/candidates", "Candidates"],
    "ai-results": ["/recruitment/candidates", "Candidates"],
    "name-review": ["/recruitment/candidates", "Candidates"],
    unassigned: ["/recruitment/candidates", "Candidates"],
    "applicant-ranking": ["/recruitment/applications", "Applications"],
    "schedule-interview": ["/recruitment/schedule-manage/all-interviews", "All Interviews"],
    "all-interviews": ["/recruitment/overview", "Overview"],
  };
  if (page === "dashboard" || page === "overview" || !page) return null;
  const [path, label] = targets[page] || ["/recruitment/overview", "Overview"];
  return { path, label };
};
