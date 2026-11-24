// A card whose body can be collapsed. The header is one real button (aria-expanded), so it works
// with the keyboard and screen readers; the body stays mounted while collapsed, so unsaved edits
// are kept. Wrap several in <CollapseGroup> to get "Expand all / Collapse all".
import { createContext, useContext, useId, useState } from "react";
import { ChevronDown, ChevronsDownUp, ChevronsUpDown } from "lucide-react";

const GroupContext = createContext({ epoch: 0, open: true });

export function CollapseGroup({ children }) {
  const [group, setGroup] = useState({ epoch: 0, open: true });
  const command = (open) => setGroup((current) => ({ epoch: current.epoch + 1, open }));
  return (
    <GroupContext.Provider value={group}>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => command(true)} className="action-btn"><ChevronsUpDown size={14} aria-hidden="true" />Expand all sections</button>
        <button type="button" onClick={() => command(false)} className="action-btn"><ChevronsDownUp size={14} aria-hidden="true" />Collapse all sections</button>
      </div>
      {children}
    </GroupContext.Provider>
  );
}

export default function Collapsible({ title, icon: Icon, description, meta, actions, ariaLabel, defaultOpen = true, children }) {
  const group = useContext(GroupContext);
  const id = useId();
  const [local, setLocal] = useState({ epoch: -1, open: defaultOpen });
  // A group command (Expand / Collapse all) wins until this section is toggled again.
  const open = local.epoch === group.epoch ? local.open : group.epoch === 0 ? defaultOpen : group.open;
  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-sm" aria-label={ariaLabel || title}>
      <div className="flex flex-wrap items-start gap-3 p-5">
        <h2 className="min-w-0 flex-1 text-base font-bold text-slate-800">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={id}
            onClick={() => setLocal({ epoch: group.epoch, open: !open })}
            className="flex w-full items-start gap-2 rounded-lg text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
          >
            <ChevronDown size={18} aria-hidden="true" className={`mt-0.5 shrink-0 text-slate-500 transition-transform ${open ? "" : "-rotate-90"}`} />
            <span className="min-w-0">
              <span className="flex items-center gap-2">{Icon && <Icon size={17} className="shrink-0 text-teal-700" aria-hidden="true" />}{title}</span>
              {description && <span className="mt-1 block max-w-3xl text-xs font-normal text-slate-500">{description}</span>}
            </span>
          </button>
        </h2>
        {(meta || actions) && <div className="flex items-center gap-3">{meta && <span className="text-xs text-slate-500">{meta}</span>}{actions}</div>}
      </div>
      <div id={id} hidden={!open} className="border-t border-slate-100 px-5 pb-5 pt-4">{children}</div>
    </section>
  );
}
