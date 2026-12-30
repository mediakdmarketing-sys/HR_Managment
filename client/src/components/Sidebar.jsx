
import { useEffect, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  LayoutDashboard,
  LogOut,
  Menu,
  X,
  Timer,
  FolderOutput,
  FileSignature,
  Wallet,
  CreditCard,
  Banknote,
  IdCardLanyard,
  BriefcaseBusiness,
  SearchCheck,
  MessageSquare,
  CalendarDays,
  Inbox,
  Upload,
  ListChecks,
  Send,
  SendHorizontal,
  Mail,
  Bell,
  Settings,
  PanelLeftClose,
  ClipboardList,
  PanelLeftOpen, ClipboardCheck, CircleHelp } from "lucide-react";

import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { logoutUser } from "../api/authApi";
import { clearSession, getUser } from "../utils/auth";
import { toast } from "../utils/toast";
import { useMyPhoto } from "../utils/profilePhoto";
import Avatar from "./Avatar";
import kdLogoMark from "../assets/kd-logo-mark.png";
import {
  getRecruitmentGroupForPath,
  RECRUITMENT_NAVIGATION,
} from "../navigation/recruitmentRoutes";

// HR-only navigation - Organized logically with Notifications & Settings at the bottom
const HR_NAV_ITEMS = [
  ["/recruitment", BriefcaseBusiness, "Recruitment"],
  ["/employees", IdCardLanyard, "Employee Management"],
  ["/work-reports", ClipboardList, "Monthly Work Reports"],
  ["/attendance", Timer, "Attendance & Work Hours"],
  ["/leave", FolderOutput, "Leave Management"],
  ["/salary", Banknote, "Salary Terms"],
  ["/payslip", CreditCard, "Payroll & Payslips"],
  ["/templates", FileSignature, "Letter Templates"],
  ["/expenses", Wallet, "Expense Tracker"],
  ["/notifications", Bell, "Notifications"],
  ["/settings", Settings, "Settings"],
  ["/help", CircleHelp, "Help"],
];

// Matches Tailwind's `sm` breakpoint: below it the sidebar is a slide-out drawer and the
// collapsed (icons-only) mode does not apply.
const DESKTOP_QUERY = "(min-width: 640px)";
const isDesktop = () =>
  typeof window !== "undefined" && window.matchMedia?.(DESKTOP_QUERY).matches;

