// Asks for the password again when the server refuses a salary change without a recent one, then lets the
// same request be sent again. The server decides; this only asks.
import { useEffect, useRef, useState } from "react";
import { setPasswordPrompt } from "../../api/salaryApi";
import PasswordConfirmDialog from "../PasswordConfirmDialog";

export default function PasswordGate() {
  const [asking, setAsking] = useState(false);
  const answer = useRef(null);
  useEffect(() => {
    setPasswordPrompt(() => new Promise((resolve) => { answer.current = resolve; setAsking(true); }));
    return () => { setPasswordPrompt(null); answer.current?.(false); };
  }, []);
  const finish = (confirmed) => { setAsking(false); answer.current?.(confirmed); answer.current = null; };
  if (!asking) return null;
  return (
    <PasswordConfirmDialog title="Confirm your password to save" description="Salary changes need your password again." onConfirmed={() => finish(true)} onClose={() => finish(false)} />
  );
}
