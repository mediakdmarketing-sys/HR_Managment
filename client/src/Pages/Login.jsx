import { useEffect, useState } from "react";
import { Mail, Lock, Eye, EyeOff } from "lucide-react";
import kdLogoMark from "../assets/kd-logo-mark.png";
import { completeLogin, loginUser } from "../api/authApi";
import { isSecondFactorRequired, mfaErrorMessage, resolveSecondFactor } from "../utils/mfa";
import TwoStepSetup from "../components/TwoStepSetup";
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { clearSession, isLoggedIn, startSession } from "../utils/auth";
import { toast } from "../utils/toast";
import { loginErrorMessage } from "../utils/loginError";

// Set only by `npm run dev:isolated` and emulator tests, never in a real build.
const SANDBOX = !!import.meta.env.VITE_FIREBASE_AUTH_EMULATOR_HOST;

export default function Login() {
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  // Two-step sign-in: the pending sign-in waiting for its code, or an account that must set one up.
  const [secondStep, setSecondStep] = useState(null);
  const [code, setCode] = useState("");
  const [mustSetUp, setMustSetUp] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const reason = searchParams.get("reason");

  useEffect(() => {
    if (reason === "expired") {
      toast.info("Your session has ended. Please log in again.", { theme: "dark" });
    } else if (reason === "signed-out") {
      toast.info("You have been signed out. Please log in again.", { theme: "dark" });
    }
  }, [reason]);

  const [formData, setFormData] = useState({
    email: "",
    password: "",
  });

  const handleChange = (e) => {
    setFormData({
      ...formData,
      [e.target.name]: e.target.value,
    });
  };

  const enter = (response) => {
    startSession(response.data.data.token, response.data.data.user);
    if (response.data.data.user.mustChangePassword) return navigate("/first-password", { replace: true });
    toast.success("Welcome to HR Management", { theme: "dark" });
    return navigate(location.state?.from || "/dashboard", { replace: true });
  };

  const refused = async (err) => {
    // The account is signed in to Firebase, so it can add its authenticator app here.
    if (err.response?.data?.code === "MFA_REQUIRED") return setMustSetUp(true);
    // Firebase may have signed in even though the server rejected the user (e.g. disabled).
    await clearSession();
    return toast.error(loginErrorMessage(err), { theme: "dark" });
  };

  const handleCode = async (e) => {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    try {
      const credentials = await resolveSecondFactor(secondStep, code.trim());
      enter(await completeLogin(credentials.user));
    } catch (err) {
      if (err.response) await refused(err);
      else toast.error(mfaErrorMessage(err), { theme: "dark" });
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!formData.email || !formData.password) {
      toast.error("Please fill all fields", { theme: "dark" });
      return;
    }

    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(formData.email)) {
      toast.error("Please enter a valid email address", { theme: "dark" });
      return;
    }

    if (loading) return;
    try {
      setLoading(true);

      const response = await loginUser({
        email: formData.email.trim(),
        password: formData.password,
      });

      enter(response);
    } catch (err) {
      if (isSecondFactorRequired(err)) setSecondStep(err);
      else await refused(err);
    } finally {
      setLoading(false);
    }
  };

  if (isLoggedIn()) {
    return <Navigate to="/dashboard" replace />;
  }

  return (
    <div className="app-bg min-h-screen bg-slate-100 p-4 sm:p-6 flex items-center justify-center">
      <div className="w-full max-w-6xl overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl grid lg:grid-cols-2">
        {/* Left Side */}
        <div className="relative hidden overflow-hidden lg:flex">
          <img
            src="https://images.unsplash.com/photo-1520607162513-77705c0f0d4a?w=1600&q=80"
            alt="Support team"
            className="w-full h-full object-cover"
          />

          <div className="absolute inset-0 bg-linear-to-br from-slate-950/90 via-slate-800/80 to-teal-700/70 flex flex-col justify-between p-10">
            <div className="inline-flex w-fit items-center gap-3 rounded-full border border-white/20 bg-white/15 py-1.5 pl-1.5 pr-4 text-sm font-medium text-white backdrop-blur">
              <img src={kdLogoMark} alt="" className="h-9 w-9 rounded-full object-contain" />
              HR management
            </div>

            <div className="max-w-lg">
              <h1 className="text-5xl font-bold leading-tight text-white">
                Manage every document with clarity.
              </h1>

              <p className="mt-4 text-lg text-slate-100">
                Log in to handle employees requests, keep your queue organized,
                and move issues from open to resolved faster.
              </p>

              {/* Module list, not figures: the login page has no data to show before sign-in. */}
              <div className="mt-8 grid gap-3 sm:grid-cols-3">
                {["Recruitment", "Attendance & Leave", "Payroll & Letters"].map((module) => (
                  <div key={module} className="rounded-2xl border border-white/20 bg-white/15 p-4 backdrop-blur">
                    <p className="text-sm font-semibold text-white">{module}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Right Side */}
        <div className="flex flex-col justify-center bg-white p-8 lg:p-14">
          <div className="flex items-center gap-3 mb-8">
            <img
              src={kdLogoMark}
              alt="KD Associates"
              width="56"
              height="56"
              className="h-14 w-14 rounded-full object-contain shadow-md ring-1 ring-slate-200"
            />

            <h2 className="text-2xl font-bold text-slate-800">HR Management</h2>
          </div>

          <h1 className="text-4xl font-bold text-slate-800">Welcome back</h1>

          <p className="text-slate-500 mt-2">
            Sign in to continue managing documents and support workflows
          </p>

          {SANDBOX && (
            <p className="mt-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900" data-testid="sandbox-notice">
              Local test copy: only the test account printed in the terminal works here, not your own account.
            </p>
          )}

          {mustSetUp && (
            <div className="mt-8 space-y-3">
              <p className="text-sm text-slate-600">This system requires two-step sign-in. Set it up now, then log in again.</p>
              <TwoStepSetup onDone={async () => { await clearSession(); setMustSetUp(false); setSecondStep(null); }} />
            </div>
          )}

          {!mustSetUp && secondStep && (
            <form onSubmit={handleCode} className="mt-8 space-y-5">
              <label className="block text-sm font-semibold text-slate-700">
                6-digit code from your authenticator app
                <input inputMode="numeric" autoComplete="one-time-code" autoFocus required value={code} onChange={(e) => setCode(e.target.value)}
                  className="mt-2 w-full rounded-2xl border border-slate-200 bg-white px-4 py-4 text-slate-800 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20" />
              </label>
              <button type="submit" disabled={loading} className="w-full disabled:cursor-wait disabled:opacity-70 bg-linear-to-r from-slate-800 to-teal-600 text-white py-4 rounded-2xl font-semibold transition cursor-pointer">
                {loading ? "Checking..." : "Verify code"}
              </button>
              <button type="button" onClick={() => { setSecondStep(null); setCode(""); }} className="text-sm text-teal-700 hover:text-teal-800">Use a different account</button>
            </form>
          )}

          {!mustSetUp && !secondStep && <form onSubmit={handleSubmit} className="mt-8 space-y-5">
            <div className="relative">
              <Mail className="absolute left-4 top-4 text-slate-400 w-5 h-5" />
              <input
                type="email"
                name="email"
                value={formData.email}
                onChange={handleChange}
                placeholder="Email Address"
                className="w-full rounded-2xl border border-slate-200 bg-white pl-12 pr-4 py-4 text-slate-800 placeholder:text-slate-400 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20"
              />
            </div>

            <div className="relative">
              <Lock className="absolute left-4 top-4 text-slate-400 w-5 h-5" />

              <input
                type={showPassword ? "text" : "password"}
                name="password"
                value={formData.password}
                onChange={handleChange}
                placeholder="Password"
                className="w-full rounded-2xl border border-slate-200 bg-white pl-12 pr-14 py-4 text-slate-800 placeholder:text-slate-400 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20"
              />

              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute right-3 top-3 grid h-8 w-8 place-content-center rounded-xl border border-slate-200 bg-white text-slate-500 transition hover:border-teal-600 hover:text-teal-600"
              >
                {showPassword ? (
                  <EyeOff className="w-5 h-5" />
                ) : (
                  <Eye className="w-5 h-5" />
                )}
              </button>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full disabled:cursor-wait disabled:opacity-70 bg-linear-to-r from-slate-800 to-teal-600 text-white py-4 rounded-2xl font-semibold shadow-lg shadow-teal-600/20 hover:opacity-95 transition cursor-pointer"
            >
              {loading ? "Signing in..." : "Login"}
            </button>
          </form>}

          <div className="mt-5 text-sm text-slate-500">
            <Link to="/forgot-password" className="text-teal-700 hover:text-teal-800">
              Forgot Password?
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
