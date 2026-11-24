// The profile page's two-step sign-in card.
import { useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { firebaseAuth } from "../config/firebase";
import { enrolledFactors, mfaErrorMessage, removeFactor } from "../utils/mfa";
import { confirmAction } from "../utils/confirm";
import { toast } from "../utils/toast";
import Button from "./ui/Button";
import PasswordConfirmDialog from "./PasswordConfirmDialog";
import TwoStepSetup from "./TwoStepSetup";

export default function TwoStepSection() {
  const [factors, setFactors] = useState([]);
  // Changing the second step needs a recent sign-in: the password is asked for first.
  const [asking, setAsking] = useState(null);
  const [setup, setSetup] = useState(false);

  const read = async () => {
    await firebaseAuth.authStateReady();
    const user = firebaseAuth.currentUser;
    setFactors(user ? enrolledFactors(user) : []);
  };
  useEffect(() => {
    let current = true;
    firebaseAuth.authStateReady().then(() => {
      const user = firebaseAuth.currentUser;
      if (current && user) setFactors(enrolledFactors(user));
    });
    return () => { current = false; };
  }, []);

  const turnOff = async () => {
    if (!(await confirmAction("Signing in will need only your password.", { title: "Turn off two-step sign-in?", confirmLabel: "Turn off", tone: "danger" }))) return;
    try {
      await removeFactor(firebaseAuth.currentUser, factors[0]);
      toast.success("Two-step sign-in is off.", { theme: "dark" });
      await read();
    } catch (error) {
      toast.error(mfaErrorMessage(error), { theme: "dark" });
    }
  };

  const on = factors.length > 0;
  return (
    <section aria-label="Two-step sign-in" className="space-y-4 rounded-3xl bg-white p-8 shadow-sm ring-1 ring-slate-200/70">
      <div className="flex items-start gap-3">
        <ShieldCheck className="shrink-0 text-teal-700" size={22} aria-hidden="true" />
        <div>
          <h2 className="text-lg font-bold text-slate-800">Two-step sign-in</h2>
          <p className="text-sm text-slate-500">{on ? "On. Signing in asks for a code from your authenticator app." : "Off. Add a code from an authenticator app to protect your account."}</p>
        </div>
      </div>
      {on && <Button size="sm" variant="secondary" onClick={() => setAsking("off")}>Turn off</Button>}
      {!on && !setup && <Button size="sm" onClick={() => setAsking("on")}>Turn on</Button>}
      {!on && setup && <TwoStepSetup onDone={async () => { setSetup(false); await read(); }} />}
      {asking && (
        <PasswordConfirmDialog
          description="Re-enter your password to change two-step sign-in."
          onClose={() => setAsking(null)}
          onConfirmed={async () => {
            const wanted = asking;
            setAsking(null);
            if (wanted === "on") setSetup(true);
            else await turnOff();
          }}
        />
      )}
    </section>
  );
}
