// Adds an authenticator app to the signed-in account. Used on the profile page, and on the
// sign-in page when the system requires a second step that the account does not have yet.
import { useState } from "react";
import { firebaseAuth } from "../config/firebase";
import { beginEnrollment, finishEnrollment, mfaErrorMessage, sendVerification } from "../utils/mfa";
import { toast } from "../utils/toast";
import Button from "./ui/Button";

export default function TwoStepSetup({ onDone }) {
  const [step, setStep] = useState(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [unverified, setUnverified] = useState(false);
  const [busy, setBusy] = useState(false);

  const run = async (work) => {
    setBusy(true);
    setError("");
    try {
      await firebaseAuth.authStateReady();
      if (!firebaseAuth.currentUser) throw new Error("Your session has expired. Please log in again.");
      await work(firebaseAuth.currentUser);
    } catch (failure) {
      setUnverified(failure?.code === "auth/unverified-email");
      setError(mfaErrorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  const start = () => run(async (user) => setStep(await beginEnrollment(user)));
  const confirm = (event) => {
    event.preventDefault();
    run(async (user) => {
      await finishEnrollment(user, step.secret, code.trim());
      toast.success("Two-step sign-in is on.", { theme: "dark" });
      await onDone?.();
    });
  };
  const verify = () => run(async (user) => {
    await sendVerification(user);
    toast.success("A verification email was sent. Open its link, then try again.", { theme: "dark" });
  });

  return (
    <div className="space-y-3" data-testid="two-step-setup">
      {!step && <Button size="sm" disabled={busy} onClick={start}>Set up authenticator app</Button>}
      {step && (
        <form onSubmit={confirm} className="space-y-3">
          <p className="text-sm text-slate-600">In your authenticator app, add an account and enter this key, then type the 6-digit code it shows.</p>
          <p className="break-all rounded-lg bg-slate-100 px-3 py-2 font-mono text-sm text-slate-800" data-testid="two-step-key">{step.key}</p>
          <a href={step.link} className="text-sm font-semibold text-teal-700 hover:underline">Open in an authenticator app on this device</a>
          <label className="block text-xs font-semibold text-slate-600">6-digit code
            <input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required value={code} onChange={(event) => setCode(event.target.value)}
              className="mt-1 block w-40 rounded-xl border border-slate-200 px-3 py-2 text-sm font-normal text-slate-800 outline-none focus:border-teal-500" />
          </label>
          <Button type="submit" size="sm" disabled={busy}>Turn on</Button>
        </form>
      )}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {unverified && <Button size="sm" variant="secondary" disabled={busy} onClick={verify}>Send verification email</Button>}
    </div>
  );
}