// `collapsed` only affects desktop widths; `onToggleCollapsed` flips it.
const Sidebar = ({ collapsed = false, onToggleCollapsed }) => {
  const user = getUser();

  const location = useLocation();
  const navigate = useNavigate();

  const [isOpen, setIsOpen] = useState(false);
  const [isLogoutDialogOpen, setIsLogoutDialogOpen] =
    useState(false);
  const [recruitmentExpansion, setRecruitmentExpansion] = useState(() => ({
    pathname: location.pathname,
    expanded: location.pathname.startsWith("/recruitment"),
  }));
  const [groupExpansion, setGroupExpansion] = useState(() => {
    const activeGroup = getRecruitmentGroupForPath(location.pathname);
    return {
      pathname: location.pathname,
      groups: activeGroup ? new Set([activeGroup]) : new Set(),
    };
  });
  const recruitmentExpanded = recruitmentExpansion.pathname === location.pathname
    ? recruitmentExpansion.expanded
    : location.pathname.startsWith("/recruitment");
  const activeGroup = getRecruitmentGroupForPath(location.pathname);
  const expandedGroups = groupExpansion.pathname === location.pathname
    ? groupExpansion.groups
    : activeGroup ? new Set([activeGroup]) : new Set();

  const photo = useMyPhoto();

  // Escape closes the mobile drawer.
  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") setIsOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen]);

  const logout = async () => {
    try {
      await logoutUser();
    } catch {
      toast.warn("Signed out on this device, but the server could not end the session. Sign in and sign out again to retry.", { theme: "dark" });
    } finally {
      await clearSession();
      setIsOpen(false);
      navigate("/login");
    }
  };

  const requestLogout = () => setIsLogoutDialogOpen(true);
  const cancelLogout = () => setIsLogoutDialogOpen(false);

  const closeSidebar = () => setIsOpen(false);

  // Text that disappears on desktop while collapsed; the drawer on mobile always shows it.
  const labelClassName = collapsed ? "sm:sr-only" : "";
  // Tooltip for icon-only links.
  const collapsedTitle = (label) => (collapsed ? label : undefined);

  const linkClassName = (path) =>
    `flex items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-sm transition-colors ${
      collapsed ? "sm:justify-center" : ""
    } ${
      location.pathname === path
        ? "bg-teal-50 text-teal-700"
        : ""
    } hover:bg-teal-50`;

  const recruitmentLinkClassName = ({ isActive }) =>
    `flex items-center gap-2 rounded-lg px-3 py-2 text-sm transition ${
      isActive ? "bg-teal-50 font-semibold text-teal-800" : "text-slate-600"
    } hover:bg-teal-50`;

  const toggleGroup = (label) => {
    const next = new Set(expandedGroups);
    if (next.has(label)) next.delete(label);
    else next.add(label);
    setGroupExpansion({ pathname: location.pathname, groups: next });
  };

  const toggleRecruitment = () => {
    // The sub-menu cannot fit an icon-only sidebar, so open the sidebar and the menu together.
    if (collapsed && isDesktop()) {
      onToggleCollapsed?.();
      setRecruitmentExpansion({ pathname: location.pathname, expanded: true });
      return;
    }
    setRecruitmentExpansion({
      pathname: location.pathname,
      expanded: !recruitmentExpanded,
    });
  };

  return (
    <>
      {/* Mobile Menu Button */}
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        aria-label="Open navigation menu"
        aria-controls="app-sidebar"
        aria-expanded={isOpen}
        className="sm:hidden fixed top-4 left-4 z-50 bg-white p-2 rounded-lg shadow-md"
      >
        <Menu size={24} />
      </button>

      {/* Overlay */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-black/40 z-[45] sm:hidden"
          onClick={closeSidebar}
          aria-hidden="true"
        />
      )}

      {/* Sidebar */}
      <aside
        id="app-sidebar"
        aria-label="Main navigation"
        data-collapsed={collapsed ? "true" : "false"}
        className={`
          fixed inset-y-0 left-0 h-[100dvh]
          w-[min(16rem,calc(100vw-1rem))]
          ${collapsed ? "sm:w-20" : "sm:w-64"}
          rounded-r-3xl p-2 bg-white shadow-lg z-50
          transition-[transform,width] duration-300 ease-in-out motion-reduce:transition-none
          ${
            isOpen
              ? "translate-x-0"
              : "-translate-x-full sm:translate-x-0"
          }
          flex flex-col overflow-hidden
        `}
      >
        {/* Header */}
        <div
          className={`flex shrink-0 items-center justify-between p-4 sm:px-6 ${
            collapsed ? "sm:flex-col sm:gap-2 sm:px-0 sm:py-1.5" : ""
          }`}
        >
          <div className="flex min-w-0 items-center gap-3">
            <img
              src={kdLogoMark}
              alt="KD Associates"
              width="48"
              height="48"
              className="h-12 w-12 shrink-0 rounded-full object-contain shadow-md ring-1 ring-slate-200"
            />

            <h2 className={`text-2xl font-bold text-slate-800 ${labelClassName}`}>
              HRMS
            </h2>
          </div>

          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-controls="app-sidebar"
            aria-expanded={!collapsed}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="hidden rounded-lg p-2 text-slate-500 transition hover:bg-teal-50 hover:text-teal-700 sm:inline-flex"
          >
            {collapsed ? <PanelLeftOpen size={20} /> : <PanelLeftClose size={20} />}
          </button>

          <button
            type="button"
            onClick={closeSidebar}
            aria-label="Close navigation menu"
            className="sm:hidden"
          >
            <X size={24} />
          </button>
        </div>

        {/* HR Navigation */}
        <nav
          className={`min-h-0 flex-1 space-y-0.5 overflow-y-auto overflow-x-hidden px-2 py-2 ${
            collapsed ? "sm:px-2" : ""
          }`}
        >
          <Link
            to="/dashboard"
            onClick={closeSidebar}
            title={collapsedTitle("Dashboard")}
            className={linkClassName("/dashboard")}
          >
            <LayoutDashboard className="h-5 w-5 shrink-0" />
            <span className={labelClassName}>Dashboard</span>
          </Link>

          {user?.role === "HR" &&
            HR_NAV_ITEMS.map(([path, Icon, label]) => path === "/recruitment" ? (
              <div key={path} className="space-y-1">
                <button
                  type="button"
                  aria-expanded={recruitmentExpanded}
                  onClick={toggleRecruitment}
                  title={collapsedTitle(label)}
                  className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-left text-sm transition ${
                    collapsed ? "sm:justify-center" : ""
                  } ${
                    location.pathname.startsWith("/recruitment")
                      ? "bg-teal-50 font-semibold text-teal-800"
                      : "text-slate-700"
                  } hover:bg-teal-50`}
                >
                  <Icon className="h-5 w-5 shrink-0" />
                  <span className={`flex-1 ${labelClassName}`}>{label}</span>
                  <span className={labelClassName} aria-hidden="true">
                    {recruitmentExpanded ? <ChevronDown size={17} /> : <ChevronRight size={17} />}
                  </span>
                </button>

                {recruitmentExpanded && (
                  <div className={`ml-4 space-y-1 border-l border-slate-200 pl-3 ${collapsed ? "sm:hidden" : ""}`}>
                    {RECRUITMENT_NAVIGATION.map((item) => {
                      const GroupIcon = item.label === "Overview"
                        ? LayoutDashboard
                        : item.label === "Jobs"
                          ? BriefcaseBusiness
                          : item.label === "Candidates"
                            ? IdCardLanyard
                            : item.label === "Applications"
                              ? ListChecks
                              : item.label === "Assessments"
                                ? ClipboardCheck
                                : item.label === "Interviews" || item.label === "Schedule Management"
                                ? CalendarDays
                                : item.label === "Conversations / Messages" || item.label === "Conversations"
                                  ? MessageSquare
                                  : item.label === "Hiring Alerts" || item.label === "Notifications"
                                    ? Bell
                                    : item.label === "Email Settings"
                                      ? Mail
                                      : item.label === "AI Analysis"
                                        ? SearchCheck
                                        : Settings;
                      const groupExpanded = expandedGroups.has(item.label);
                      const activeChild = item.children?.some(
                        (child) => child.path === location.pathname,
                      );
                      if (item.children) {
                        return (
                          <div key={item.label}>
                            <button
                              type="button"
                              aria-expanded={groupExpanded}
                              onClick={() => toggleGroup(item.label)}
                              className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm transition ${
                                activeChild ? "font-semibold text-teal-800" : "text-slate-600"
                              } hover:bg-teal-50`}
                            >
                              <GroupIcon size={16} />
                              <span className="flex-1 text-left">{item.label}</span>
                              {groupExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                            </button>
                            {groupExpanded && (
                              <div className="ml-3 space-y-1 border-l border-slate-200 pl-2">
                                {item.children.map((child) => (
                                  <NavLink
                                    key={child.path}
                                    to={child.path}
                                    onClick={closeSidebar}
                                    className={recruitmentLinkClassName}
                                  >
                                    {child.page === "resume-upload" ? <Upload size={15} /> :
                                      child.page === "ai-results" ? <ListChecks size={15} /> :
                                        child.page === "chats" ? <MessageSquare size={15} /> :
                                          child.page === "bulk-send" ? <Send size={15} /> :
                                            child.page === "email-templates" ? <Settings size={15} /> :
                                            child.page === "send-history" ? <Mail size={15} /> :
                                              child.page === "mail-inbox" ? <Inbox size={15} /> :
                                                child.page === "mail-sent" ? <SendHorizontal size={15} /> :
                                                child.page === "schedule-interview" ? <CalendarDays size={15} /> :
                                                  <ListChecks size={15} />}
                                    {child.label}
                                  </NavLink>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      }
                      return (
                        <NavLink
                          key={item.path}
                          to={item.path}
                          onClick={closeSidebar}
                          className={recruitmentLinkClassName}
                        >
                          <GroupIcon size={16} />
                          {item.label}
                        </NavLink>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <Link
                key={path}
                to={path}
                onClick={closeSidebar}
                title={collapsedTitle(label)}
                className={linkClassName(path)}
              >
                <Icon className="h-5 w-5 shrink-0" />
                <span className={labelClassName}>{label}</span>
              </Link>
            ))}
        </nav>

        {/* Profile and Logout */}
        <div
          className={`mx-4 mb-2 shrink-0 rounded-xl border border-slate-200 bg-slate-50 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] ${
            collapsed ? "sm:mx-1 sm:p-2" : ""
          }`}
        >
          <Link
            to="/profile"
            onClick={closeSidebar}
            title="My profile"
            className={`-m-1 flex items-center gap-3 rounded-lg p-1 transition hover:bg-slate-100 ${
              collapsed ? "sm:m-0 sm:justify-center" : ""
            } ${
              location.pathname === "/profile"
                ? "bg-teal-50"
                : ""
            }`}
          >
            <Avatar name={user?.name} photo={photo} />

            <div className={`min-w-0 flex-1 ${labelClassName}`}>
              <p className="truncate text-sm font-semibold text-slate-700">
                {user?.name || "User"}
              </p>

              {user?.role && (
                <p className="truncate text-xs font-medium text-teal-700">
                  {user.role}
                </p>
              )}
            </div>

            <ChevronRight
              size={18}
              className={`shrink-0 text-slate-400 ${collapsed ? "sm:hidden" : ""}`}
            />
          </Link>

          <button
            type="button"
            onClick={requestLogout}
            title={collapsedTitle("Logout")}
            aria-label="Logout"
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-slate-800 p-3 text-white transition hover:bg-teal-700"
          >
            <LogOut size={18} className="shrink-0" />
            <span className={labelClassName}>Logout</span>
          </button>
        </div>
      </aside>

      {/* Logout Confirmation Dialog */}
      {isLogoutDialogOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 p-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              cancelLogout();
            }
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl"
            role="dialog"
            aria-modal="true"
            aria-labelledby="logout-dialog-title"
          >
            <h2
              id="logout-dialog-title"
              className="text-xl font-bold text-slate-800 text-center"
            >
              Are you sure you want to log out?
            </h2>

            <p className="mt-2 text-sm leading-6 text-slate-500">
              You will need to sign in again to access your workspace.
            </p>

            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={cancelLogout}
                className="rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-600 transition hover:bg-slate-100"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={logout}
                className="rounded-xl bg-slate-800 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-red-700"
              >
                Yes, log out
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default Sidebar;
