// Where Microsoft returns HR after signing in to a mailbox. The one-time code is taken out of the
// address bar at once and handed to the server by the signed-in HR user who started the sign-in.
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { completeMicrosoftSignIn } from "../api/recruitmentApi";

const returned = () => {
  const query = new URLSearchParams(window.location.search);
  return { code: query.get("code"), state: query.get("state"), refused: query.get("error") };
};

const MicrosoftConnect = () => {
  const [answer] = useState(returned);
  const [result, setResult] = useState(() => (answer.code && answer.state
    ? { status: "working", message: "Connecting the mailbox…" }
    : { status: "failed", message: answer.refused ? "Microsoft did not give access, so nothing was connected." : "There is no sign-in to finish." }));
  const sent = useRef(false);

  useEffect(() => {
    window.history.replaceState(window.history.state, "", window.location.pathname);
    // The code works once, so it is sent once.
    if (sent.current || !answer.code || !answer.state) return;
    sent.current = true;
    completeMicrosoftSignIn({ code: answer.code, state: answer.state })
      .then((response) => setResult({ status: "done", message: response.data.message }))
      .catch((error) => setResult({ status: "failed", message: error.response?.data?.message || "The mailbox could not be connected. Try again." }));
  }, [answer]);

  return (
    <main className="mx-auto max-w-lg space-y-4 p-6">
      <h1 className="text-xl font-bold text-slate-800">Microsoft 365 mailbox</h1>
      <p role={result.status === "failed" ? "alert" : "status"} className={result.status === "failed" ? "text-sm text-red-600" : "text-sm text-slate-600"}>{result.message}</p>
      <Link to="/settings/email" className="text-sm font-semibold text-teal-700 underline">Back to Email Settings</Link>
    </main>
  );
};

export default MicrosoftConnect;
