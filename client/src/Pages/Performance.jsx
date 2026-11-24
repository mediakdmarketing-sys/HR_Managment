import { ClipboardList } from "lucide-react";
import PageHeader from "../components/ui/PageHeader";
import UserLayout from "../layouts/UserLayout";
import BackButton from "../components/ui/BackButton";

// Performance & Training is not built yet. The earlier page showed made-up goals, courses and people
// as if they were real employee records (QA B-4 / TC-NI-001), so it was replaced by this honest notice.
// What the module should do is an owner decision, listed in HRMS_FIXING_PROGRESS_TRACKER_2026-12-16.md.
function Performance() {
  return (
    <UserLayout>
      <main className="space-y-6">
        <BackButton />
        <PageHeader title="Performance & Training" description="Reviews and training records for your team." />
        <section className="rounded-2xl bg-white p-8 text-center shadow-sm ring-1 ring-slate-200/70" data-testid="performance-not-available">
          <ClipboardList className="mx-auto h-10 w-10 text-slate-400" aria-hidden="true" />
          <h2 className="mt-4 text-lg font-bold text-slate-800">This module is not available yet</h2>
          <p className="mx-auto mt-2 max-w-xl text-sm text-slate-600">
            Goals, reviews and training records for employees are not set up in this system, so nothing is shown here
            rather than showing information that is not real.
          </p>
        </section>
      </main>
    </UserLayout>
  );
}

export default Performance;
