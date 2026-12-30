// What each settings category shows. Existing settings components are reused as they are, so
// there is one place where each setting is stored and edited.
import { useEffect, useState } from "react";
import { BellRing, Building2, CalendarClock, ClipboardList, FileSignature, KeyRound, ListChecks, Moon, ShieldCheck, Sparkles, Sun, UserRound, Users, Zap, Download } from "lucide-react";
import { getRecruitmentStatus } from "../../api/recruitmentApi";
import { getEmployeeOptions } from "../../api/userApi";
import ChangePasswordDialog from "../ChangePasswordDialog";
import ProviderStatusPanel from "../ProviderStatusPanel";
import RecruitmentEmailSettings from "../RecruitmentEmailSettings";
import RecruitmentEmailTemplates from "../RecruitmentEmailTemplates";
import { CollapseGroup } from "../ui/Collapsible";
import ReminderSettings from "../ReminderSettings";
import Button from "../ui/Button";
import { useTheme } from "../../utils/theme";
import { Group, LinkRow, Row, State } from "./SettingsParts";
import InterviewSchedulingSettings from "./InterviewSchedulingSettings";
import DepartmentSettings from "./DepartmentSettings";
import HrAccessSection from "./HrAccessSection";
import NotificationSoundSetting from "./NotificationSoundSetting";
import TimeZoneSetting from "./TimeZoneSetting";
import { Loading } from "../ui/Loader";

// Loads once and reports loading / failure in plain words.
const useLoaded = (load) => {
  const [state, setState] = useState({ loading: true, data: null, error: "" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    load()
      .then((response) => { if (active) setState({ loading: false, data: response.data.data, error: "" }); })
      .catch((error) => { if (active) setState({ loading: false, data: null, error: error.response?.data?.message || "This could not be loaded." }); });
    return () => { active = false; };
  }, [load, attempt]);
  return { ...state, retry: () => { setState({ loading: true, data: null, error: "" }); setAttempt((count) => count + 1); } };
};

const Loaded = ({ state, children }) => {
  if (state.loading) return <Loading variant="centre" label="Loading settings…" />;
  if (state.error) return <div role="alert" className="alert alert-error flex flex-wrap items-center justify-between gap-2"><span>{state.error}</span><Button size="sm" variant="secondary" onClick={state.retry}>Try again</Button></div>;
  return children(state.data);
};

const General = () => {
  const [theme, toggle] = useTheme();
  return (
    <>
      <Group title="Appearance">
        <Row icon={theme === "dark" ? Moon : Sun} title="Dark mode" description="Remembered on this device.">
          <Button size="sm" variant="secondary" onClick={toggle} aria-pressed={theme === "dark"}>{theme === "dark" ? "Turn off" : "Turn on"}</Button>
        </Row>
      </Group>
      <TimeZoneSetting />
      <NotificationSoundSetting />
      <Group title="Company">
        <LinkRow to="/templates" icon={FileSignature} title="Company details, logo and signature" description="Used on offer letters, service letters and payslips." />
        <LinkRow to="/profile" icon={UserRound} title="My profile" description="Your photo and account details." />
      </Group>
    </>
  );
};

const Security = () => {
  const [changing, setChanging] = useState(false);
  return (
    <>
      <Group title="Your account">
        <Row icon={KeyRound} title="Password" description="Change the password you sign in with."><Button size="sm" onClick={() => setChanging(true)}>Change password</Button></Row>
      </Group>
      <Group title="Permissions">
        <Row icon={Users} title="Who can sign in" description="Only employee records with the HR role and an Active status, linked to a sign-in account, can use this system." />
        <Row icon={ShieldCheck} title="Sensitive details" description="Bank account numbers stay hidden until you re-enter your password." />
        <LinkRow to="/employees" icon={UserRound} title="Roles and status" description="Change an employee's role or status in Employee Management." />
      </Group>
      <HrAccessSection />
      {changing && <ChangePasswordDialog onClose={() => setChanging(false)} />}
    </>
  );
};

