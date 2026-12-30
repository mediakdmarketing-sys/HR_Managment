import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  BarChart3,
  CalendarDays,
  CheckCircle2,
  Clock3,
  CreditCard,
  FileSignature,
  FileText,
  IdCardLanyard,
  Sparkles,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  BriefcaseBusiness,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import UserLayout from "../layouts/UserLayout";
import { getUser } from "../utils/auth";

import { getUsers } from "../api/userApi";
import { getLeaveRequests } from "../api/leaveApi";
import { getAttendanceRecords } from "../api/attendanceApi";
import DashboardClocks from "../components/DashboardClocks";
import { attendanceSummaryForDay, directoryEmployees, employeesOnLeaveToday, headcountByDepartment } from "../utils/dashboardStats";
import { getRecruitmentRows, getRecruitmentStatus } from "../api/recruitmentApi";
import { formatDate as formatUserDate, getUserZone, timeZoneLabel, userDateOf, userHour, userToday } from "../utils/userTime.js";
import LoadError from "../components/ui/LoadError";
import { Loading } from "../components/ui/Loader";

const NEW_JOINER_DAYS = 14;

const formatDate = (date) => formatUserDate(date, { month: "short", day: "numeric", year: "numeric" }, "en");

const greeting = () => {
  const hour = userHour();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
};

const leaveStatusClass = {
  Pending: "bg-amber-100 text-amber-700",
  Approved: "bg-emerald-100 text-emerald-700",
  Rejected: "bg-red-100 text-red-700",
};

