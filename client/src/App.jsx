
import { BrowserRouter, Routes, Route, Navigate, useLocation, Outlet } from "react-router-dom";
import PageErrorBoundary from "./components/PageErrorBoundary";

import Home from "./Pages/Home";
import AuthLayout from "./components/public/AuthLayout";
import Login from "./Pages/Login";
import Dashboard from "./Pages/Dashboard";
import Employees from "./Pages/Employees";
import EmployeeDetails from "./Pages/EmployeeDetails";
import EmployeeEdit from "./Pages/EmployeeEdit";
import Leave from "./Pages/Leave";
import Payslip from "./Pages/Payslip";
import SalaryTerms from "./Pages/SalaryTerms";
import ForgotPassword from "./Pages/ForgotPassword";
import ResetPassword from "./Pages/ResetPassword";
import Attendance from "./Pages/Attendance";
import Performance from "./Pages/Performance";
import Templates from "./Pages/Templates";
import ExpenseTracker from "./Pages/ExpenseTracker";
import Help from "./Pages/Help";
import Profile from "./Pages/Profile";
import Recruitment from "./Pages/Recruitment";
import Notifications from "./Pages/Notifications";
import Settings from "./Pages/Settings";
import ReportUpload from "./Pages/ReportUpload";
import LeaveRequest from "./Pages/LeaveRequest";
import SalaryConfirmation from "./Pages/SalaryConfirmation";
import FirstPassword from "./Pages/FirstPassword";
import DialogKeys from "./components/ui/DialogKeys";
import Assessment from "./Pages/Assessment";
import MonthlyReports from "./Pages/MonthlyReports";
import MicrosoftConnect from "./Pages/MicrosoftConnect";

import { ToastContainer } from "react-toastify";
import ConfirmHost from "./components/ui/ConfirmHost";
import { useTheme } from "./utils/theme";
import { useZoneVersion } from "./utils/userTime";
import ProtectedRoute from "./components/ProtectedRoute";
import { isLoggedIn } from "./utils/auth";

const HR_ROLES = ["HR"];

// Cleared when the address changes, so one broken page does not block the others.
const PageGuard = ({ children }) => <PageErrorBoundary path={useLocation().pathname}>{children}</PageErrorBoundary>;

// The user guide is public. Someone who is signed in still gets the usual sign-in checks and the menu.
const HelpAccess = () => {
  useLocation(); // Asks again after moving around, so signing out is noticed.
  return isLoggedIn() ? <ProtectedRoute roles={HR_ROLES} /> : <Outlet />;
};

function App() {
  const [theme] = useTheme();
  // Redraws the open page when the user picks another time zone. Nothing is remounted, so what has
  // been typed or selected on the page stays.
  useZoneVersion();
  return (
    <>
      <BrowserRouter>
        {/* Every notification: one place, one style, always dismissible. */}
        <ToastContainer className="hr-toasts" position="top-center" theme={theme} newestOnTop limit={4} pauseOnHover pauseOnFocusLoss draggable closeOnClick={false} />

        <PageGuard>
        <Routes>
          {/* Public routes */}
          <Route path="/" element={<Home />} />
          {/* One frame for sign-in and the password pages, so moving between them flows. */}
          <Route element={<AuthLayout />}>
            <Route path="/login" element={<Login />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/reset-password" element={<ResetPassword />} />
          </Route>
          {/* An employee's private monthly report upload link (no account) */}
          <Route path="/report-upload" element={<ReportUpload />} />
          {/* Public: the employee's leave page; a private link and an emailed code grant access. */}
          <Route path="/leave-request" element={<LeaveRequest />} />
          {/* Public: the employee's own salary statement, opened the same way. */}
          <Route path="/salary-confirmation" element={<SalaryConfirmation />} />
          <Route path="/first-password" element={<FirstPassword />} />
          {/* A candidate's private assessment link (no account) */}
          <Route path="/assessment" element={<Assessment />} />

          {/* The user guide holds no company records, so it needs no sign-in. */}
          <Route element={<HelpAccess />}>
            <Route path="/help" element={<Help />} />
          </Route>

          {/* HR-only routes */}
          <Route element={<ProtectedRoute roles={HR_ROLES} />}>
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/profile" element={<Profile />} />
            <Route path="/notifications" element={<Notifications />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/settings/:section" element={<Settings />} />

            <Route path="/employees" element={<Employees />} />
            <Route path="/employees/:id" element={<EmployeeDetails />} />
            <Route path="/employees/:id/edit" element={<EmployeeEdit />} />
            <Route path="/work-reports" element={<MonthlyReports />} />
            <Route path="/oauth/microsoft" element={<MicrosoftConnect />} />

            <Route path="/attendance" element={<Attendance />} />
            <Route path="/leave" element={<Leave />} />

            {/* Temporarily retained until final module review */}
            <Route path="/performance" element={<Performance />} />

            <Route path="/payslip" element={<Payslip />} />
            <Route path="/salary" element={<SalaryTerms />} />
            <Route path="/templates" element={<Templates />} />
            <Route path="/expenses" element={<ExpenseTracker />} />
            <Route
              path="/recruitment"
              element={<Navigate to="/recruitment/overview" replace />}
            />
            <Route
              path="/recruitment/settings"
              element={<Navigate to="/settings/email" replace />}
            />
            <Route
              path="/recruitment/email-settings"
              element={<Navigate to="/settings/email" replace />}
            />
            <Route path="/recruitment/*" element={<Recruitment />} />
          </Route>

          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
        </PageGuard>
      </BrowserRouter>
      <ConfirmHost />
      <DialogKeys />
    </>
  );
}

export default App;