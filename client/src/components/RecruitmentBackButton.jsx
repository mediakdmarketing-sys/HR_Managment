import { ArrowLeft } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { recruitmentBackFallback } from "../navigation/recruitmentRoutes";

// The one Back control on Recruitment pages. With an earlier page in this tab it goes back
// in browser history (so that page's search and filters, kept in its address, return); for a
// link opened directly it goes to the page's parent.
const RecruitmentBackButton = ({ page, recordId }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const fallback = recruitmentBackFallback(page, recordId);
  if (!fallback) return null;
  const hasHistory = typeof window !== "undefined" && Number(window.history.state?.idx) > 0 && location.key !== "default";
  return (
    <button
      type="button"
      onClick={() => (hasHistory ? navigate(-1) : navigate(fallback.path))}
      className="inline-flex items-center gap-1.5 rounded-lg px-1 py-1 text-sm font-semibold text-teal-700 hover:text-teal-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
      data-testid="recruitment-back"
    >
      <ArrowLeft size={16} aria-hidden="true" /> {hasHistory ? "Back" : `Back to ${fallback.label}`}
    </button>
  );
};

export default RecruitmentBackButton;
