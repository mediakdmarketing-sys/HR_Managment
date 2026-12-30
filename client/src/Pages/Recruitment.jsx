import { useEffect, useRef, useState } from "react";
import PageHeader from "../components/ui/PageHeader";
import BackButton from "../components/ui/BackButton";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { Upload } from "lucide-react";
import UserLayout from "../layouts/UserLayout";
import {
  getRecruitmentPage,
  getRecruitmentRecordId,
} from "../navigation/recruitmentRoutes";
import { countApplicationsForJob, tablesForRecruitmentPage } from "../navigation/recruitmentPageData";
import {
  getRecruitmentStatus,
  getRecruitmentRows,
  createRecruitmentRow,
  updateRecruitmentRow,
  deleteRecruitmentRow,
  uploadRecruitmentFile,
  getRecruitmentAttachmentUrl,
  getAttachmentPreview,
  screenRecruitmentResume,
  streamRecruitmentRows,
  sendApplicationAcknowledgement,
  sendInterviewInvitation,
} from "../api/recruitmentApi";
import RecruitmentNotifications from "../components/RecruitmentNotifications";
import RecruitmentEmailTemplates from "../components/RecruitmentEmailTemplates";
import Mailboxes from "../components/Mailboxes";
import AcknowledgementQuestions from "../components/AcknowledgementQuestions";
import BulkSendCampaign from "../components/BulkSendCampaign";
import BulkSendHistory from "../components/BulkSendHistory";
import JobDashboard from "../components/JobDashboard";
import AIAnalysisDisplay from "../components/AIAnalysisDisplay";
import RecruitmentMailInbox from "../components/RecruitmentMailInbox";
import CandidateResumes from "../components/CandidateResumes";
import CandidateNameReview from "../components/CandidateNameReview";
import Assessments from "../components/assessments/Assessments";
import ReminderSettings from "../components/ReminderSettings";
import WhatsappConsent from "../components/WhatsappConsent";
import ApplicantRanking from "../components/ApplicantRanking";
import CandidateCommunications from "../components/CandidateCommunications";
import AddCandidateForm from "../components/AddCandidateForm";
import BulkCandidateImport from "../components/BulkCandidateImport";
import CandidateCvReview from "../components/CandidateCvReview";
import CandidateCvUpload from "../components/CandidateCvUpload";
import UnassignedCandidates from "../components/UnassignedCandidates";
import CandidateChat from "../components/CandidateChat";
import ApplicationsBoard from "../components/ApplicationsBoard";
import { CollapseGroup } from "../components/ui/Collapsible";
import JobsBoard from "../components/JobsBoard";
import CandidateEditModal from "../components/CandidateEditModal";
import { toast } from "../utils/toast";
import { confirmAction } from "../utils/confirm";
import { errorMessage } from "../utils/friendlyMessage";
import { decideApplication } from "../utils/applicationDecision";
import { APPLICATION_STATUSES, statusOf, statusOptions } from "../utils/applicationStatus";
import StatusSelect from "../components/ui/StatusSelect";
import CandidatesBoard from "../components/CandidatesBoard";
import CandidateOverview from "../components/CandidateOverview";
import CandidateProfile from "../components/CandidateProfile";
import Drawer from "../components/ui/Drawer";
import { describeChatEntry, orderChat } from "../utils/candidateChat";
import AllInterviews from "../components/AllInterviews";
import RecruitmentBackButton from "../components/RecruitmentBackButton";
import ScheduleInterviews from "../components/ScheduleInterviews";
import PagedList from "../components/ui/PagedList";
import { Loading } from "../components/ui/Loader";
import { formatDate } from "../utils/userTime.js";

const field = (label, value, onChange, type = "text", placeholder = "") => (
  <label className="block">
    <span className="mb-1 block text-xs font-semibold text-slate-500">{label}</span>
    <input type={type} value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value)}
      className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-teal-500" />
  </label>
);

const Card = ({ title, children, action }) => (
  <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/70">
    <div className="mb-4 flex items-center justify-between gap-3">
      <h2 className="text-base font-bold text-slate-800">{title}</h2>{action}
    </div>
    {children}
  </section>
);

// One line under each page title.
const PAGE_DESCRIPTIONS = {
  dashboard: "Jobs, applications and interviews at a glance.",
  overview: "Jobs, applications and interviews at a glance.",
  jobs: "Open positions and their applicants.",
  "job-details": "One position, its requirements and its applicants.",
  candidates: "Everyone who has applied or been added.",
  "candidate-details": "One candidate's record.",
  "candidate-profile": "One candidate's profile.",
  "candidate-ai-analysis": "The AI summary of this candidate's CV.",
  "name-review": "Confirm names that could not be read with certainty.",
  "applicant-ranking": "Compare applicants and send interview invitations.",
  unassigned: "Candidates who are not yet linked to a job.",
  "candidate-cv-review": "Check the details read from the CV.",
  "candidate-chat": "Messages with this candidate.",
  "resume-viewer": "The candidate's CV.",
  "resume-upload": "Add CVs for review.",
  "ai-results": "Results of AI CV reviews.",
  applications: "Each application and the stage it is at.",
  assessments: "Questionnaires sent to candidates and their answers.",
  chats: "Conversations with candidates.",
  "bulk-send": "Send one message to several candidates.",
  "send-history": "Bulk messages already sent.",
  "email-templates": "Automated emails and their wording.",
  "mail-inbox": "Email received by the recruitment mailbox.",
  "mail-sent": "Email sent from the recruitment mailbox.",
  mailboxes: "The mailboxes recruitment uses.",
  "schedule-interview": "Arrange a new interview.",
  "all-interviews": "Upcoming and past interviews.",
  notifications: "New applications and replies that need attention.",
  alerts: "New applications and replies that need attention.",
};

