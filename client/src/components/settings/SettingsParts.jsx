// Building blocks of the settings screens: a card of rows, like a phone's settings list.
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";

export const Group = ({ title, children }) => (
  <section aria-label={title}>
    {title && <h2 className="mb-2 px-1 text-xs font-bold uppercase tracking-wider text-slate-500">{title}</h2>}
    <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200/70">{children}</div>
  </section>
);

const Body = ({ icon: Icon, title, description, tone = "bg-teal-50 text-teal-700" }) => (
  <>
    {Icon && <span className={`grid h-10 w-10 shrink-0 place-content-center rounded-xl ${tone}`}><Icon size={18} aria-hidden="true" /></span>}
    <span className="min-w-0 flex-1">
      <span className="block text-sm font-semibold text-slate-800">{title}</span>
      {description && <span className="mt-0.5 block text-xs leading-5 text-slate-500">{description}</span>}
    </span>
  </>
);

export const LinkRow = ({ to, ...props }) => (
  <Link to={to} className="hover-row flex items-center gap-3 px-4 py-3.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-500">
    <Body {...props} />
    <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-slate-400" />
  </Link>
);

export const Row = ({ children, ...props }) => (
  <div className="flex flex-wrap items-center gap-3 px-4 py-3.5">
    <Body {...props} />
    {children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
  </div>
);

export const State = ({ on, onText = "Available", offText = "Not set up" }) => (
  <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${on ? "chip-green" : "chip-slate"}`}>{on ? onText : offText}</span>
);
