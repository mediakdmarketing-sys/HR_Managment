// One Back control for sub-pages outside Recruitment (which has the same behaviour in
// RecruitmentBackButton): back in history when this tab has an earlier page, so its search,
// filters and page return; otherwise to the parent screen.
import { ArrowLeft } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";

export default function BackButton({ to = "/dashboard", label = "Dashboard" }) {
  const navigate = useNavigate();
  const location = useLocation();
  const hasHistory = typeof window !== "undefined" && Number(window.history.state?.idx) > 0 && location.key !== "default";
  return (
    <button
      type="button"
      data-testid="back-button"
      onClick={() => (hasHistory ? navigate(-1) : navigate(to))}
      className="inline-flex items-center gap-1.5 rounded-lg px-1 py-1 text-sm font-semibold text-teal-700 hover:text-teal-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
    >
      <ArrowLeft size={16} aria-hidden="true" />{hasHistory ? "Back" : `Back to ${label}`}
    </button>
  );
}
