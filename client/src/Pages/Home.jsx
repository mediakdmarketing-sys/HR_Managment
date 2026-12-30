import { useEffect, useState } from "react";
import {
  Banknote,
  Bell,
  BriefcaseBusiness,
  CalendarCheck,
  Check,
  CircleHelp,
  ClipboardList,
  CreditCard,
  FileSignature,
  FileSpreadsheet,
  IdCardLanyard,
  LayoutDashboard,
  Link2,
  LockKeyhole,
  Mail,
  ShieldCheck,
  Timer,
  UserRoundSearch,
  Wallet,
} from "lucide-react";
import { Link } from "react-router-dom";
import PublicSite from "../components/public/PublicSite";
import { Curve, Orb } from "../components/public/Shapes";
import { followPointer, order, settle } from "../components/public/motion";
import "./Home.css";

// The public front page. It describes only what the application does: no business figures, people or
// customers are shown, and nothing is requested from the server. The numbers in the illustration
// count things on this page (modules, pay-run stages, kinds of access).

const sections = [
  ["home", "Home"],
  ["features", "Modules"],
  ["workflow", "Workflow"],
  ["highlights", "Features"],
  ["security", "Security"],
];

const features = [
  { icon: LayoutDashboard, title: "Dashboard", description: "Headcount, pending approvals and recruitment activity, with New York and Sri Lanka time." },
  { icon: IdCardLanyard, title: "Employee management", description: "Add or import employees, keep documents and photos, and archive people who leave." },
  { icon: Timer, title: "Attendance and work hours", description: "Import from Excel or CSV, check every row before saving, and correct records with a history." },
  { icon: CalendarCheck, title: "Leave management", description: "Approve requests, see paid and unpaid days, use the team calendar and send leave links." },
  { icon: Banknote, title: "Salary terms", description: "Salary and day rate by effective month, confirmed by HR against signed documents." },
  { icon: CreditCard, title: "Payroll and payslips", description: "Pay worked out from checked attendance, readiness checks and payslip PDFs." },
  { icon: FileSignature, title: "Letters and contracts", description: "Offer letters, service letters and contracts as PDF with your letterhead." },
  { icon: BriefcaseBusiness, title: "Recruitment", description: "Jobs, candidates, applications, screening assessments and interview scheduling." },
  { icon: Mail, title: "Recruitment email", description: "Company mailboxes, inbox and replies, message templates and bulk send." },
  { icon: ClipboardList, title: "Monthly work reports", description: "Employees upload through a private link and HR reviews each report." },
  { icon: Wallet, title: "Expense tracker", description: "Record income and expenses and see the balance for any date range." },
  { icon: Bell, title: "Notifications", description: "Updates from across the system in one list, with an optional sound." },
];

const payRun = [
  [Timer, "Attendance", "Imported and checked"],
  [CalendarCheck, "Leave", "Approved as paid or unpaid"],
  [Banknote, "Salary terms", "Confirmed for the month"],
  [CreditCard, "Payroll", "Reviewed and saved"],
  [FileSignature, "Payslip", "Ready to share"],
];

const rail = [LayoutDashboard, IdCardLanyard, Timer, CalendarCheck, CreditCard, FileSignature, BriefcaseBusiness];

const steps = [
  [ClipboardList, "Keep records current", "Add employees, import attendance and decide leave requests as they arrive."],
  [ShieldCheck, "Confirm before paying", "Confirm salary terms, run the readiness check and review each person's month."],
  [FileSignature, "Share the result", "Produce payslips and, if you wish, ask employees to confirm their salary first."],
];

const access = [
  [ShieldCheck, "HR team", "Signs in to manage every module. Accounts can be limited to certain tasks."],
  [Link2, "Employees", "No account needed. Private links let them request leave, confirm salary, open payslips and upload reports."],
  [UserRoundSearch, "Candidates", "Apply by email and answer screening assessments through a private link."],
];

const security = [
  "Two-step sign-in with an authenticator app",
  "Password asked again for pay and salary changes",
  "Change history for payroll, salary, leave and attendance",
  "Paid payroll is never recalculated",
  "Sensitive details are stored encrypted",
  "Uploaded files are checked before they are kept",
];

const headline = ["People,", "pay", "and", "hiring", "in", "one", "place"];

