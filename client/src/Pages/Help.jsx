// The user guide: module cards in the order of the sidebar, each module's topics, and search. The
// open module or topic is in the address, so the browser's Back button works and a topic can be
// bookmarked.
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowLeft, ArrowRight, Banknote, Bell, BookOpen, BriefcaseBusiness, ChevronDown, ChevronRight, CircleHelp, ClipboardList, CreditCard,
  FileSignature, FolderOutput, IdCardLanyard, LayoutDashboard, Search, Settings, Sparkles, Timer, Wallet,
} from "lucide-react";
import UserLayout from "../layouts/UserLayout";
import PublicSite from "../components/public/PublicSite";
import { Curve, Orb } from "../components/public/Shapes";
import { followPointer, order, settle } from "../components/public/motion";
import "./Help.css";
import { isLoggedIn } from "../utils/auth";
import Modal from "../components/ui/Modal";
import { EmptyState } from "../components/ui/Kit";
import { findTopic, HELP_MODULES, HELP_TOPICS, POPULAR, searchTopics } from "../help/helpContent";

const ICONS = {
  start: Sparkles, dashboard: LayoutDashboard, recruitment: BriefcaseBusiness, employees: IdCardLanyard, "work-reports": ClipboardList,
  attendance: Timer, leave: FolderOutput, salary: Banknote, payroll: CreditCard, letters: FileSignature, expenses: Wallet, notifications: Bell, settings: Settings,
};
const card = "hc-panel rounded-3xl bg-white shadow-sm ring-1 ring-slate-200/70";
const focusRing = "focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500";

const Heading = ({ children }) => <h3 className="mb-2 mt-6 text-xs font-bold uppercase tracking-wide text-slate-500">{children}</h3>;

// “Add employee” in a sentence looks like the thing to press.
const WithButtons = ({ text }) => text.split(/(“[^”]*”)/).map((part, index) => (part.startsWith("“")
  ? <span key={index} className="mx-0.5 inline-block rounded-md border border-teal-300 bg-teal-50 px-1.5 text-[13px] font-semibold text-teal-900">{part.slice(1, -1)}</span>
  : part));

function Flow({ steps, label }) {
  return (
    <ol className="flex flex-col gap-1.5 sm:flex-row sm:flex-wrap sm:items-center" aria-label={label}>
      {steps.map((step, index) => (
        <li key={step} className="flex flex-col items-center gap-1.5 sm:flex-row">
          {index > 0 && <ChevronRight size={16} className="rotate-90 text-teal-600 sm:rotate-0" aria-hidden="true" />}
          <span className="w-full rounded-xl border border-teal-200 bg-teal-50 px-3 py-2 text-center text-xs font-bold text-teal-900 sm:w-auto">{step}</span>
        </li>
      ))}
    </ol>
  );
}

function Task({ task, startsOpen }) {
  return (
    <details className="group rounded-xl border border-slate-200" open={startsOpen}>
      <summary className={`flex cursor-pointer list-none items-center justify-between gap-2 rounded-xl px-4 py-3 text-sm font-bold text-slate-800 ${focusRing}`}>
        <span>How to: {task.title}</span>
        <ChevronDown size={16} className="shrink-0 transition group-open:rotate-180" aria-hidden="true" />
      </summary>
      <ol className="space-y-0 px-4 pb-4">
        {task.items.map((item, index) => (
          <li key={item} className="relative flex gap-3 pb-3 last:pb-0">
            {index < task.items.length - 1 && <span className="absolute left-[11px] top-6 h-[calc(100%-1.5rem)] w-0.5 bg-teal-200" aria-hidden="true" />}
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-teal-700 text-xs font-bold text-white" aria-hidden="true">{index + 1}</span>
            <span className="pt-0.5 text-sm leading-relaxed text-slate-700"><WithButtons text={item} /></span>
          </li>
        ))}
      </ol>
      {task.result && <p className="mx-4 mb-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900"><strong>Then:</strong> {task.result}</p>}
    </details>
  );
}

