import axios from "axios";
import { signInWithEmailAndPassword, EmailAuthProvider, reauthenticateWithCredential } from "firebase/auth";
import { firebaseAuth } from "../config/firebase";
import { configureApiAuth } from "../config/axiosAuth";

const API = axios.create({
  baseURL: `${import.meta.env.VITE_API_URL}/auth`,
  withCredentials: true,
});

// The server's side of signing in, once Firebase has accepted the password (and any code).
export const completeLogin = async (user) => API.post("/login", { idToken: await user.getIdToken() });

export const loginUser = async ({ email, password }) => {
  const credentials = await signInWithEmailAndPassword(firebaseAuth, email, password);
  return completeLogin(credentials.user);
};

// What the server says about the signed-in person (role included); the stored copy is not trusted.
const sessionClient = axios.create({ baseURL: `${import.meta.env.VITE_API_URL}/auth` });
configureApiAuth(sessionClient);
export const getSessionUser = () => sessionClient.get("/me");
// Saves the signed-in person's own time zone.
export const saveMyTimeZone = (timeZone) => sessionClient.put("/me/time-zone", { timeZone });

// Replaces a temporary password. The server makes the change.
export const setFirstPassword = async (newPassword) => {
  const token = (await firebaseAuth.currentUser?.getIdToken().catch(() => null)) || localStorage.getItem("token");
  return API.post("/first-password", { newPassword }, { headers: { Authorization: `Bearer ${token}` } });
};

// Server-sent reset email whose link opens our /reset-password page.
export const requestPasswordReset = (email) => API.post("/forgot-password", { email });

// The token tells the server whose sessions to end.
export const logoutUser = async () => {
  await firebaseAuth.authStateReady();
  const token = (await firebaseAuth.currentUser?.getIdToken().catch(() => null)) || localStorage.getItem("token");
  return API.post("/logout", {}, token ? { headers: { Authorization: `Bearer ${token}` } } : undefined);
};

/**
 * Re-authenticate current user with password
 * This updates the auth_time claim for sensitive operations
 */
export const reauthenticateUser = async (password) => {
  const user = firebaseAuth.currentUser;
  if (!user || !user.email) {
    throw new Error("No authenticated user found");
  }

  const credential = EmailAuthProvider.credential(user.email, password);
  await reauthenticateWithCredential(user, credential);
  
  // Force token refresh to get updated auth_time
  await user.getIdToken(true);
};