const Recruitment = () => {
  const location = useLocation();
  const active = getRecruitmentPage(location.pathname) || "jobs";
  const recordId = getRecruitmentRecordId(location.pathname, active);
  const pageTitle = {
    dashboard: "Overview",
    overview: "Overview",
    jobs: "Jobs",
    "job-details": "Job Details",
    candidates: "Candidates",
    "candidate-details": "Candidate Details",
    "candidate-profile": "Candidate Profile",
    "candidate-ai-analysis": "Candidate AI Analysis",
    "name-review": "Candidate Names to Review",
    "applicant-ranking": "Applicant Ranking",
    unassigned: "Unassigned Candidates",
    "candidate-cv-review": "Review CV Details",
    "candidate-chat": "Candidate Chat",
    "resume-viewer": "Resume Viewer",
    "resume-upload": "Resume Upload",
    "ai-results": "AI Results",
    applications: "Applications",
    assessments: "Candidate Assessments",
    chats: "Chats",
    "bulk-send": "Bulk Send",
    "send-history": "Bulk Send History",
    "email-templates": "Email Templates & Automation",
    "mail-inbox": "Inbox",
    "mail-sent": "Sent Mail",
    mailboxes: "Mailboxes",
    "schedule-interview": "Schedule Interview",
    "all-interviews": "All Interviews",
    notifications: "Hiring Alerts",
    alerts: "Hiring Alerts",
  }[active] || "Recruitment";
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [rows, setRows] = useState({});
  const loadRequestId = useRef(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [resumeText, setResumeText] = useState("");
  const [jobRole, setJobRole] = useState("");
  const [aiResult, setAiResult] = useState(null);
  const [resumeVersion, setResumeVersion] = useState(0);
  // Searches and filters live in the address, so Back (and reload) brings them back.
  const [searchParams, setSearchParams] = useSearchParams();
  const setParam = (name, value, empty = "") => {
    const next = new URLSearchParams(searchParams);
    if (value && value !== empty) next.set(name, value); else next.delete(name);
    setSearchParams(next, { replace: true });
  };
  const jobSearch = searchParams.get("q") || "";
  const setJobSearch = (value) => setParam("q", value);
  const candidateSearch = searchParams.get("q") || "";
  const setCandidateSearch = (value) => setParam("q", value);
  const candidateStatusFilter = searchParams.get("status") || "all";
  const setCandidateStatusFilter = (value) => setParam("status", value, "all");
  const candidateJobFilter = searchParams.get("job") || "all";
  const setCandidateJobFilter = (value) => setParam("job", value, "all");
  const candidateSort = searchParams.get("sort") || "newest";
  const setCandidateSort = (value) => setParam("sort", value, "newest");
  const [selectedCandidateId, setSelectedCandidateId] = useState("");
  const [selectedJobId, setSelectedJobId] = useState("");
  const [applicationStatus, setApplicationStatus] = useState("Pending");
  const [attachment, setAttachment] = useState(null);
  const [editingCandidate, setEditingCandidate] = useState(null);
  const [drawer, setDrawer] = useState(null);
  const [notice, setNotice] = useState("");

  // quiet: refresh the data without clearing the page (keeps forms and their messages).
  const load = async (options) => {
    const quiet = options?.quiet === true;
    const requestId = ++loadRequestId.current;
    setError("");
    setLoadError("");
    if (!quiet) {
      setLoading(true);
      setRows({});
    }
    try {
      const statusResponse = await getRecruitmentStatus();
      const statusData = statusResponse.data?.data;
      if (
        statusResponse.data?.success !== true ||
        !statusData ||
        typeof statusData.firebase !== "boolean"
      ) {
        throw new Error("Recruitment status response was invalid.");
      }
      if (requestId !== loadRequestId.current) return;
      setStatus(statusData);
      if (!statusData.firebase) return;
      const tables = tablesForRecruitmentPage(active);
      const entries = await Promise.all(tables.map(async (table) => {
        const response = await getRecruitmentRows(table);
        const data = response.data?.data;
        if (response.data?.success !== true || !Array.isArray(data)) {
          throw new Error(`Recruitment data response for ${table} was invalid.`);
        }
        return [table, data];
      }));
      if (requestId !== loadRequestId.current) return;
      setRows(Object.fromEntries(entries));
    } catch (requestError) {
      if (requestId === loadRequestId.current) {
        setLoadError(requestError.response?.data?.message || requestError.message || "Unable to load recruitment data.");
      }
    } finally {
      if (requestId === loadRequestId.current) setLoading(false);
    }
  };

  /* eslint-disable react-hooks/set-state-in-effect, react-hooks/exhaustive-deps */
  useEffect(() => {
    load();
    return () => { loadRequestId.current += 1; };
  }, [active, recordId]);
  /* eslint-enable react-hooks/set-state-in-effect, react-hooks/exhaustive-deps */

  useEffect(() => {
    if (active !== "chats" && active !== "candidate-chat") return undefined;
    let stop = () => {};
    let disposed = false;
    streamRecruitmentRows(
      "recruitmentMessages",
      (messages) => setRows((current) => ({ ...current, recruitmentMessages: messages })),
      (message) => setError(message),
      recordId ? { candidateId: recordId } : {},
    )
      .then((stopStream) => {
        if (disposed) stopStream();
        else stop = stopStream;
      })
      .catch((streamError) => {
        if (!disposed) setError(errorMessage(streamError, "Live updates are unavailable. Refresh the page to see new messages."));
      });
    return () => {
      disposed = true;
      stop();
    };
  }, [active, recordId]);

  useEffect(() => {
    if (active !== "resume-viewer" || !recordId) return undefined;
    let activeRequest = true;
    // PDFs come back as a short-lived inline link; Word and text CVs as extracted plain text.
    getAttachmentPreview(recordId)
      .then((response) => {
        const preview = response.data?.data;
        if (response.data?.success !== true || !preview || (preview.kind === "pdf" ? !preview.url : typeof preview.text !== "string")) {
          throw new Error("Resume preview response was invalid.");
        }
        if (activeRequest) {
          setAttachment({
            id: recordId,
            kind: preview.kind,
            url: preview.url || null,
            text: preview.text ?? null,
            truncated: Boolean(preview.truncated),
            fileName: preview.fileName || "Candidate resume",
          });
        }
      })
      .catch((requestError) => {
        if (activeRequest) {
          setAttachment({
            id: recordId,
            error: requestError.response?.data?.message || "Resume preview is unavailable.",
          });
        }
      });
    return () => { activeRequest = false; };
  }, [active, recordId]);

  const run = async (operation) => {
    setBusy(true); setError(""); setNotice("");
    try { await operation(); await load(); }
    catch (requestError) { setError(errorMessage(requestError, "That could not be done. Please try again.")); }
    finally { setBusy(false); }
  };

  const downloadCurrentResume = async () => {
    const opened = window.open("", "_blank");
    if (opened) opened.opener = null;
    try {
      const response = await getRecruitmentAttachmentUrl(recordId, "download");
      if (opened) opened.location.href = response.data.data.url;
      else window.location.assign(response.data.data.url);
    } catch (requestError) {
      opened?.close();
      setError(requestError.response?.data?.message || "The CV could not be downloaded.");
    }
  };

  const acknowledgeApplication = (application) => run(async () => {
    if (!(await confirmAction("This emails a real person.", { title: "Send the application acknowledgement email to this candidate?", confirmLabel: "Send email" }))) return;
    const response = await sendApplicationAcknowledgement(application.id);
    const result = response.data.data;
    setNotice(result.status === "Sent" ? "Acknowledgement sent." : result.reason || `Acknowledgement: ${result.status}`);
  });

  const inviteToInterview = (interview, resend) => run(async () => {
    if (!(await confirmAction("This emails a real person.", { title: `${resend ? "Resend" : "Send"} the interview invitation email?`, confirmLabel: resend ? "Resend" : "Send email" }))) return;
    const response = await sendInterviewInvitation(interview.id, { resend });
    const result = response.data.data;
    setNotice(result.status === "Sent" ? "Invitation sent." : result.reason || `Invitation: ${result.status}`);
  });

  const createJob = async (draft) => {
    await createRecruitmentRow("recruitmentJobs", { title: draft.title.trim(), description: draft.description, requirements: draft.requirements, status: "Open", department: draft.department || "" });
    toast.success(`Job "${draft.title.trim()}" created`);
    await load({ quiet: true });
  };

  // Edit a job; closing one asks first. Resolves false when HR backs out.
  const saveJob = async (job, edited) => {
    const closing = edited.status === "Closed" && (job.status || "Open") !== "Closed";
    if (closing && !(await confirmAction("New application emails are no longer matched to a closed job and AI analysis stops suggesting it. Existing applications are kept.", { title: `Close "${job.title}"?`, confirmLabel: "Close job" }))) return false;
    await updateRecruitmentRow("recruitmentJobs", job.id, { title: edited.title, description: edited.description, requirements: edited.requirements, status: edited.status, ...(edited.department ? { department: edited.department } : {}) });
    toast.success(`Job "${edited.title}" saved`);
    await load({ quiet: true });
    return true;
  };

  // HR's decision on one application, picked from a list: confirmed, saved, then read again so
  // every view shows the stored value (also after a refused or conflicting save).
  const changeStatus = async (application, status, who, jobTitle) => {
    setError("");
    const outcome = await decideApplication({ application, status, who, jobTitle });
    if (outcome !== "cancelled") await load({ quiet: true });
  };

  const saveCandidate = async (draft) => {
    await updateRecruitmentRow("recruitmentCandidates", editingCandidate.id, draft);
    await load({ quiet: true });
  };

  const deleteJob = async (job) => {
    if (await confirmAction("This action cannot be undone.", { title: `Delete job "${job.title}"?`, confirmLabel: "Delete job", tone: "danger" })) {
      run(() => deleteRecruitmentRow("recruitmentJobs", job.id));
    }
  };


  const createApplication = () => run(async () => {
    await createRecruitmentRow("recruitmentApplications", {
      candidateId: selectedCandidateId,
      jobId: selectedJobId,
      status: applicationStatus,
    });
    setSelectedCandidateId(""); setSelectedJobId(""); setDrawer(null);
  });

  const screenResume = async () => {
    setBusy(true); setError("");
    try {
      const response = await screenRecruitmentResume({
        resumeText,
        jobRole: rows.recruitmentJobs?.find((job) => job.id === selectedJobId)?.title || jobRole,
        candidateId: selectedCandidateId || null,
        jobId: selectedJobId || null,
      });
      setAiResult(response.data.data);
      await load();
    } catch (requestError) { setError(requestError.response?.data?.message || "AI screening unavailable."); }
    finally { setBusy(false); }
  };

  const uploadResume = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(true); setError("");
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const response = await uploadRecruitmentFile({
          fileName: file.name,
          contentType: file.type,
          candidateId: selectedCandidateId || null,
          base64: String(reader.result).split(",")[1],
        });
        if (selectedCandidateId) {
          await updateRecruitmentRow("recruitmentCandidates", selectedCandidateId, {
            resumeAttachmentId: response.data.data.id,
          });
        }
        if (response.data.data.extractedText) setResumeText(response.data.data.extractedText);
        await load();
      } catch (requestError) { setError(requestError.response?.data?.message || "Resume upload failed."); }
      finally { setBusy(false); }
    };
    reader.onerror = () => {
      setError("Resume file could not be read.");
      setBusy(false);
    };
    reader.readAsDataURL(file);
  };

  const applicantOptions = (rows.recruitmentCandidates || []).map((applicant) => (
    <option key={applicant.id} value={applicant.id}>{applicant.name || applicant.email || applicant.id}</option>
  ));
  const jobOptions = (rows.recruitmentJobs || []).map((job) => (
    <option key={job.id} value={job.id}>{job.title || job.id}</option>
  ));
  const currentJob = rows.recruitmentJobs?.find((job) => job.id === recordId);
  const currentCandidate = rows.recruitmentCandidates?.find((candidate) => candidate.id === recordId);
  const currentAttachment = attachment?.id === recordId ? attachment : null;

  const unavailable = (name) => (
    <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
      <strong>{name}</strong> is not configured. This module will not simulate success.
    </div>
  );

  return (
    <UserLayout>
      <div className="space-y-6">
        {active === "dashboard" || active === "overview" ? <BackButton /> : <RecruitmentBackButton page={active} recordId={recordId} />}
        <PageHeader title={pageTitle} description={PAGE_DESCRIPTIONS[active]} />
        {error && <div role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</div>}
        {loadError && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-red-50 p-4 text-sm text-red-700">
            <span>{loadError}</span>
            <button type="button" disabled={loading} onClick={load} className="rounded-lg border border-red-300 px-3 py-1.5 font-semibold disabled:opacity-50">
              Retry loading
            </button>
          </div>
        )}
        {notice && <div role="status" className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</div>}
        {loading && <Loading variant="centre" label={`Loading ${pageTitle.toLowerCase()} data…`} />}
        {!loading && !loadError && status && !status.firebase && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
            <strong>Recruitment is not set up yet.</strong> Jobs, candidates,
            conversations, interviews and send history are unavailable until the system administrator completes the setup.
          </div>
        )}
        {!loading && !loadError && status?.firebase && (
          <>
        {(active === "dashboard" || active === "overview") && <JobDashboard />}

        {(active === "notifications" || active === "alerts") && <RecruitmentNotifications />}

        {active === "candidate-ai-analysis" && (
          <div className="space-y-4">
            <AIAnalysisDisplay candidateId={recordId} />
          </div>
        )}

        {active === "applications" && (
          <ApplicationsBoard
            applications={rows.recruitmentApplications || []}
            candidates={rows.recruitmentCandidates || []}
            jobs={rows.recruitmentJobs || []}
            aiResults={rows.recruitmentAiResults || []}
            busy={busy}
            onStatusChange={changeStatus}
          />
        )}

        {active === "jobs" && (
          <JobsBoard
            jobs={rows.recruitmentJobs || []}
            applications={rows.recruitmentApplications || []}
            applicantCount={(job) => countApplicationsForJob(rows.recruitmentApplications, job.id)}
            busy={busy}
            search={jobSearch}
            onSearch={setJobSearch}
            onCreate={createJob}
            onSave={saveJob}
            onDelete={deleteJob}
          />
        )}

        {active === "job-details" && (
          currentJob ? (
            <div className="space-y-6">
              {/* Job Summary Banner */}
              <div className="rounded-2xl bg-white p-6 shadow-sm ring-1 border border-slate-200/70">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <h2 className="text-xl font-bold text-slate-800">{currentJob.title}</h2>
                    <p className="mt-1 text-sm text-slate-500">
                      {currentJob.department || "General"} · {currentJob.location || "Remote"} · {currentJob.employmentType || "Full-time"}
                    </p>
                  </div>
                  <Link to={`/recruitment/applicant-ranking?jobId=${encodeURIComponent(currentJob.id)}`} className="rounded-xl border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100">Rank applicants &amp; send interview emails</Link>
                  <span className={`px-3 py-1 rounded-full text-xs font-semibold ${
                    currentJob.status === "Open" ? "bg-emerald-50 text-emerald-700 border border-emerald-200" : "bg-slate-100 text-slate-600"
                  }`}>
                    {currentJob.status || "Open"}
                  </span>
                </div>
                <div className="mt-4 grid gap-4 md:grid-cols-2 pt-4 border-t border-slate-100">
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">Description</h4>
                    <p className="mt-1 text-sm text-slate-600 whitespace-pre-wrap">{currentJob.description || "No description provided."}</p>
                  </div>
                  <div>
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">Requirements</h4>
                    <p className="mt-1 text-sm text-slate-600 whitespace-pre-wrap">{currentJob.requirements || "No requirements provided."}</p>
                  </div>
                </div>
              </div>

              {/* Two Column Section: Actual Applicants vs AI-Suggested Candidates */}
              <div className="grid gap-6 lg:grid-cols-2">
                {/* 1. Actual Applicants */}
                <Card
                  title="Actual Applicants"
                  action={
                    <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-teal-50 text-teal-700 border border-teal-200">
                      {(rows.recruitmentApplications || []).filter((a) => a.jobId === currentJob.id).length} Applied
                    </span>
                  }
                >
                  <p className="text-xs text-slate-500 mb-4">
                    Candidates who formally submitted an application for this specific role.
                  </p>
                  <div className="space-y-3">
                    {(() => {
                      const applicants = (rows.recruitmentApplications || []).filter((a) => a.jobId === currentJob.id);
                      if (applicants.length === 0) {
                        return (
                          <div className="p-6 text-center text-sm text-slate-400 bg-slate-50 rounded-xl">
                            No candidates have applied for this job yet.
                          </div>
                        );
                      }
                      return <PagedList items={applicants} noun="applicants" storageKey={`job.${currentJob.id}.applicants`}>{(shown) => shown.map((app) => {
                        const candidate = rows.recruitmentCandidates?.find((c) => c.id === app.candidateId);
                        return (
                          <div key={app.id} className="rounded-xl border border-slate-200 p-4 bg-white hover:border-teal-300 transition">
                            <div className="flex items-start justify-between gap-3">
                              <div>
                                {candidate ? (
                                  <Link to={`/recruitment/candidates/${encodeURIComponent(candidate.id)}`} className="font-semibold text-teal-700 hover:underline">
                                    {candidate.name || candidate.email || "Unnamed Candidate"}
                                  </Link>
                                ) : <span className="font-semibold text-slate-700">Candidate record unavailable</span>}
                                <p className="text-xs text-slate-400 mt-0.5">{candidate?.email}</p>
                                <p className="text-[11px] text-slate-400 mt-1">
                                  Applied on: {app.appliedAt ? formatDate(app.appliedAt) : "Recent"}
                                </p>
                              </div>
                              <div className="text-right">
                                <span className="block text-[11px] font-semibold text-slate-500 mb-1">Status</span>
                                <StatusSelect
                                  label={`Status of ${candidate?.name || candidate?.email || "applicant"}`}
                                  value={statusOf(app)} options={statusOptions(statusOf(app))} disabled={busy}
                                  onChange={(value) => changeStatus(app, value, candidate?.name || candidate?.email || "Applicant", currentJob.title)}
                                />
                              </div>
                            </div>
                            <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                              <span className="text-emerald-700 font-medium">✓ Formal Application</span>
                              {candidate && (
                                <Link to={`/recruitment/candidates/${encodeURIComponent(candidate.id)}/ai-analysis`} className="text-teal-700 font-semibold hover:underline">
                                  View CV Analysis →
                                </Link>
                              )}
                            </div>
                          </div>
                        );
                      })}</PagedList>;
                    })()}
                  </div>
                </Card>

                {/* 2. AI-Suggested Candidates */}
                <Card
                  title="AI-Suggested Candidates"
                  action={
                    <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-purple-50 text-purple-700 border border-purple-200">
                      Suggested (Not Applied)
                    </span>
                  }
                >
                  <p className="text-xs text-slate-500 mb-4">
                    Candidates identified by AI CV screening matching requirements for this role.
                  </p>
                  <div className="rounded-xl bg-purple-50/60 border border-purple-100 p-3 mb-4 text-xs text-purple-800">
                    <strong>HR Policy:</strong> AI suggestions assist candidate discovery and do NOT automatically create applications. HR must explicitly contact or invite suitable candidates.
                  </div>
                  <div className="space-y-3">
                    {(() => {
                      const appliedCandidateIds = new Set((rows.recruitmentApplications || []).filter((a) => a.jobId === currentJob.id).map((a) => a.candidateId));
                      const normJobTitle = (currentJob.title || "").toLowerCase();

                      const suggested = (rows.recruitmentCandidates || []).filter((c) => {
                        if (appliedCandidateIds.has(c.id)) return false;
                        const ai = (rows.recruitmentAiResults || []).find((r) => r.candidateId === c.id);
                        if (ai) {
                          if (ai.jobRole && ai.jobRole.toLowerCase() === normJobTitle) return true;
                          if (Array.isArray(ai.jobMatches) && ai.jobMatches.some((m) => m.jobTitle?.toLowerCase() === normJobTitle && m.matchScore >= 40)) return true;
                          if (ai.score && ai.score >= 50) return true;
                        }
                        if (c.role && c.role.toLowerCase().includes(normJobTitle)) return true;
                        return false;
                      });

                      if (suggested.length === 0) {
                        return (
                          <div className="p-6 text-center text-sm text-slate-400 bg-slate-50 rounded-xl">
                            No AI-suggested candidates found for this job yet. Resumes uploaded will automatically generate role matches.
                          </div>
                        );
                      }

                      return <PagedList items={suggested} noun="suggestions" storageKey={`job.${currentJob.id}.suggested`}>{(shown) => shown.map((cand) => {
                        const ai = (rows.recruitmentAiResults || []).find((r) => r.candidateId === cand.id);
                        const matchInfo = (ai?.result?.jobMatches || ai?.jobMatches)?.find((m) => m.jobTitle?.toLowerCase() === normJobTitle);
                        // Real AI values only: no invented score, recommendation or reason.
                        const realScore = [matchInfo?.matchScore, ai?.score, cand.aiScore].find((value) => typeof value === "number");
                        const score = realScore === undefined ? null : realScore;
                        const recommendation = matchInfo?.recommendation || ai?.recommendation || "";
                        const reason = matchInfo?.summary || ai?.summary || "";

                        return (
                          <div key={cand.id} className="rounded-xl border border-purple-200/70 bg-purple-50/20 p-4 hover:border-purple-300 transition">
                            <div className="flex items-start justify-between gap-3">
                              <div>
                                <div className="flex items-center gap-2">
                                  <Link to={`/recruitment/candidates/${encodeURIComponent(cand.id)}`} className="font-semibold text-slate-800 hover:text-purple-700">
                                    {cand.name || cand.email || "Unnamed Candidate"}
                                  </Link>
                                  <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-purple-100 text-purple-700">
                                    Suggested
                                  </span>
                                </div>
                                <p className="text-xs text-slate-400 mt-0.5">{cand.email}</p>
                                <p className="text-xs text-slate-600 mt-2">
                                  <span className="font-semibold text-purple-800">{score === null ? "Score not available" : `${score}% Match`}</span>{recommendation ? ` · ${recommendation}` : ""}
                                </p>
                                <p className="text-xs text-slate-500 mt-1 line-clamp-2">
                                  {reason}
                                </p>
                              </div>
                            </div>
                            <div className="mt-3 pt-3 border-t border-purple-100/80 flex items-center justify-between text-xs">
                              <Link
                                to={`/recruitment/candidates/${encodeURIComponent(cand.id)}/ai-analysis`}
                                className="text-purple-700 font-semibold hover:underline"
                              >
                                View AI Analysis →
                              </Link>
                              <Link
                                to={`/recruitment/candidates/${encodeURIComponent(cand.id)}/chat`}
                                className="px-3 py-1 rounded-lg bg-purple-700 text-white font-medium hover:bg-purple-800"
                              >
                                Contact Candidate
                              </Link>
                            </div>
                          </div>
                        );
                      })}</PagedList>;
                    })()}
                  </div>
                </Card>
              </div>
            </div>
          ) : <Card title="Job not found"><p className="text-sm text-slate-500">This job record is unavailable.</p></Card>
        )}

        {active === "candidates" && (
          <>
            <CandidatesBoard
              onAddCandidate={() => setDrawer("candidate")}
              onImport={() => setDrawer("import")}
              onCreateApplication={() => setDrawer("application")}
              candidates={rows.recruitmentCandidates || []}
              applications={rows.recruitmentApplications || []}
              jobs={rows.recruitmentJobs || []}
              aiResults={rows.recruitmentAiResults || []}
              busy={busy}
              query={candidateSearch}
              onQuery={setCandidateSearch}
              status={candidateStatusFilter}
              onStatus={setCandidateStatusFilter}
              jobId={candidateJobFilter}
              onJobId={setCandidateJobFilter}
              sort={candidateSort}
              onSort={setCandidateSort}
              onStatusChange={changeStatus}
              onEdit={setEditingCandidate}
            />
            <Drawer open={drawer === "candidate"} title="Add candidate" description="Add someone manually, optionally with a job and CV." onClose={() => setDrawer(null)}>
              <AddCandidateForm jobs={rows.recruitmentJobs || []} onCreated={() => load({ quiet: true })} />
            </Drawer>
            <Drawer open={drawer === "import"} title="Import candidates" description="Add many at once from CV files or an Excel/CSV list." onClose={() => setDrawer(null)}>
              <BulkCandidateImport jobs={rows.recruitmentJobs || []} candidates={rows.recruitmentCandidates || []} onCreated={() => load({ quiet: true })} />
            </Drawer>
            <Drawer open={drawer === "application"} title="Create application" description="Link an existing candidate to a job." onClose={() => setDrawer(null)}>
              <div className="space-y-3">
                <label className="block text-xs font-semibold text-slate-500">Candidate
                  <select value={selectedCandidateId} onChange={(event) => setSelectedCandidateId(event.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm">
                    <option value="">Select candidate</option>{applicantOptions}
                  </select>
                </label>
                <label className="block text-xs font-semibold text-slate-500">Job
                  <select value={selectedJobId} onChange={(event) => setSelectedJobId(event.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm">
                    <option value="">Select job</option>{jobOptions}
                  </select>
                </label>
                <label className="block text-xs font-semibold text-slate-500">Status
                  <select value={applicationStatus} onChange={(event) => setApplicationStatus(event.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm">
                    {APPLICATION_STATUSES.map((value) => <option key={value}>{value}</option>)}
                  </select>
                </label>
                <button disabled={busy || !selectedCandidateId || !selectedJobId} onClick={createApplication} className="rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">Create application</button>
              </div>
            </Drawer>
          </>
        )}

        {active === "candidate-details" && (
          currentCandidate ? (
            <div className="grid gap-6 lg:grid-cols-2">
              <div className="lg:col-span-2">
                <CandidateOverview
                  key={currentCandidate.id}
                  candidate={currentCandidate}
                  applications={(rows.recruitmentApplications || []).filter((application) => application.candidateId === recordId)}
                  jobs={rows.recruitmentJobs || []}
                  busy={busy}
                  onStatusSaved={() => load({ quiet: true })}
                  onAcknowledge={acknowledgeApplication}
                />
              </div>
              <div className="lg:col-span-2">
                <Card title="CVs" action={<Link to={`/recruitment/candidates/${encodeURIComponent(recordId)}/cv-review`} className="text-xs font-semibold text-teal-700 hover:underline">Review CV details &amp; assign job</Link>}>
                  <CandidateResumes key={`resumes-${resumeVersion}`} candidateId={recordId} />
                  <div className="mt-4 border-t border-slate-100 pt-4">
                    <CandidateCvUpload candidateId={recordId} onUploaded={() => { setResumeVersion((count) => count + 1); load({ quiet: true }); }} />
                  </div>
                </Card>
              </div>
              <div className="lg:col-span-2">
                <Card title="WhatsApp consent">
                  <WhatsappConsent candidate={currentCandidate} onChanged={load} />
                </Card>
              </div>
              <div className="lg:col-span-2">
                <CandidateCommunications candidateId={recordId} />
              </div>
              <div className="lg:col-span-2">
                <AIAnalysisDisplay candidateId={recordId} />
              </div>
            </div>
          ) : <Card title="Candidate not found"><p className="text-sm text-slate-500">This candidate record is unavailable.</p></Card>
        )}

        {active === "candidate-profile" && (
          currentCandidate ? (
            <CandidateProfile candidate={currentCandidate} applications={(rows.recruitmentApplications || []).filter((application) => application.candidateId === recordId)} jobs={rows.recruitmentJobs || []} onEdit={() => setEditingCandidate(currentCandidate)}>
              <CandidateResumes candidateId={recordId} />
            </CandidateProfile>
          ) : <Card title="Candidate not found"><p className="text-sm text-slate-500">This candidate profile is unavailable.</p></Card>
        )}

        {active === "candidate-chat" && (
          <Card title={`Chat · ${currentCandidate?.name || "Candidate"}`}>
            {currentCandidate && <CandidateChat candidate={currentCandidate} messages={rows.recruitmentMessages || []} />}
          </Card>
        )}

        {active === "resume-viewer" && (
          <Card
            title={currentAttachment?.fileName ? `CV · ${currentAttachment.fileName}` : "Private Resume Preview"}
            action={currentAttachment?.kind && (
              <button type="button" onClick={downloadCurrentResume} className="rounded-xl border border-teal-700 px-3 py-1.5 text-sm font-semibold text-teal-700">
                Download
              </button>
            )}
          >
            {currentAttachment?.kind === "pdf" ? (
              <iframe title="Private candidate resume" src={currentAttachment.url} className="h-[75vh] w-full rounded-xl border border-slate-200" />
            ) : currentAttachment?.kind === "text" ? (
              <div>
                <p className="mb-2 text-xs text-slate-500">
                  Text extracted from the file. Download it to see the original formatting.
                  {currentAttachment.truncated && " Only the first part of the text is shown."}
                </p>
                <pre data-testid="resume-text" className="max-h-[70vh] overflow-auto whitespace-pre-wrap break-words rounded-xl border border-slate-200 bg-slate-50 p-4 font-sans text-sm leading-6 text-slate-700">
                  {currentAttachment.text || "No readable text was found in this file."}
                </pre>
              </div>
            ) : !currentAttachment ? (
              <Loading label="Loading private resume preview..." />
            ) : currentAttachment.error ? (
              <p role="alert" className="text-sm text-red-700">{currentAttachment.error}</p>
            ) : (
              <p className="text-sm text-slate-500">No private resume preview is available.</p>
            )}
          </Card>
        )}

        {active === "resume-upload" && (
          <div className="grid gap-6 lg:grid-cols-2">
            <Card title="Resume Upload">
              <div className="mb-4 grid gap-3 sm:grid-cols-2">
                <label className="block text-xs font-semibold text-slate-500">Attach to candidate
                  <select value={selectedCandidateId} onChange={(event) => setSelectedCandidateId(event.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm">
                    <option value="">Unassigned resume</option>{applicantOptions}
                  </select>
                </label>
                <label className="block text-xs font-semibold text-slate-500">Target job
                  <select value={selectedJobId} onChange={(event) => setSelectedJobId(event.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm">
                    <option value="">Select job</option>{jobOptions}
                  </select>
                </label>
              </div>
              <label className="flex min-h-36 cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50">
                <Upload className="text-teal-700" /><span className="mt-2 text-sm font-semibold text-slate-700">Choose resume file</span>
                <input type="file" accept=".pdf,.doc,.docx,.txt" className="hidden" onChange={uploadResume} />
              </label>
              {status && !status.firebase && unavailable("Firebase recruitment storage")}
            </Card>
            <Card title="AI Analysis">
              <div className="space-y-3">
                {field("Job role", jobRole, setJobRole)}
                <textarea value={resumeText} onChange={(event) => setResumeText(event.target.value)} placeholder="Paste resume text..." className="min-h-48 w-full rounded-xl border border-slate-200 p-3 text-sm" />
                <button disabled={busy || !resumeText} onClick={screenResume} className="rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">Screen resume</button>
              </div>
              {status && !status.groq && <div className="mt-3">{unavailable("AI CV screening")}</div>}
            </Card>
          </div>
        )}

        {active === "ai-results" && (
          <Card title="Persisted AI Results">
            {aiResult && <pre className="mb-4 whitespace-pre-wrap rounded-xl bg-teal-50 p-3 text-sm text-slate-700">{JSON.stringify(aiResult, null, 2)}</pre>}
            <PagedList items={rows.recruitmentAiResults || []} noun="results" storageKey="ai-results">{(shown) => shown.map((result) => (
              <div key={result.id} data-testid="ai-result-row" className="mb-2 rounded-xl border border-slate-200 p-3">
                <p className="font-semibold text-slate-700">{result.jobRole || "Resume analysis"} · Score {result.score ?? "—"}</p>
                <p className="mt-1 text-sm text-slate-500">{result.recommendation || result.result?.summary || "Analysis saved"}</p>
              </div>
            ))}</PagedList>
            {!aiResult && !rows.recruitmentAiResults?.length && <p className="text-sm text-slate-500">No AI results found.</p>}
          </Card>
        )}

        {active === "chats" && (
          <div className="grid gap-6 lg:grid-cols-2">
            <Card title="Candidate conversations">
              <div className="space-y-2">
                <PagedList items={rows.recruitmentCandidates || []} noun="conversations" storageKey="chats.candidates">{(shown) => shown.map((candidate) => (
                  <Link key={candidate.id} data-testid="chat-candidate" to={`/recruitment/candidates/${encodeURIComponent(candidate.id)}/chat`} className="block rounded-xl border border-slate-200 p-3 hover:border-teal-300">
                    <p className="font-semibold text-teal-700">{candidate.name || candidate.email || "Candidate"}</p>
                    <p className="text-xs text-slate-500">{candidate.phone || "No phone"} · {candidate.email || "No email"}</p>
                  </Link>
                ))}</PagedList>
                {!rows.recruitmentCandidates?.length && <p className="text-sm text-slate-500">No candidates available.</p>}
              </div>
            </Card>
            <Card title="Recent notes">
              <div className="space-y-2">
                <PagedList items={orderChat(rows.recruitmentMessages || []).reverse()} noun="messages" storageKey="chats.messages">{(shown) => shown.map((message) => {
                  const candidate = rows.recruitmentCandidates?.find((item) => item.id === message.candidateId);
                  const entry = describeChatEntry(message);
                  const content = (
                    <>
                      <p className="text-sm font-semibold text-slate-700">{candidate?.name || candidate?.email || "Candidate"} <span className="text-[11px] font-normal text-slate-500">· {entry.label}{entry.status ? ` · ${entry.status}` : ""}</span></p>
                      <p className="mt-1 text-sm text-slate-600">{message.message || message.content || "Message"}</p>
                    </>
                  );
                  return message.candidateId
                    ? <Link key={message.id} to={`/recruitment/candidates/${encodeURIComponent(message.candidateId)}/chat`} className="block rounded-xl bg-slate-50 p-3">{content}</Link>
                    : <div key={message.id} className="rounded-xl bg-slate-50 p-3">{content}</div>;
                })}</PagedList>
                {!rows.recruitmentMessages?.length && <p className="text-sm text-slate-500">No HR messages found.</p>}
              </div>
            </Card>
          </div>
        )}

        {active === "bulk-send" && <BulkSendCampaign />}

        {active === "send-history" && <BulkSendHistory />}

        {active === "email-templates" && (
          <div className="space-y-5">
            <CollapseGroup>
              <ReminderSettings />
              <AcknowledgementQuestions />
              <RecruitmentEmailTemplates />
            </CollapseGroup>
          </div>
        )}

        {active === "name-review" && <CandidateNameReview />}

        {active === "assessments" && <Assessments />}

        {active === "applicant-ranking" && <ApplicantRanking />}

        {active === "unassigned" && <UnassignedCandidates />}

        {active === "candidate-cv-review" && recordId && <CandidateCvReview candidateId={recordId} />}

        {active === "mailboxes" && <Mailboxes />}

        {(active === "mail-inbox" || active === "mail-sent") && (
          <RecruitmentMailInbox key={active} initialBox={active === "mail-sent" ? "sent" : "inbox"} />
        )}

        {active === "schedule-interview" && (
          <ScheduleInterviews />
        )}

        {active === "all-interviews" && (
          <AllInterviews
            interviews={rows.recruitmentInterviews || []}
            candidates={rows.recruitmentCandidates || []}
            jobs={rows.recruitmentJobs || []}
            busy={busy}
            onInvite={inviteToInterview}
            onChanged={() => load({ quiet: true })}
          />
        )}
          </>
        )}
        {editingCandidate && <CandidateEditModal key={editingCandidate.id} candidate={editingCandidate} onSave={saveCandidate} onClose={() => setEditingCandidate(null)} />}
      </div>
    </UserLayout>
  );
};

export default Recruitment;


