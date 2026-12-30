import { useState } from "react";
import { ArrowLeft, Mail, MailCheck } from "lucide-react";
import { Link } from "react-router-dom";
import { requestPasswordReset } from "../api/authApi";
import AuthShell from "../components/AuthShell";
import Field from "../components/public/Field";

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [sentTo, setSentTo] = useState("");
  const [error, setError] = useState("");

  const submit = async (event) => {
    event.preventDefault();
    if (isSending) return;
    setIsSending(true);
    setError("");
    const address = email.trim();
    try {
      // The server emails a link to our /reset-password page.
      await requestPasswordReset(address);
      setSentTo(address);
    } catch (serverError) {
      if (serverError.response?.data?.code === "MAIL_NOT_CONFIGURED") {
        setError("Password reset email is not configured. Contact your HR system administrator.");
      } else {
        setError(serverError.response?.data?.message || "We couldn't send the email. Please try again.");
      }
    } finally {
      setIsSending(false);
    }
  };

  if (sentTo) {
    return (
      <AuthShell title="Check your email">
        <div className="mt-6 flex gap-3 rounded-2xl bg-teal-50 p-4 text-sm text-teal-700">
          <MailCheck className="shrink-0" size={20} />
          <p>
            If an account exists for <strong>{sentTo}</strong>, we have sent a link to reset the password. It
            expires in 1 hour. Check your spam folder if you don't see it.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setSentTo("")}
          className="mt-6 text-sm font-semibold text-teal-700 hover:text-teal-800"
        >
          Use a different email
        </button>
        <Link to="/login" className="mt-4 flex items-center gap-2 text-sm font-semibold text-slate-600 hover:text-slate-900">
          <ArrowLeft size={16} /> Back to login
        </Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Forgot password?" subtitle="Enter your company email and we will send you a link to set a new password.">
      <form onSubmit={submit} className="mt-8 space-y-5">
        <Field id="forgot-email" label="Email Address" icon={Mail} type="email" required autoFocus autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} />
        {error && <p className="form-error" role="alert">{error}</p>}
        <button
          type="submit"
          disabled={isSending}
          className="btn btn-primary w-full"
        >
          {isSending && <span className="orbiting" aria-hidden="true"><i /><i /><i /></span>}
          {isSending ? "Sending..." : "Send reset link"}
        </button>
      </form>
      <Link to="/login" className="mt-6 flex items-center gap-2 text-sm font-semibold text-slate-600 hover:text-slate-900">
        <ArrowLeft size={16} /> Back to login
      </Link>
    </AuthShell>
  );
}
