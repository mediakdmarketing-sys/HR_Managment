import { useEffect, useState } from "react";
import { Mail, Lock, Eye, EyeOff } from "lucide-react";
import AuthShell from "../components/AuthShell";
import Field from "../components/public/Field";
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
  // What is wrong, shown beside the field or above the button. `attempt` replays the animation.
  const [errors, setErrors] = useState({});
  const [attempt, setAttempt] = useState(0);
  const fail = (found) => {
    setErrors(found);
    setAttempt((count) => count + 1);
  };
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
    setErrors({});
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
    return fail({ form: loginErrorMessage(err) });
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
      else fail({ form: mfaErrorMessage(err) });
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!formData.email || !formData.password) {
      fail({
        email: formData.email ? undefined : "Enter your email address",
        password: formData.password ? undefined : "Enter your password",
      });
      return;
    }

    // Validate email format
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(formData.email)) {
      fail({ email: "Please enter a valid email address" });
      return;
    }

    if (loading) return;
    try {
      setLoading(true);
      setErrors({});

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

  const spinner = <span className="orbiting" aria-hidden="true"><i /><i /><i /></span>;
  const problem = errors.form && <p key={attempt} className="form-error" role="alert">{errors.form}</p>;

  return (
    <AuthShell title="Sign in" subtitle="Sign in with your HR account to manage people, payroll and recruitment">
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
          <label className="ink block text-sm font-semibold">
            6-digit code from your authenticator app
            <input inputMode="numeric" autoComplete="one-time-code" autoFocus required value={code} onChange={(e) => { setCode(e.target.value); setErrors({}); }} className="mt-2 px-4 py-4" />
          </label>
          {problem}
          <button type="submit" disabled={loading} className="btn btn-primary w-full">
            {loading && spinner}{loading ? "Checking..." : "Verify code"}
          </button>
          <button type="button" onClick={() => { setSecondStep(null); setCode(""); setErrors({}); }} className="auth-link text-sm">Use a different account</button>
        </form>
      )}

      {!mustSetUp && !secondStep && (
        <form onSubmit={handleSubmit} noValidate className="mt-7 space-y-4">
          <Field id="login-email" label="Email Address" icon={Mail} type="email" name="email" autoComplete="username" value={formData.email} onChange={handleChange} error={errors.email} attempt={attempt} />
          <Field id="login-password" label="Password" icon={Lock} type={showPassword ? "text" : "password"} name="password" autoComplete="current-password" value={formData.password} onChange={handleChange} error={errors.password} attempt={attempt}>
            <button type="button" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? "Hide password" : "Show password"} className="field-action">
              {showPassword ? <EyeOff size={19} /> : <Eye size={19} />}
            </button>
          </Field>
          {problem}
          <button type="submit" disabled={loading} className="btn btn-primary w-full">
            {loading && spinner}{loading ? "Signing in..." : "Login"}
          </button>
        </form>
      )}

      <div className="muted mt-6 flex flex-wrap items-center justify-between gap-2 text-sm">
        <Link to="/forgot-password" className="auth-link">Forgot Password?</Link>
        <Link to="/help" className="auth-link lg:hidden">Help</Link>
      </div>
    </AuthShell>
  );
}
