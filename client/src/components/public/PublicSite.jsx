import { useEffect, useState } from "react";
import { Menu, Pause, Play, X } from "lucide-react";
import { Link } from "react-router-dom";
import ThemeToggle from "../ThemeToggle";
import logo from "../../assets/kd-logo-mark.png";
import FallingField from "./FallingField";
import { useMotion, usePageMotion } from "./motion";
import "./theme.css";

// The frame shared by the public Home, Help and sign-in pages: header, falling background, footer
// and the motion button.

const Brand = ({ to }) => (
  <Link to={to} className="brand flex items-center gap-3 rounded-full">
    <img src={logo} alt="KD Marketing Group" className="h-11 w-11 rounded-full" />
    <span>
      <span className="ink block text-lg font-bold leading-tight">HRMS</span>
      <span className="muted hidden text-xs min-[400px]:block">KD Marketing Group</span>
    </span>
  </Link>
);

// Which of the page's sections is being read, and whether the page has moved.
const useScrollState = (sections) => {
  const [state, setState] = useState({ active: sections?.[0]?.[0], scrolled: false });
  useEffect(() => {
    const update = () => {
      let active = sections?.[0]?.[0];
      for (const [id] of sections ?? []) {
        const section = document.getElementById(id);
        if (section && section.getBoundingClientRect().top <= window.innerHeight * 0.35) active = id;
      }
      if (sections && window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) active = sections.at(-1)[0];
      const scrolled = window.scrollY > 8;
      setState((old) => (old.active === active && old.scrolled === scrolled ? old : { active, scrolled }));
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [sections]);
  return state;
};

// `sections` are the page's own anchors; other pages get Home and Help.
function Header({ sections, current, showLogin }) {
  const { active, scrolled } = useScrollState(sections);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => event.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const links = (
    <>
      {sections ? sections.map(([id, label]) => (
        <a key={id} href={`#${id}`} className="nav-link" aria-current={active === id ? "location" : undefined} onClick={() => setOpen(false)}>{label}</a>
      )) : <Link to="/" className="nav-link">Home</Link>}
      <Link to="/help" className="nav-link" aria-current={current === "help" ? "page" : undefined} onClick={() => setOpen(false)}>Help</Link>
    </>
  );

  return (
    <header className={`site-header ${scrolled || open ? "is-raised" : ""}`}>
      <div className="wrap flex items-center justify-between gap-3 py-3">
        <Brand to="/" />
        <nav aria-label="Main" className="hidden items-center gap-1 lg:flex">{links}</nav>
        <div className="flex items-center gap-2">
          <ThemeToggle className="p-2.5" />
          {showLogin && <Link to="/login" className="btn btn-primary btn-small">Login</Link>}
          <button type="button" className="menu-button lg:hidden" aria-expanded={open} aria-controls="site-menu" aria-label={open ? "Close menu" : "Open menu"} onClick={() => setOpen(!open)}>
            {open ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
          </button>
        </div>
      </div>
      {open && <nav id="site-menu" aria-label="Menu" className="mobile-menu wrap flex flex-col gap-1 pb-4 lg:hidden">{links}</nav>}
    </header>
  );
}

function Footer({ compact }) {
  const year = new Date().getFullYear();
  if (compact) return <footer className="site-footer-compact lift muted">© {year} KD Marketing Group</footer>;
  return (
    <footer className="site-footer" data-night data-rest>
      <div className="wrap lift flex flex-col gap-6 py-14 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <img src={logo} alt="" className="h-11 w-11 rounded-full" />
          <div>
            <p className="ink font-bold">HRMS</p>
            <p className="muted text-sm">© {year} KD Marketing Group</p>
          </div>
        </div>
        <nav aria-label="Footer" className="flex gap-1">
          <Link to="/" className="nav-link">Home</Link>
          <Link to="/help" className="nav-link">Help</Link>
          <Link to="/login" className="nav-link">Login</Link>
        </nav>
      </div>
    </footer>
  );
}

export default function PublicSite({ children, className = "", sections, current, showLogin = true, compactFooter = false, motionKey }) {
  const [motion, toggle] = useMotion();
  const root = usePageMotion(motion, motionKey);
  return (
    <div ref={root} className={`site ${className} ${motion ? "motion-on" : ""}`}>
      <FallingField paused={!motion} />
      <Header sections={sections} current={current} showLogin={showLogin} />
      <main>{typeof children === "function" ? children(motion) : children}</main>
      <Footer compact={compactFooter} />
      <button type="button" className="motion-switch" onClick={toggle} title={motion ? "Pause animations" : "Animations are off. Press to play them."}>
        {motion ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
        <span className={motion ? "sr-only" : ""}>{motion ? "Pause animations" : "Play animations"}</span>
      </button>
    </div>
  );
}
