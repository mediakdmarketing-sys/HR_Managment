import { useEffect, useState } from "react";
import { Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";
import { clearSession, getRole, getUser, isLoggedIn } from "../utils/auth";
import { getSessionUser } from "../api/authApi";
import { applyUserZone } from "../utils/userTime";
import DailyLinkReminder from "./DailyLinkReminder";
import NewLeaveLinksPrompt from "./NewLeaveLinksPrompt";
import { Loading } from "./ui/Loader";

// The token this page load has already had confirmed by the server (one check per sign-in).
let confirmedToken = null;

// Asks the server who this is. The role kept in the browser can be edited by anyone, so it is only
// trusted once the server has agreed (QA P-2). A refusal ends the session; a failure to reach the
// server does not (a network blip must not sign people out).
const useServerConfirmation = () => {
  const token = localStorage.getItem("token");
  const [state, setState] = useState(() => (confirmedToken && confirmedToken === token ? "ok" : "checking"));
  useEffect(() => {
    if (state !== "checking") return undefined;
    let current = true;
    getSessionUser()
      .then(async (response) => {
        const user = response.data?.data?.user;
        if (user?.role && (user.role !== getUser()?.role || Boolean(user.mustChangePassword) !== Boolean(getUser()?.mustChangePassword))) {
          localStorage.setItem("user", JSON.stringify({ ...getUser(), mustChangePassword: false, ...user }));
        }
        confirmedToken = token;
        // The account's saved choice, which may have been changed on another device.
        applyUserZone(user?.timeZone);
        if (current) setState("ok");
      })
      .catch(async (error) => {
        if ([401, 403].includes(error?.response?.status)) {
          await clearSession();
          if (current) setState("denied");
          return;
        }
        if (current) setState("ok");
      });
    return () => { current = false; };
  }, [state, token]);
  return state;
};

// QA finding B-004: after logging out, pressing Back quickly could bring back the signed-in page with
// the HR screens and data still on it (about 1 time in 3 in the test). Two causes: the page may be
// restored whole from the browser's back/forward cache, and a Back that lands on the page that is still
// on screen makes no change the router would notice, so the sign-in was never checked again. Check it
// whenever the browser moves through history.
const useLeaveWhenSignedOut = () => {
  const navigate = useNavigate();
  useEffect(() => {
    const recheck = () => {
      if (!isLoggedIn()) navigate("/login", { replace: true, state: { from: window.location.pathname } });
    };
    const onPageShow = (event) => {
      if (event.persisted && !isLoggedIn()) window.location.replace("/login");
    };
    window.addEventListener("popstate", recheck);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("popstate", recheck);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [navigate]);
};

// Without `roles`, any logged-in user may open the route.
const ProtectedRoute = ({ roles }) => {
  const location = useLocation();
  const loggedIn = isLoggedIn();
  const confirmation = useServerConfirmation();
  useLeaveWhenSignedOut();

  if (!loggedIn || confirmation === "denied") {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }
  if (confirmation === "checking") {
    return <Loading variant="screen" label="Checking your sign-in…" />;
  }
  if (getUser()?.mustChangePassword) {
    return <Navigate to="/first-password" replace />;
  }
  if (roles && !roles.includes(getRole())) {
    return <Navigate to="/dashboard" replace />;
  }
  return (
    <>
      <Outlet />
      {getRole() === "HR" && <DailyLinkReminder />}
      {getRole() === "HR" && <NewLeaveLinksPrompt />}
    </>
  );
};

export default ProtectedRoute;