function Topic({ topic, onOpen, previous, next, signedIn }) {
  const [zoomed, setZoomed] = useState(false);
  return (
    <article data-testid={`help-${topic.id}`} className={`${card} min-w-0 p-5 sm:p-6`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 className="text-xl font-bold text-slate-800">{topic.title}</h2>
        {signedIn && topic.path && <Link to={topic.path} className="action-btn">Open this page<ArrowRight size={14} aria-hidden="true" /></Link>}
      </div>
      <p className="mt-1 text-base leading-relaxed text-slate-600">{topic.purpose}</p>

      {topic.flow && <div className="mt-4"><Flow steps={topic.flow} label={`Order of steps: ${topic.title}`} /></div>}

      {topic.image && (
        <figure className="mt-4">
          <button type="button" onClick={() => setZoomed(true)} className={`block w-full max-w-2xl overflow-hidden rounded-xl border border-slate-200 ${focusRing}`} aria-label={`Enlarge picture: ${topic.image.caption}`}>
            <img src={topic.image.src} alt={topic.image.caption} loading="lazy" className="w-full" />
          </button>
          <figcaption className="mt-1 text-xs text-slate-500">{topic.image.caption} · press to enlarge</figcaption>
        </figure>
      )}
      {zoomed && (
        <Modal title={topic.image.caption} size="xl" onClose={() => setZoomed(false)}>
          <img src={topic.image.src} alt={topic.image.caption} className="w-full rounded-xl" />
        </Modal>
      )}

      {topic.shows && (
        <>
          <Heading>What you see</Heading>
          <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed text-slate-700">{topic.shows.map((item) => <li key={item}>{item}</li>)}</ul>
        </>
      )}

      {topic.steps && (
        <>
          <Heading>Step by step</Heading>
          <div className="space-y-2">{topic.steps.map((task, index) => <Task key={task.title} task={task} startsOpen={index === 0} />)}</div>
        </>
      )}

      {topic.buttons && (
        <>
          <Heading>Buttons</Heading>
          <dl className="grid gap-2 sm:grid-cols-2">
            {topic.buttons.map(([name, does]) => (
              <div key={name} className="rounded-xl border border-slate-200 p-3">
                <dt className="inline-block rounded-lg bg-teal-700 px-2.5 py-1 text-xs font-bold text-white">{name}</dt>
                <dd className="mt-1.5 text-sm text-slate-600">{does}</dd>
              </div>
            ))}
          </dl>
        </>
      )}

      {topic.statuses && (
        <>
          <Heading>What the statuses mean</Heading>
          <dl className="space-y-1.5">
            {topic.statuses.map(([name, means]) => (
              <div key={name} className="flex flex-wrap items-center gap-2 text-sm">
                <dt className="rounded-full border border-slate-300 bg-slate-50 px-3 py-0.5 text-xs font-bold text-slate-800">{name}</dt>
                <dd className="text-slate-600">{means}</dd>
              </div>
            ))}
          </dl>
        </>
      )}

      {topic.rules && (
        <>
          <Heading>Good to know</Heading>
          <ul className="space-y-1.5">{topic.rules.map((rule) => <li key={rule} className="rounded-xl border-l-4 border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-900">{rule}</li>)}</ul>
        </>
      )}

      {topic.faq && (
        <>
          <Heading>Common questions</Heading>
          <div className="space-y-2">
            {topic.faq.map(([question, answer]) => (
              <details key={question} className="group rounded-xl border border-slate-200">
                <summary className={`flex cursor-pointer list-none items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-slate-800 ${focusRing}`}>
                  <CircleHelp size={16} className="shrink-0 text-teal-700" aria-hidden="true" />
                  <span className="flex-1">{question}</span>
                  <ChevronDown size={15} className="shrink-0 transition group-open:rotate-180" aria-hidden="true" />
                </summary>
                <p className="px-4 pb-3 pl-10 text-sm leading-relaxed text-slate-600"><WithButtons text={answer} /></p>
              </details>
            ))}
          </div>
        </>
      )}

      {topic.related && (
        <>
          <Heading>Related help</Heading>
          <div className="flex flex-wrap gap-2">
            {topic.related.map(findTopic).filter(Boolean).map((other) => (
              <button key={other.id} type="button" onClick={() => onOpen(other.id)} className={`rounded-full border border-slate-300 px-3 py-1 text-xs font-semibold text-slate-700 hover:border-teal-500 hover:bg-teal-50 ${focusRing}`}>{other.title}</button>
            ))}
          </div>
        </>
      )}

      <nav aria-label="Previous and next help topic" className="mt-6 flex flex-wrap justify-between gap-2 border-t border-slate-100 pt-4">
        {previous ? <button type="button" onClick={() => onOpen(previous.id)} className="action-btn"><ArrowLeft size={14} aria-hidden="true" />Back: {previous.title}</button> : <span />}
        {next && <button type="button" onClick={() => onOpen(next.id)} className="action-btn">Next: {next.title}<ArrowRight size={14} aria-hidden="true" /></button>}
      </nav>
    </article>
  );
}

function ModuleCard({ module, onOpen, index }) {
  const Icon = ICONS[module.id];
  return (
    <button type="button" data-testid={`help-module-${module.id}`} onClick={() => onOpen(module.topics[0].id)} style={order(index)} onPointerMove={followPointer} onPointerLeave={settle} className={`hc-card group flex items-start gap-4 p-5 text-left ${focusRing}`}>
      <span className="hc-icon"><Icon size={22} aria-hidden="true" /></span>
      <span className="min-w-0">
        <span className="block text-base font-bold text-slate-800">{module.title}</span>
        <span className="mt-0.5 block text-sm text-slate-600">{module.summary}</span>
        <span className="mt-1.5 block text-xs font-semibold text-teal-700">{module.topics.length} topic{module.topics.length === 1 ? "" : "s"}</span>
      </span>
    </button>
  );
}

export default function Help() {
  const signedIn = isLoggedIn();
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const topic = findTopic(params.get("topic"));
  const results = searchTopics(query);
  const open = (id) => {
    setQuery("");
    setParams(id ? { topic: id } : {});
    // The new topic starts at the top of the page.
    window.scrollTo({ top: 0 });
  };
  const module = topic && HELP_MODULES.find((item) => item.id === topic.moduleId);
  const at = topic ? HELP_TOPICS.findIndex((item) => item.id === topic.id) : -1;

  const hero = (
    <section className="help-hero" data-night data-rest>
      <Orb tone="teal" size="9rem" style={{ right: "-2.5rem", top: "-2.5rem" }} depth={0.35} />
      <Orb tone="navy" size="6rem" style={{ left: "-2rem", bottom: "1rem" }} depth={0.8} delay={-3} />
      <div className="help-hero-body">
        <h1 className="help-title">Help</h1>
        <p className="help-lead">{signedIn ? "Pick a part of the HRMS, or search for what you want to do." : "Help for the HR team. Pick a part of the HRMS, or search. Using the pages it describes needs an HR sign-in."}</p>
        <label className="help-search">
          <span className="sr-only">Search the guide</span>
          <Search size={18} className="help-search-icon" aria-hidden="true" />
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search, for example “payslip” or “leave link”" />
        </label>
        {signedIn && <Link to="/dashboard" className="help-back"><ArrowLeft size={15} aria-hidden="true" />Back to Dashboard</Link>}
      </div>
      {!signedIn && <Curve />}
    </section>
  );

  const content = (
      <div className="space-y-6">
        <p className="sr-only" role="status">{query.trim() ? `${results.length} topics found` : ""}</p>

        {query.trim() ? (
          results.length ? (
            <ul className={`${card} divide-y divide-slate-100 overflow-hidden`} data-testid="help-results">
              {results.map((item) => (
                <li key={item.id}>
                  <button type="button" onClick={() => open(item.id)} className={`block w-full px-4 py-3 text-left hover:bg-teal-50 ${focusRing}`}>
                    <span className="block text-xs font-semibold text-teal-700">{item.moduleTitle}</span>
                    <span className="block text-sm font-bold text-slate-800">{item.title}</span>
                    <span className="block text-sm text-slate-500">{item.purpose}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : <EmptyState icon={BookOpen} title="No help topic matches." onClear={() => setQuery("")}>Try one or two shorter words.</EmptyState>
        ) : !topic ? (
          <>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" data-testid="help-modules">
              {[...HELP_MODULES.filter((item) => !item.start), ...HELP_MODULES.filter((item) => item.start)].map((item, index) => <ModuleCard key={item.id} module={item} index={index} onOpen={open} />)}
            </div>
            <section className={`${card} p-5`} aria-labelledby="help-popular">
              <h2 id="help-popular" className="text-sm font-bold text-slate-800">Common questions</h2>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {POPULAR.map(([question, id]) => (
                  <button key={id} type="button" onClick={() => open(id)} className={`flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2.5 text-left text-sm font-medium text-slate-700 hover:border-teal-500 hover:bg-teal-50 ${focusRing}`}>
                    <CircleHelp size={16} className="shrink-0 text-teal-700" aria-hidden="true" />{question}
                  </button>
                ))}
              </div>
            </section>
          </>
        ) : (
          <>
            <nav aria-label="Where you are in Help" className="flex flex-wrap items-center gap-1.5 text-sm">
              <button type="button" onClick={() => open("")} className={`rounded-lg px-2 py-1 font-semibold text-teal-700 hover:underline ${focusRing}`}>All help</button>
              <ChevronRight size={14} className="text-slate-400" aria-hidden="true" />
              <span className="font-semibold text-slate-700">{module.title}</span>
              <ChevronRight size={14} className="text-slate-400" aria-hidden="true" />
              <span className="text-slate-500">{topic.title}</span>
            </nav>
            <div className="grid items-start gap-5 lg:grid-cols-[16rem_minmax(0,1fr)]">
              <nav aria-label={`${module.title} topics`} className={`${card} p-3 lg:sticky lg:top-4`}>
                <label className="block lg:hidden">
                  <span className="mb-1 block text-xs font-semibold text-slate-600">Topics in {module.title}</span>
                  <select className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm" value={topic.id} onChange={(event) => open(event.target.value)}>
                    {module.topics.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
                  </select>
                </label>
                <ul className="hidden max-h-[calc(100dvh-3.5rem)] space-y-0.5 overflow-y-auto lg:block">
                  {module.topics.map((item) => (
                    <li key={item.id}>
                      <button type="button" aria-current={item.id === topic.id ? "page" : undefined} onClick={() => open(item.id)} className={`w-full rounded-lg px-3 py-2 text-left text-sm ${focusRing} ${item.id === topic.id ? "bg-teal-700 font-bold text-white" : "text-slate-700 hover:bg-teal-50"}`}>{item.title}</button>
                    </li>
                  ))}
                </ul>
              </nav>
              <Topic key={topic.id} topic={topic} onOpen={open} signedIn={signedIn} previous={HELP_TOPICS[at - 1]} next={HELP_TOPICS[at + 1]} />
            </div>
          </>
        )}
      </div>
  );

  // Signed in: inside the app, with its menu. Signed out: the public site, asking nothing of the server.
  if (signedIn) {
    return (
      <UserLayout>
        <div className="help-skin help-app space-y-6">{hero}{content}</div>
      </UserLayout>
    );
  }
  return (
    <PublicSite className="help" current="help">
      <div className="help-skin">
        {hero}
        <div className="wrap lift py-10">{content}</div>
      </div>
    </PublicSite>
  );
}
