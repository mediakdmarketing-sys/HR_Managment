// First sign-in with a temporary password: nothing else opens until the person has chosen their own.
import { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { setFirstPassword } from "../api/authApi";
import { clearSession, getUser, isLoggedIn } from "../utils/auth";
import { toast } from "../utils/toast";

const field = "mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-normal text-slate-700 outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100";
const problemWith = (password, again) => {
  if (password.length < 12) return "Use at least 12 characters.";
  if (!/[a-z]/i.test(password) || !/\d/.test(password)) return "Include at least one letter and one number.";
  return password === again ? "" : "The two passwords do not match.";
};

export default function FirstPassword() {
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (!isLoggedIn() || !getUser()?.mustChangePassword) return <Navigate to="/login" replace />;

  const save = async (event) => {
    event.preventDefault();
    const problem = problemWith(password, again);
    if (problem) return setError(problem);
    setBusy(true);
    setError("");
    try {
      await setFirstPassword(password);
      await clearSession();
      toast.success("Your password was changed. Sign in with it now.");
      navigate("/login", { replace: true });
    } catch (failure) {
      setError(failure.response?.data?.message || "The password could not be changed. Please try again.");
      setBusy(false);
    }
    return undefined;
  };

  return (
    <div className="app-bg flex min-h-screen items-center justify-center bg-slate-100 p-4">
      <main className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl sm:p-8">
        <h1 className="text-2xl font-bold text-slate-800">Choose your own password</h1>
        <p className="mt-2 text-sm text-slate-600">You signed in with a temporary password. Set a new one of at least 12 characters, with a letter and a number.</p>
        <form onSubmit={save} className="mt-5 space-y-4">
          <label className="block text-sm font-semibold text-slate-700">New password
            <input type="password" autoComplete="new-password" className={field} value={password} onChange={(event) => setPassword(event.target.value)} />
          </label>
          <label className="block text-sm font-semibold text-slate-700">New password again
            <input type="password" autoComplete="new-password" className={field} value={again} onChange={(event) => setAgain(event.target.value)} />
          </label>
          {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
          <button type="submit" disabled={busy} className="w-full rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50">{busy ? "Saving…" : "Save password"}</button>
        </form>
      </main>
    </div>
  );
}
