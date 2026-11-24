// Salary confirmation: HR's steps (signed in) and the employee's private page (link, emailed code, short session).
import axios from "axios";

const API_BASE = import.meta.env.VITE_API_URL ?? "http://localhost:5000/api";
const hr = (employeeId, period) => `${API_BASE}/payroll/${encodeURIComponent(employeeId)}/${period}/confirmation`;
export const getConfirmation = (employeeId, period) => axios.get(hr(employeeId, period));
export const generateConfirmation = (employeeId, period) => axios.post(hr(employeeId, period), {});
export const sendConfirmation = (employeeId, period) => axios.post(`${hr(employeeId, period)}/send`, {});
export const actOnConfirmation = (employeeId, period, action, note) => axios.post(`${hr(employeeId, period)}/${action}`, { note });

const mine = axios.create({ baseURL: `${API_BASE}/salary-confirmation`, timeout: 60000 });
const sessionHeader = (session) => ({ headers: { "X-Salary-Session": session } });
export const requestSalaryCode = (token) => mine.post("/request-code", { token });
export const verifySalaryCode = (token, code) => mine.post("/verify", { token, code });
export const getMyStatement = (session) => mine.get("/me", sessionHeader(session));
export const answerStatement = (session, data) => mine.post("/respond", data, sessionHeader(session));