const Employees = () => {
  const options = useLoaded(getEmployeeOptions);
  return (
    <>
      <Group title="Manage">
        <LinkRow to="/employees" icon={Users} title="Employee directory" description="Add, edit and export employees." />
        <LinkRow to="/employees" icon={Download} title="Import employees" description="Use the Import button in Employee Management (CSV or Excel)." />
        <LinkRow to="/settings/departments" icon={Building2} title="Departments" description="Add, rename and review the departments used on employee and job forms." />
      </Group>
      <Loaded state={options}>
        {(data) => (
          <Group title="Lists used on employee forms (view only; departments are managed under Departments)">
            {[["Roles", data.roles], ["Countries of employment", (data.countries || []).map((country) => country.name)]].map(([label, values]) => (
              <Row key={label} icon={ListChecks} title={label} description={values?.length ? values.join(", ") : "None listed."} />
            ))}
          </Group>
        )}
      </Loaded>
    </>
  );
};

const Leave = () => (
  <Group>
    <p className="px-4 pt-3 text-sm text-slate-600" data-testid="leave-settings-note">Leave is set up on the Leave page itself, so these two links open it. Nothing is changed from this screen.</p>
    <LinkRow to="/leave?tab=policies" icon={ClipboardList} title="Open leave types and policies" description="Review the company leave policy." />
    <LinkRow to="/leave" icon={CalendarClock} title="Open leave requests" description="Review, approve or decline requests." />
  </Group>
);

// The mailbox settings that used to be the separate "Recruitment Email Settings" page.
// The status banner reads the server once when it appears, so it is shown again after every save (QA S-10).
const Email = () => {
  const [savedVersion, setSavedVersion] = useState(0);
  return (
  <>
    <ProviderStatusPanel key={savedVersion} channels={["email"]} />
    <RecruitmentEmailSettings onSaved={() => setSavedVersion((value) => value + 1)} />
    <Group title="Candidate emails">
      <LinkRow to="/settings/automation" icon={Zap} title="Email automation and templates" description="Application and interview invitation emails, and what has been sent." />
      <LinkRow to="/settings/reminders" icon={BellRing} title="Interview reminders" description="Reminders to HR and candidates." />
    </Group>
  </>
  );
};

const Automation = () => <CollapseGroup><RecruitmentEmailTemplates /></CollapseGroup>;

const Reminders = () => <ReminderSettings />;

const Ai = () => {
  const status = useLoaded(getRecruitmentStatus);
  return (
    <Loaded state={status}>
      {(data) => (
        <>
          <Group title="CV analysis">
            <Row icon={Sparkles} title="CV review" description={data.cvReview?.provider ? `${data.cvReview.provider} compares a CV with your jobs.` : "Compares a CV with your jobs."}><State on={Boolean(data.cvReview?.configured ?? data.groq)} /></Row>
            <Row icon={Sparkles} title="CV summary" description={data.aiSummary?.provider ? `${data.aiSummary.provider} writes the short summary.` : "Writes the short summary."}><State on={Boolean(data.aiSummary?.configured ?? data.groq)} /></Row>
            <Row icon={CalendarClock} title="Automatic analysis" description="Whether new CVs are analysed without anyone asking."><State on={data.aiAutomaticAnalysis !== false} onText="On" offText="Off" /></Row>
          </Group>
          <p className="alert alert-info">AI results are decision support only. HR reads each CV and makes the decision. Keys are set on the server and are never shown here.</p>
        </>
      )}
    </Loaded>
  );
};

const Integrations = () => (
  <>
    <ProviderStatusPanel channels={["email", "whatsapp", "ai"]} />
    <p className="alert alert-info">Passwords and keys are stored on the server. This page shows only whether each connection is set up.</p>
  </>
);

export const SECTION_VIEWS = {
  general: General, security: Security, employees: Employees, departments: DepartmentSettings, leave: Leave,
  email: Email, automation: Automation, reminders: Reminders, "interview-scheduling": InterviewSchedulingSettings, ai: Ai, integrations: Integrations,
};
