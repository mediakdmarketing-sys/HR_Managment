import { Outlet, useLocation } from "react-router-dom";
import { CreditCard, ShieldCheck, UserRoundSearch } from "lucide-react";
import logo from "../../assets/kd-logo-mark.png";
import PublicSite from "./PublicSite";
import { Orb } from "./Shapes";
import { order } from "./motion";
import "./auth.css";

// The frame of the sign-in and password pages. It stays in place while moving between them, so the
// flowing navy side can sweep across the card from one page to the next.

const WELCOME = {
  "/login": ["left", "Welcome back", "People, pay and hiring in one place. Sign in to carry on where you left off."],
  "/forgot-password": ["right", "Let's get you back in", "We email a link that lets you set a new password."],
  "/reset-password": ["right", "Almost there", "Choose a password that you have not used before."],
};

// The logo's curve as the card's flowing edge.
const Edge = ({ side }) => (
  <svg className={`edge edge-${side}`} viewBox="0 0 100 600" preserveAspectRatio="none">
    <linearGradient id={`auth-edge-${side}`} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="600">
      <stop offset="0.45" stopColor="#1d293d" />
      <stop offset="1" stopColor="#00786f" />
    </linearGradient>
    <path fill={`url(#auth-edge-${side})`} d="M0 0 H12 C 92 90, 104 210, 52 320 S 6 500, 74 600 H0 Z" />
  </svg>
);

export default function AuthLayout() {
  const { pathname } = useLocation();
  const [side, title, text] = WELCOME[pathname.replace(/\/$/, "")] ?? WELCOME["/login"];

  return (
    <PublicSite className="auth" showLogin={false} compactFooter motionKey={pathname}>
      <div className="auth-main">
        <div className={`auth-card is-${side}`}>
          <div className="auth-panel" data-night aria-hidden="true">
            <Edge side="right" />
            <Edge side="left" />
          </div>

          <div className="auth-welcome night lift">
            <div className="auth-globes" aria-hidden="true">
              <Orb tone="teal" size="min(13rem, 55%)" style={{ right: "8%", bottom: "4rem" }} depth={0.35} />
              <Orb tone="navy" size="min(11rem, 48%)" style={{ left: "-3rem", bottom: "-3rem" }} depth={0.2} delay={-4} />
            </div>
            <div key={pathname} className="auth-copy">
              <p className="auth-logo swap" style={order(0)}><img src={logo} alt="" />HR Management</p>
              <h2 className="display swap" style={order(1)}>{title}</h2>
              <p className="muted swap" style={order(2)}>{text}</p>
              <ul className="auth-chips swap" style={order(3)}>
                <li><CreditCard size={14} aria-hidden="true" />Payroll</li>
                <li><UserRoundSearch size={14} aria-hidden="true" />Recruitment</li>
                <li><ShieldCheck size={14} aria-hidden="true" />Two-step sign-in</li>
              </ul>
            </div>
          </div>

          <div className="auth-side lift">
            <div key={pathname} className="auth-form">
              <Outlet />
            </div>
          </div>
        </div>
      </div>
    </PublicSite>
  );
}