// Loads the dashboard's data once and exposes loading/error state.
const useDashboardData = (loaders, deps) => {
  const [data, setData] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const retry = () => {
    setIsLoading(true);
    setLoadError("");
    setAttempt((count) => count + 1);
  };

  useEffect(() => {
    let active = true;
    Promise.all(loaders())
      .then((responses) => {
        if (active) setData(responses.map((response) => response.data.data));
      })
      .catch((error) => {
        if (active) {
          setLoadError(error.response?.data?.message || "Unable to load dashboard data.");
        }
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, attempt]);

  return { data, isLoading, loadError, attempt, retry };
};

const Skeleton = ({ className = "h-8 w-16" }) => (
  <span className={`inline-block animate-pulse rounded-lg bg-slate-100 ${className}`} />
);

const Panel = ({ title, description, icon: Icon, action, children, className = "" }) => (
  <section className={`rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200/70 ${className}`}>
    <div className="mb-5 flex items-start justify-between gap-4">
      <div className="flex items-start gap-3">
        {Icon && (
          <div className="grid h-10 w-10 shrink-0 place-content-center rounded-xl bg-teal-50 text-teal-700">
            <Icon size={19} />
          </div>
        )}
        <div>
          <h2 className="text-lg font-bold text-slate-800">{title}</h2>
          {description && <p className="mt-0.5 text-sm text-slate-500">{description}</p>}
        </div>
      </div>
      {action}
    </div>
    {children}
  </section>
);

const PanelLink = ({ to, children }) => (
  <Link
    to={to}
    className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-teal-700 hover:underline"
  >
    {children}
    <ArrowRight size={15} />
  </Link>
);

const StatCard = ({ label, value, detail, icon: Icon, color, to, isLoading }) => {
  const content = (
    <>
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium text-slate-500">{label}</p>
        <div className={`grid h-10 w-10 place-content-center rounded-xl ${color}`}>
          <Icon size={19} />
        </div>
      </div>
      <p className="mt-3 text-3xl font-bold tracking-tight text-slate-800">
        {isLoading ? <Skeleton /> : value}
      </p>
      <p className="mt-2 text-xs text-slate-500">{detail}</p>
    </>
  );
  const className =
    "block rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/70 transition";
  return to ? (
    <Link to={to} className={`${className} hover:-translate-y-0.5 hover:shadow-md`}>
      {content}
    </Link>
  ) : (
    <div className={className}>{content}</div>
  );
};

const EmptyState = ({ icon: Icon, title, description }) => (
  <div className="flex flex-col items-center rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center">
    <Icon className="text-slate-400" size={26} />
    <p className="mt-3 font-semibold text-slate-700">{title}</p>
    <p className="mt-1 max-w-xs text-sm text-slate-500">{description}</p>
  </div>
);

const QuickLink = ({ label, to, icon: Icon }) => (
  <Link
    to={to}
    className="group flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3.5 transition hover:border-teal-200 hover:bg-teal-50"
  >
    <span className="flex items-center gap-3 text-sm font-semibold text-slate-700">
      <span className="grid h-9 w-9 place-content-center rounded-lg bg-slate-100 text-teal-700">
        <Icon size={17} />
      </span>
      {label}
    </span>
    <ArrowRight
      className="text-slate-300 transition group-hover:translate-x-1 group-hover:text-teal-600"
      size={16}
    />
  </Link>
);

const LeaveRow = ({ request, showName }) => (
  <Link
    to="/leave"
    className="flex items-center justify-between gap-3 rounded-xl px-3 py-3 transition hover:bg-slate-50"
  >
    <div className="flex min-w-0 items-center gap-3">
      <div className="grid h-9 w-9 shrink-0 place-content-center rounded-full bg-teal-50 text-sm font-bold text-teal-700">
        {(showName ? request.employeeName : request.type)?.charAt(0)?.toUpperCase() || "?"}
      </div>
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-slate-700">
          {showName ? request.employeeName : `${request.type} · ${request.days} day(s)`}
        </p>
        <p className="truncate text-xs text-slate-500">
          {showName && `${request.type} · `}
          {formatDate(request.startDate)} – {formatDate(request.endDate)}
        </p>
      </div>
    </div>
    <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${leaveStatusClass[request.status]}`}>
      {request.status}
    </span>
  </Link>
);

const ChartTooltip = ({ active, payload }) => {
  if (!active || !payload?.length) return null;
  const { department, count } = payload[0].payload;
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm shadow-lg">
      <p className="font-semibold text-slate-800">{department}</p>
      <p className="text-slate-500">
        {count} employee{count === 1 ? "" : "s"}
      </p>
    </div>
  );
};

// Wraps long department names (e.g. "Digital Marketing") onto two lines under the bar.
const DepartmentTick = ({ x, y, payload }) => {
  const words = String(payload.value).split(" ");
  const middle = Math.ceil(words.length / 2);
  const lines = words.length > 1 && payload.value.length > 10
    ? [words.slice(0, middle).join(" "), words.slice(middle).join(" ")]
    : [payload.value];
  return (
    <text x={x} y={y + 14} textAnchor="middle" fill="var(--chart-axis)" fontSize={12}>
      {lines.map((line, index) => (
        <tspan key={line} x={x} dy={index === 0 ? 0 : 14}>
          {line}
        </tspan>
      ))}
    </text>
  );
};

const DepartmentChart = ({ employees }) => {
  const data = headcountByDepartment(employees);

  if (!data.length) {
    return (
      <EmptyState icon={BarChart3} title="No employees yet" description="Departments appear once employees are added." />
    );
  }

  return (
    <div className="h-72">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 24, right: 8, bottom: 4, left: -16 }}>
          <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
          <XAxis
            dataKey="department"
            interval={0}
            tickLine={false}
            axisLine={{ stroke: "var(--chart-grid)" }}
            height={44}
            tick={<DepartmentTick />}
          />
          <YAxis
            allowDecimals={false}
            tickLine={false}
            axisLine={false}
            width={44}
            tick={{ fill: "var(--chart-axis)", fontSize: 12 }}
          />
          <Tooltip cursor={{ fill: "var(--chart-grid)", opacity: 0.5 }} content={<ChartTooltip />} />
          {/* Bars grow up from the axis when the dashboard loads. */}
          <Bar
            dataKey="count"
            fill="var(--chart-bar)"
            radius={[4, 4, 0, 0]}
            maxBarSize={56}
            animationBegin={150}
            animationDuration={900}
            animationEasing="ease-out"
            activeBar={{ fillOpacity: 0.85 }}
          >
            <LabelList dataKey="count" position="top" fill="var(--chart-axis)" fontSize={12} fontWeight={600} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
};

const HrDashboard = ({ user }) => {
  const [loadedAt] = useState(() => Date.now());
  const [recruitmentOverview, setRecruitmentOverview] = useState({
    loading: true,
    unavailable: false,
    data: null,
  });
  const {
    data: [usersData, leaveData],
    isLoading,
    loadError,
    attempt,
    retry,
  } = useDashboardData(() => [getUsers(1, "all", 1000), getLeaveRequests()], []);
  useEffect(() => {
    let active = true;
    const loadRecruitmentOverview = async () => {
      try {
        const status = await getRecruitmentStatus();
        if (!status.data.data.firebase) {
          if (active) setRecruitmentOverview({ loading: false, unavailable: true, data: null });
          return;
        }
        const collections = [
          ["jobs", "recruitmentJobs"],
          ["candidates", "recruitmentCandidates"],
          ["applications", "recruitmentApplications"],
          ["interviews", "recruitmentInterviews"],
        ];
        const results = await Promise.all(collections.map(async ([key, collection]) => {
          const response = await getRecruitmentRows(collection, 1000);
          return [key, response.data.data || []];
        }));
        if (active) {
          setRecruitmentOverview({
            loading: false,
            unavailable: false,
            data: Object.fromEntries(results),
          });
        }
      } catch {
        if (active) setRecruitmentOverview({ loading: false, unavailable: false, failed: true, data: null });
      }
    };
    void loadRecruitmentOverview();
    return () => { active = false; };
  }, [attempt]);
  // Archived employees are not part of the headcount, matching the Employees list (QA B-7).
  const employees = directoryEmployees(usersData?.users || []);
  const leaveRequests = leaveData || [];
  // Attendance for today. If it cannot be loaded the tile says so instead of showing zeros.
  const [attendance, setAttendance] = useState({ loading: true, error: false, records: [] });
  useEffect(() => {
    let active = true;
    getAttendanceRecords()
      .then((response) => { if (active) setAttendance({ loading: false, error: false, records: response.data.data || [] }); })
      .catch(() => { if (active) setAttendance({ loading: false, error: true, records: [] }); });
    return () => { active = false; };
  }, [attempt]);
  // Every part of the page is asked for again, whichever one failed.
  const retryAll = () => {
    setRecruitmentOverview({ loading: true, unavailable: false, data: null });
    setAttendance({ loading: true, error: false, records: [] });
    retry();
  };

  const currentEmployeeId = user?._id ?? user?.id;
  // "Today" on this screen is today on this user's own calendar.
  const today = userDateOf(loadedAt);
  const newJoinerSince = loadedAt - NEW_JOINER_DAYS * 86400000;
  const activeEmployees = employees.filter((employee) => employee.status === "Active");
  const newJoiners = employees.filter(
    (employee) => employee.createdAt && new Date(employee.createdAt).getTime() >= newJoinerSince,
  );
  const onLeaveToday = employeesOnLeaveToday(leaveRequests, today);
  const attendanceToday = attendanceSummaryForDay(attendance.records, today);
  // HR's own requests are reviewed by Managers, so they are not HR approvals.
  const reviewable = leaveRequests.filter((request) => request.employeeId !== currentEmployeeId);
  const pendingLeave = reviewable.filter((request) => request.status === "Pending").length;
  // A number that was not loaded is never shown as 0.
  const show = (value) => (isLoading ? "…" : loadError ? "—" : value);
  const recruitment = recruitmentOverview.data;
  const openJobs = recruitment?.jobs.filter((job) => job.status === "Open").length || 0;
  const activeApplications = recruitment?.applications.filter(
    (application) => !["Hired", "Rejected", "Withdrawn"].includes(application.status),
  ).length || 0;
  const upcomingInterviews = recruitment?.interviews.filter((interview) =>
    interview.status !== "Cancelled" &&
    new Date(interview.scheduledAt || interview.interview_date || interview.scheduled_at).getTime() >= loadedAt,
  ).length || 0;

  // Nothing half-filled is shown: the loader stays until every part has answered.
  if (isLoading || attendance.loading || recruitmentOverview.loading) {
    return <Loading variant="screen" label="Loading your dashboard…" />;
  }

  return (
    <>
      {loadError && (
        <LoadError message={loadError} onRetry={retryAll} />
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Total headcount"
          value={show(employees.length)}
          detail="Employees in the directory"
          icon={Users}
          color="bg-teal-50 text-teal-700"
          to="/employees"
          isLoading={isLoading}
        />
        <StatCard
          label="Active employees"
          value={show(activeEmployees.length)}
          detail="Currently marked as active"
          icon={UserCheck}
          color="bg-emerald-50 text-emerald-700"
          to="/employees"
          isLoading={isLoading}
        />
        <StatCard
          label="New joiners"
          value={show(newJoiners.length)}
          detail={`Added in the last ${NEW_JOINER_DAYS} days`}
          icon={UserPlus}
          color="bg-blue-50 text-blue-700"
          to="/employees"
          isLoading={isLoading}
        />
        <StatCard
          label="Departures"
          value={show(employees.length - activeEmployees.length)}
          detail="Marked as not active"
          icon={UserMinus}
          color="bg-amber-50 text-amber-700"
          to="/employees"
          isLoading={isLoading}
        />
      </div>

      <Panel
        title="Recruitment overview"
        description="Jobs, candidates and applications in Recruitment."
        icon={BriefcaseBusiness}
        action={<PanelLink to="/recruitment/jobs">Open Recruitment</PanelLink>}
      >
        {recruitmentOverview.loading ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map((item) => <Skeleton key={item} className="h-20 w-full" />)}
          </div>
        ) : recruitmentOverview.failed ? (
          <LoadError message="Recruitment figures could not be loaded." onRetry={retryAll} />
        ) : recruitmentOverview.unavailable ? (
          <p role="status" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-800">
            Recruitment metrics are unavailable until the authenticated Firebase recruitment service is configured.
          </p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              ["Open jobs", openJobs, "Currently accepting applications", "/recruitment/jobs"],
              ["Candidates", recruitment.candidates.length, "Recruitment candidate records", "/recruitment/candidates"],
              ["Active applications", activeApplications, "Not hired, rejected or withdrawn", "/recruitment/candidates"],
              ["Upcoming interviews", upcomingInterviews, "Scheduled from now onward", "/recruitment/schedule-manage/all-interviews"],
            ].map(([label, value, detail, to]) => (
              <Link key={label} to={to} className="rounded-xl border border-slate-200 p-4 transition hover:border-teal-300">
                <p className="text-sm font-medium text-slate-500">{label}</p>
                <p className="mt-2 text-2xl font-bold text-slate-800">{value}</p>
                <p className="mt-1 text-xs text-slate-500">{detail}</p>
              </Link>
            ))}
          </div>
        )}
      </Panel>

      <div className="grid gap-6 xl:grid-cols-3">
        <Panel
          title="Headcount by department"
          description="All employees in the directory."
          icon={BarChart3}
          action={<PanelLink to="/employees">Directory</PanelLink>}
          className="xl:col-span-2"
        >
          {isLoading ? <Skeleton className="h-48 w-full" /> : loadError ? <p className="text-sm text-slate-500">Not available until the data loads.</p> : <DepartmentChart employees={employees} />}
        </Panel>

        <Panel title="Today at a glance" description={`${formatDate(today)} (${timeZoneLabel(getUserZone())})`} icon={Clock3}>
          <div className="space-y-3">
            <Link
              to="/leave"
              className="flex items-center justify-between rounded-xl border border-slate-200 px-4 py-3.5 transition hover:border-teal-200 hover:bg-teal-50"
            >
              <span className="flex items-center gap-3 text-sm font-medium text-slate-600">
                <FileText className="text-amber-700" size={18} />
                Leave approvals pending
              </span>
              <span className={`rounded-full px-3 py-1 text-sm font-bold ${pendingLeave ? "bg-amber-100 text-amber-700" : "bg-slate-100 text-slate-500"}`}>
                {show(pendingLeave)}
              </span>
            </Link>
            <div className="flex items-center justify-between rounded-xl border border-slate-200 px-4 py-3.5">
              <span className="flex items-center gap-3 text-sm font-medium text-slate-600">
                <CalendarDays className="text-blue-700" size={18} />
                On leave today
              </span>
              <span className="text-lg font-bold text-slate-800">{show(onLeaveToday)}</span>
            </div>
            {attendance.error ? (
              <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-amber-50 px-4 py-3 text-xs text-amber-800">
                <span>Attendance could not be loaded.</span>
                <button type="button" onClick={retryAll} className="font-semibold text-teal-700 hover:underline">Try again</button>
              </div>
            ) : attendance.loading ? (
              <Skeleton className="h-10 w-full" />
            ) : attendanceToday.total ? (
              <>
                {Object.entries(attendanceToday.counts).map(([label, count]) => (
                  <div key={label} className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-3" data-testid="attendance-today-row">
                    <span className="text-sm text-slate-600">{label}</span>
                    <span className="text-sm font-semibold text-slate-800">{count}</span>
                  </div>
                ))}
                <Link to="/attendance" className="block text-xs font-semibold text-teal-700 hover:underline">Attendance for today · {attendanceToday.total} record{attendanceToday.total === 1 ? "" : "s"}</Link>
              </>
            ) : (
              <p className="rounded-xl bg-slate-50 px-4 py-3 text-xs text-slate-500" data-testid="attendance-today-empty">
                No attendance records for today yet. Attendance is added on the <Link to="/attendance" className="font-semibold text-teal-700 hover:underline">Attendance page</Link>.
              </p>
            )}
          </div>
        </Panel>
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <Panel
          title="Recent leave requests"
          description="Latest requests across the organisation."
          icon={CalendarDays}
          action={<PanelLink to="/leave">View all</PanelLink>}
          className="xl:col-span-2"
        >
          {isLoading ? (
            <div className="space-y-3">
              {[0, 1, 2].map((key) => <Skeleton key={key} className="h-12 w-full" />)}
            </div>
          ) : loadError ? (
            <p className="text-sm text-slate-500">Not available until the data loads.</p>
          ) : reviewable.length ? (
            <div className="-mx-3 divide-y divide-slate-100">
              {reviewable.slice(0, 5).map((request) => (
                <LeaveRow key={request.id} request={request} showName />
              ))}
            </div>
          ) : (
            <EmptyState icon={CalendarDays} title="No leave requests yet" description="Requests from employees will appear here." />
          )}
        </Panel>

        <Panel title="Pending approvals" description="Items that need HR attention." icon={CheckCircle2}>
          <div className="space-y-3">
            <Link
              to="/leave"
              className="flex items-center justify-between rounded-xl border border-slate-200 px-4 py-3 transition hover:border-teal-200 hover:bg-teal-50"
            >
              <span className="text-sm font-medium text-slate-600">Leave requests</span>
              <span className={`rounded-full px-3 py-1 text-xs font-semibold ${pendingLeave ? "bg-amber-100 text-amber-700" : "bg-slate-100 text-slate-500"}`}>
                {show(pendingLeave)} pending
              </span>
            </Link>
          </div>
        </Panel>
      </div>

      <Panel title="Quick links" description="Jump straight to common HR tasks." icon={Sparkles}>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <QuickLink label="Recruitment management" to="/recruitment" icon={BriefcaseBusiness} />
          <QuickLink label="Employee records" to="/employees" icon={IdCardLanyard} />
          <QuickLink label="Leave management" to="/leave" icon={CalendarDays} />
          <QuickLink label="Attendance" to="/attendance" icon={Clock3} />
          <QuickLink label="Payroll & payslips" to="/payslip" icon={CreditCard} />
          <QuickLink label="Offer letter template" to="/templates" icon={FileSignature} />
          <QuickLink label="Service letter template" to="/templates" icon={FileText} />
        </div>
      </Panel>
    </>
  );
};

const Dashboard = () => {
  const user = getUser();
  const firstName = user?.name?.trim()?.split(" ")[0] || "there";
  const actions = [
    ["/employees", "Manage employees", Users],
    ["/leave", "Review leave", CheckCircle2],
  ];

  return (
    <UserLayout>
      <div className="space-y-6">
        <section className="relative overflow-hidden rounded-3xl bg-linear-to-br from-slate-900 via-slate-800 to-teal-700 p-6 text-white shadow-lg sm:p-8">
          <div className="pointer-events-none absolute -right-16 -top-20 h-64 w-64 rounded-full bg-teal-400/20 blur-3xl" aria-hidden="true" />
          <div className="pointer-events-none absolute -bottom-24 right-40 h-56 w-56 rounded-full bg-emerald-400/10 blur-3xl" aria-hidden="true" />
          <div className="relative flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="rounded-full bg-white/15 px-3 py-1 font-semibold text-teal-100">
                  HR
                </span>
                <span className="text-slate-300">{formatDate(userToday())}</span>
              </div>
              <h1 className="mt-4 text-3xl font-bold tracking-tight sm:text-4xl">
                {greeting()}, {firstName}
              </h1>
              <p className="mt-2 max-w-xl text-slate-300">
                Here is your workforce overview for today.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              {actions.map(([to, label, Icon], index) => (
                <Link
                  key={to}
                  to={to}
                  className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition ${
                    index === 0
                      ? "bg-[#ffffff] text-[#0f172a] hover:bg-[#f0fdfa]"
                      : "border border-white/20 text-white hover:bg-white/10"
                  }`}
                >
                  <Icon size={17} />
                  {label}
                </Link>
              ))}
            </div>
          </div>
        </section>

        <DashboardClocks />

        <HrDashboard user={user} />
      </div>
    </UserLayout>
  );
};

export default Dashboard;
