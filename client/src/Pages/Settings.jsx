// Main Settings, arranged like a phone's settings: pick a category to see only its settings.
import PageHeader from "../components/ui/PageHeader";
import BackButton from "../components/ui/BackButton";
import { Link, Navigate, useLocation, useParams } from "react-router-dom";
import { ArrowLeft, BellRing, Building2, CalendarClock, FolderOutput, Mail, PlugZap, Settings2, ShieldCheck, Sparkles, Users, Zap } from "lucide-react";
import UserLayout from "../layouts/UserLayout";
import { Group, LinkRow } from "../components/settings/SettingsParts";
import { SECTION_VIEWS } from "../components/settings/SettingsSections";
import { getRole } from "../utils/auth";
import { OLD_SETTINGS_IDS, findSettingsSection, settingsGroupsFor } from "../utils/settingsSections";

const ICONS = {
  general: [Settings2, "bg-slate-100 text-slate-700"], security: [ShieldCheck, "bg-emerald-50 text-emerald-700"],
  employees: [Users, "bg-teal-50 text-teal-700"], departments: [Building2, "bg-cyan-50 text-cyan-700"], leave: [FolderOutput, "bg-amber-50 text-amber-800"],
  email: [Mail, "bg-blue-50 text-blue-700"], automation: [Zap, "bg-indigo-50 text-indigo-700"], reminders: [BellRing, "bg-sky-50 text-sky-700"],
  "interview-scheduling": [CalendarClock, "bg-teal-50 text-teal-700"],
  ai: [Sparkles, "bg-purple-50 text-purple-700"], integrations: [PlugZap, "bg-slate-100 text-slate-700"],
};

export default function Settings() {
  const { section } = useParams();
  const { hash } = useLocation();
  const role = getRole();

  // Old links such as /settings#recruitment still work.
  if (!section && hash === "#recruitment") return <Navigate to="/settings/email" replace />;
  if (section in OLD_SETTINGS_IDS) return <Navigate to={`/settings/${OLD_SETTINGS_IDS[section]}`.replace(/\/$/, "")} replace />;
  const current = section ? findSettingsSection(section, role) : null;
  if (section && !current) return <Navigate to="/settings" replace />;
  const View = current ? SECTION_VIEWS[current.id] : null;

  return (
    <UserLayout>
      <main className="space-y-6">
        {current ? (
          <>
            <Link to="/settings" className="inline-flex items-center gap-1.5 rounded-lg px-1 py-1 text-sm font-semibold text-teal-700 hover:underline">
              <ArrowLeft size={16} aria-hidden="true" />Main Settings
            </Link>
            <PageHeader title={current.title} description={current.description} />
            <div key={current.id} className="row-in space-y-5"><View /></div>
          </>
        ) : (
          <>
            <BackButton />
            <PageHeader title="Settings" description="Choose a category." />
            <div className="row-in space-y-5">
              {!settingsGroupsFor(role).length && <p className="alert alert-info">There are no settings for your role.</p>}
              {settingsGroupsFor(role).map((group) => (
                <Group key={group.title} title={group.title}>
                  {group.sections.map((item) => (
                    <LinkRow key={item.id} to={`/settings/${item.id}`} icon={ICONS[item.id][0]} tone={ICONS[item.id][1]} title={item.title} description={item.description} />
                  ))}
                </Group>
              ))}
            </div>
          </>
        )}
      </main>
    </UserLayout>
  );
}
