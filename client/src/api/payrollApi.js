import axios from "axios";

const API_BASE = import.meta.env.VITE_API_URL ?? "http://localhost:5000/api";
const API = `${API_BASE}/payroll`;

// Employees with their payroll record for the month (period = "YYYY-MM").
export const getPayroll = (period) => axios.get(API, { params: { period } });
export const savePayrollRecord = (employeeId, period, data) => axios.put(`${API}/${employeeId}/${period}`, data);
export const confirmPayrollPayment = (employeeId, period, data) =>
  axios.post(`${API}/${employeeId}/${period}/payment`, data);
export const getPayrollHistory = (employeeId, period) => axios.get(`${API}/${encodeURIComponent(employeeId)}/${period}/history`);
// Automatic payroll of a system month.
export const getPayrollCalculation = (employeeId, period) => axios.get(`${API}/${encodeURIComponent(employeeId)}/${period}/calculation`);
export const savePayrollCalculation = (employeeId, period, body) => axios.post(`${API}/${encodeURIComponent(employeeId)}/${period}/calculation`, body);
export const decideLeaveConflict = (employeeId, date, body) => axios.post(`${API}/${encodeURIComponent(employeeId)}/leave-conflicts/${date}`, body);
export const getInternalBankExport = (period, countryCode) =>
  axios.get(`${API}/bank-export`, { params: { period, countryCode } });
// Stores the payslip PDF behind a private link; returns { token }.
export const sharePayslip = (employeeId, period, pdf) => axios.post(`${API}/${employeeId}/${period}/share`, { pdf });
export const revokePayslipShare = (employeeId, period) => axios.delete(`${API}/${employeeId}/${period}/share`);
export const sharedPayslipUrl = (token) => `${API_BASE}/payslips/${token}`;
// Read-only: who could be calculated for a month, what blocks whom, and a preview. Nothing is saved.
export const getPayrollReadiness = (period) => axios.get(`${API}/readiness`, { params: { period } });
