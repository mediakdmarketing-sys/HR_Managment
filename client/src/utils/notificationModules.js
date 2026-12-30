// Which module a notification belongs to, its colours, and the record it opens.
import { getRecruitmentRecordRoute } from "../navigation/recruitmentRoutes.js";

export const NOTIFICATION_MODULES = {
  recruitment: { label: "Recruitment", accent: "border-l-indigo-500", badge: "bg-indigo-50 text-indigo-700", icon: "bg-indigo-100 text-indigo-700" },
  interview: { label: "Interviews", accent: "border-l-purple-500", badge: "bg-purple-50 text-purple-700", icon: "bg-purple-100 text-purple-700" },
  messages: { label: "Messages", accent: "border-l-sky-500", badge: "bg-sky-50 text-sky-700", icon: "bg-sky-100 text-sky-700" },
  leave: { label: "Leave", accent: "border-l-amber-500", badge: "bg-amber-50 text-amber-800", icon: "bg-amber-100 text-amber-800" },
  employee: { label: "Employees", accent: "border-l-pink-500", badge: "bg-pink-50 text-pink-700", icon: "bg-pink-100 text-pink-700" },
  general: { label: "HRMS", accent: "border-l-slate-400", badge: "bg-slate-100 text-slate-700", icon: "bg-slate-100 text-slate-700" },
};

export const notificationModule = (notification) => {
  const type = String(notification?.type || "").toLowerCase();
  if (notification?.source === "recruitment") {
    if (type.includes("interview")) return "interview";
    if (type.includes("message") || type.includes("whatsapp")) return "messages";
    return "recruitment";
  }
  if (type.includes("birthday") || type === "hr_access") return "employee";
  if (type.includes("leave")) return "leave";
  return "general";
};

export const notificationPath = (notification) => {
  if (notification.source === "recruitment") {
    const type = String(notification.type || "");
    if (notification.candidateId && !type.includes("interview")) {
      return `/recruitment/candidates/${encodeURIComponent(notification.candidateId)}`;
    }
    return getRecruitmentRecordRoute(type);
  }
  if (notification.type === "birthday_reminder" && notification.entityId) return `/employees/${encodeURIComponent(notification.entityId)}`;
  // A work report to review is on the employee's profile.
  if (notification.type === "work_report_submitted" && notification.employeeId) return `/employees/${encodeURIComponent(notification.employeeId)}`;
  if (notification.type === "hr_access") return "/settings/security";
  // Every other HRMS notification is raised by the leave workflow.
  return "/leave";
};
