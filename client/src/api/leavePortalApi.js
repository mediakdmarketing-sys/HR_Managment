// The employee's leave page, and HR's control of each employee's link to it. The page has no HR sign-in:
// the private link, an emailed code and then a short session grant access.
import axios from "axios";

const API_BASE = import.meta.env.VITE_API_URL ?? "http://localhost:5000/api";
const portal = axios.create({ baseURL: `${API_BASE}/leave-portal`, timeout: 60000 });
const sessionHeader = (session) => ({ headers: { "X-Leave-Session": session } });

export const requestLeaveCode = (token) => portal.post("/request-code", { token });
export const verifyLeaveCode = (token, code) => portal.post("/verify", { token, code });
export const getMyLeave = (session) => portal.get("/me", sessionHeader(session));
export const sendMyLeave = (session, data) => portal.post("/requests", data, sessionHeader(session));

const link = (id) => `${API_BASE}/leaves/portal-links/${encodeURIComponent(id)}`;
const authConfig = () => ({ headers: { Authorization: `Bearer ${localStorage.getItem("token")}` } });
export const listLeaveLinks = () => axios.get(`${API_BASE}/leaves/portal-links`, authConfig());
export const createAllLeaveLinks = () => axios.post(`${API_BASE}/leaves/portal-links/bulk`, {}, authConfig());
export const getLeaveLink = (id) => axios.get(link(id), authConfig());
export const createLeaveLink = (id) => axios.post(link(id), {}, authConfig());
export const regenerateLeaveLink = (id) => axios.post(`${link(id)}/regenerate`, {}, authConfig());
export const revokeLeaveLink = (id, reason) => axios.post(`${link(id)}/revoke`, { reason }, authConfig());
