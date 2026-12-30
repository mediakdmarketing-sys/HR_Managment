import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Download, Eye, FileText } from "lucide-react";
import { toast } from "../utils/toast";
import { getCandidateResumes, getRecruitmentAttachmentUrl } from "../api/recruitmentApi";
import { formatFileSize, formatMailDateTime } from "../utils/mailbox";
import { Loading } from "./ui/Loader";

// Every CV stored for a candidate, newest first, with preview and download.
const CandidateResumes = ({ candidateId }) => {
  const [state, setState] = useState({ key: null, resumes: [], error: "" });

  useEffect(() => {
    let current = true;
    getCandidateResumes(candidateId)
      .then((response) => { if (current) setState({ key: candidateId, resumes: response.data.data || [], error: "" }); })
      .catch((error) => {
        if (current) setState({ key: candidateId, resumes: [], error: error.response?.data?.message || "CVs could not be loaded." });
      });
    return () => { current = false; };
  }, [candidateId]);

  const download = async (resume) => {
    const opened = window.open("", "_blank");
    if (opened) opened.opener = null;
    try {
      const response = await getRecruitmentAttachmentUrl(resume.attachmentId, "download");
      if (opened) opened.location.href = response.data.data.url;
      else window.location.assign(response.data.data.url);
    } catch (error) {
      opened?.close();
      toast.error(error.response?.data?.message || "The CV could not be downloaded.", { theme: "dark" });
    }
  };

  if (state.key !== candidateId) return <Loading label="Loading CVs…" />;
  if (state.error) return <p role="alert" className="text-sm text-red-700">{state.error}</p>;
  if (!state.resumes.length) {
    return <p className="text-sm text-slate-500">No CV has been received or uploaded for this candidate.</p>;
  }
  return (
    <ul className="space-y-2" aria-label="Candidate CVs">
      {state.resumes.map((resume, index) => (
        <li key={resume.attachmentId} className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
          <FileText size={18} className="shrink-0 text-teal-700" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-slate-800" title={resume.fileName}>
              {resume.fileName}{index === 0 && <span className="ml-2 rounded-full bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-700">Latest</span>}
            </p>
            <p className="text-xs text-slate-500">
              {formatFileSize(resume.size)}
              {resume.uploadedAt && ` · ${formatMailDateTime(resume.uploadedAt)}`}
              {resume.jobTitle ? ` · for ${resume.jobTitle}` : " · not linked to a job"}
            </p>
          </div>
          <div className="flex gap-1">
            <Link to={`/recruitment/resumes/${encodeURIComponent(resume.attachmentId)}`} className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-teal-700 hover:bg-teal-50" aria-label={`Preview ${resume.fileName}`}>
              <Eye size={15} /> Preview
            </Link>
            <button type="button" onClick={() => download(resume)} className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-teal-700 hover:bg-teal-50" aria-label={`Download ${resume.fileName}`}>
              <Download size={15} /> Download
            </button>
          </div>
        </li>
      ))}
    </ul>
  );
};

export default CandidateResumes;