function CountUp({ to, motion }) {
  const [value, setValue] = useState(0);
  useEffect(() => {
    if (!motion) return undefined;
    let frame;
    let start;
    const step = (now) => {
      start ??= now + 600;
      const done = Math.min(Math.max((now - start) / 1400, 0), 1);
      setValue(Math.round(to * (1 - (1 - done) ** 3)));
      if (done < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [to, motion]);
  return motion ? value : to;
}

function PayRunPreview({ motion }) {
  return (
    <figure className="preview enter" style={order(5)}>
      <div className="tilt" onPointerMove={followPointer} onPointerLeave={settle}>
        <div className="window">
          <div className="window-bar" aria-hidden="true">
            <i /><i /><i />
            <span className="address" />
            <span className="live" />
          </div>
          <div className="flex">
            <div className="rail" aria-hidden="true">
              {rail.map((Icon, index) => (
                <span key={index} style={order(index)}><Icon size={16} /></span>
              ))}
            </div>
            <div className="min-w-0 flex-1 p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="ink text-sm font-bold">Monthly pay run</p>
                  <p className="muted text-xs">From attendance to payslip</p>
                </div>
                <svg className="progress" viewBox="0 0 40 40" aria-hidden="true">
                  <circle cx="20" cy="20" r="16" />
                  <circle cx="20" cy="20" r="16" className="progress-value" pathLength="100" />
                </svg>
              </div>
              <dl className="stats">
                {[[features.length, "modules"], [payRun.length, "pay stages"], [access.length, "access types"]].map(([to, label], index) => (
                  <div key={label} style={order(index)}>
                    <dt>{label}</dt>
                    <dd><CountUp to={to} motion={motion} /></dd>
                  </div>
                ))}
              </dl>
              <ol className="run">
                {payRun.map(([Icon, title, detail], index) => (
                  <li key={title} style={order(index)}>
                    <span className="run-icon"><Icon size={16} aria-hidden="true" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="ink block text-[0.8rem] font-semibold leading-tight">{title}</span>
                      <span className="muted block truncate text-[0.7rem]">{detail}</span>
                    </span>
                    <span className="tick" aria-hidden="true"><Check size={12} strokeWidth={3.5} /></span>
                  </li>
                ))}
              </ol>
              <svg className="pulse-line" viewBox="0 0 300 40" preserveAspectRatio="none" aria-hidden="true">
                <path pathLength="100" d="M0 30 C20 30 28 12 48 14 S80 34 104 28 S138 6 164 12 S196 32 222 24 S262 4 300 8" />
              </svg>
            </div>
          </div>
        </div>
        <div className="float float-import" aria-hidden="true">
          <span className="float-icon"><FileSpreadsheet size={16} /></span>
          <span>Attendance import<span className="bar"><i /></span></span>
        </div>
        <div className="float float-leave" aria-hidden="true">
          <span className="float-icon float-ok"><Check size={16} strokeWidth={3} /></span>
          <span>Leave request<small>Approved</small></span>
        </div>
        <div className="float float-link" aria-hidden="true">
          <span className="float-icon"><Link2 size={16} /></span>
          <span>Private leave links</span>
        </div>
        <div className="float float-lock" aria-hidden="true">
          <span className="float-icon"><LockKeyhole size={16} /></span>
          <span>Two-step sign-in<span className="code">{[0, 1, 2, 3, 4, 5].map((i) => <i key={i} style={order(i)} />)}</span></span>
        </div>
      </div>
    </figure>
  );
}

const highlights = [
  ["links", "Private links, no extra accounts", "Employees request leave, confirm salary, open payslips and upload reports from a link made for them."],
  ["ready", "A readiness check before pay", "Payroll shows what is still missing for each person before anything is saved."],
  ["history", "A history of every change", "Corrections to attendance, leave, salary and payroll keep who changed what, and why."],
  ["letters", "Letters ready as PDF", "Offer letters, service letters and contracts carry your letterhead and signature."],
];

// A small moving picture for each highlight.
const Art = ({ kind }) => (
  <div className={`art art-${kind}`} aria-hidden="true">
    {kind === "links" && <><span className="art-key"><Link2 size={22} /></span><i /><i /><i /></>}
    {kind === "ready" && [0, 1, 2].map((row) => <b key={row} style={order(row)}><Check size={11} strokeWidth={4} /><i /></b>)}
    {kind === "history" && [0, 1, 2, 3].map((dot) => <b key={dot} style={order(dot)}><i /></b>)}
    {kind === "letters" && <><span className="sheet" /><span className="sheet" /><span className="sheet sheet-top"><i /><i /><i /><FileSignature size={20} /></span></>}
  </div>
);

function Home() {
  return (
    <PublicSite className="home" sections={sections}>
      {(motion) => (
        <>
          <section id="home" className="hero night stage-navy" data-night data-rest>
            <Orb tone="teal" size="clamp(8rem, 16vw, 15rem)" style={{ right: "-5%", top: "4%" }} depth={0.4} />
            <Orb tone="navy" size="clamp(6rem, 11vw, 10rem)" style={{ left: "-4%", bottom: "10%" }} depth={0.8} delay={-3} />
            <div className="wrap lift grid items-center gap-16 py-14 sm:py-20 lg:grid-cols-[1fr_1.05fr] lg:gap-12 lg:pb-28 lg:pt-20">
              <div>
                <p className="enter badge" style={order(0)}>HR management and recruitment</p>
                <h1 className="ink display headline" aria-label={headline.join(" ")}>
                  {headline.map((word, index) => (
                    <span key={word} aria-hidden="true">
                      <span className={`word ${index > 4 ? "word-accent" : ""}`} style={order(index)}>{word}</span>{" "}
                    </span>
                  ))}
                </h1>
                <p className="enter muted mt-6 max-w-xl text-lg leading-8" style={order(3)}>
                  HRMS gives the KD Marketing Group HR team one workspace for employee records, attendance, leave,
                  payroll, letters and recruitment, from the first application to the monthly payslip.
                </p>
                <div className="enter mt-9 flex flex-wrap items-center gap-4" style={order(4)}>
                  <Link to="/login" className="btn btn-primary"><LockKeyhole size={18} aria-hidden="true" />Login</Link>
                  <Link to="/help" className="btn btn-glass"><CircleHelp size={18} aria-hidden="true" />Help</Link>
                </div>
              </div>
              <PayRunPreview motion={motion} />
            </div>
            <Curve />
          </section>

          <section id="features" className="modules" data-rest>
            <div className="wrap lift band">
              <div data-reveal className="mx-auto max-w-3xl text-center">
                <h2 className="ink display title">Everything HR works on, connected</h2>
                <p className="muted lead">Each module works from the same employee records.</p>
              </div>
              <ul className="band-body grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {features.map(({ icon: Icon, title, description }, index) => (
                  <li key={title} data-reveal style={order(index % 4)}>
                    <article className="module" onPointerMove={followPointer} onPointerLeave={settle}>
                      <span className="bubble" style={order(index % 5)}><Icon size={22} aria-hidden="true" /></span>
                      <h3 className="ink mt-5 text-base font-bold">{title}</h3>
                      <p className="muted mt-2 text-sm leading-6">{description}</p>
                    </article>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          <section id="workflow" className="flow" data-rest>
            <div className="wrap lift band">
              <div data-reveal className="mx-auto max-w-3xl text-center">
                <h2 className="ink display title">A clear path to each pay day</h2>
                <p className="muted lead">Three stages, in the same order every month.</p>
              </div>
              <ol className="timeline band-body grid gap-6 md:grid-cols-3" data-reveal>
                {steps.map(([Icon, title, description], index) => (
                  <li key={title} style={order(index)}>
                    <span className="node" aria-hidden="true"><Icon size={22} /></span>
                    <div className="step">
                      <span className="step-number" aria-hidden="true">{index + 1}</span>
                      <h3 className="ink text-lg font-bold">{title}</h3>
                      <p className="muted mt-2 leading-7">{description}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </section>

          <section id="highlights" className="highlights" data-rest>
            <div className="wrap lift band">
              <div data-reveal className="mx-auto max-w-3xl text-center">
                <h2 className="ink display title">Built for careful HR work</h2>
                <p className="muted lead">The details that keep records and pay correct.</p>
              </div>
              <ul className="band-body grid gap-5 md:grid-cols-2">
                {highlights.map(([kind, title, text], index) => (
                  <li key={kind} data-reveal style={order(index % 2)}>
                    <article className="glass" onPointerMove={followPointer} onPointerLeave={settle}>
                      <Art kind={kind} />
                      <div>
                        <h3 className="ink text-lg font-bold">{title}</h3>
                        <p className="muted mt-2 text-sm leading-6">{text}</p>
                      </div>
                    </article>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          <section id="security" className="vault-section" data-rest>
            <div className="wrap lift band">
              <div className="vault night" data-reveal data-night>
                <div className="vault-body">
                  <div className="flex flex-col gap-8 md:flex-row md:items-center md:justify-between">
                    <div className="max-w-2xl">
                      <h2 className="ink display title">The right access for the right people</h2>
                      <p className="muted mt-4 text-lg leading-8">Only HR signs in. Everyone else sees just the page their private link opens.</p>
                    </div>
                    <div className="safe" aria-hidden="true">
                      <span className="ring ring-1" /><span className="ring ring-2" /><span className="ring ring-3" />
                      <span className="core"><LockKeyhole size={34} /><span className="scan" /></span>
                      <span className="satellite"><i><ShieldCheck size={16} /></i></span>
                      <span className="satellite satellite-2"><i><Link2 size={15} /></i></span>
                    </div>
                  </div>
                  <ul className="mt-10 grid gap-4 md:grid-cols-3">
                    {access.map(([Icon, who, description], index) => (
                      <li key={who} className="vault-card" style={order(index)}>
                        <Icon size={24} aria-hidden="true" />
                        <h3 className="ink mt-4 font-bold">{who}</h3>
                        <p className="muted mt-2 text-sm leading-6">{description}</p>
                      </li>
                    ))}
                  </ul>
                  <h3 className="ink mt-12 text-lg font-bold">Care for sensitive records</h3>
                  <ul className="mt-5 grid gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
                    {security.map((item, index) => (
                      <li key={item} className="vault-check ink flex items-start gap-3 text-sm leading-6" style={order(index)}>
                        <Check size={18} strokeWidth={2.5} className="mt-0.5 shrink-0" aria-hidden="true" />
                        {item}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="help-call" data-reveal>
                <div className="relative max-w-xl">
                  <h2 className="ink display text-2xl sm:text-3xl">Not sure how to do something?</h2>
                  <p className="muted mt-2 leading-7">The Help Centre has step-by-step instructions with pictures. No sign-in needed.</p>
                </div>
                <Link to="/help" className="btn btn-primary"><CircleHelp size={18} aria-hidden="true" />Need Help? Visit Help Centre</Link>
              </div>
            </div>
          </section>
        </>
      )}
    </PublicSite>
  );
}

export default Home;
