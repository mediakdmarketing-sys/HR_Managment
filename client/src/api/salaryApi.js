import axios from "axios";
import { configureApiAuth } from "../config/axiosAuth";
import { isReauthRequired } from "../utils/reauth";

const API_BASE = import.meta.env.VITE_API_URL ?? "http://localhost:5000/api";
const salary = axios.create({ baseURL: `${API_BASE}/salary` });
configureApiAuth(salary);

// A salary change the server refuses for want of a recent password is sent again once HR has entered it.
let passwordPrompt = null;
export const setPasswordPrompt = (prompt) => { passwordPrompt = prompt; };
salary.interceptors.response.use(undefined, async (error) => {
  if (passwordPrompt && isReauthRequired(error) && !error.config.confirmed && (await passwordPrompt())) {
    return salary({ ...error.config, confirmed: true });
  }
  return Promise.reject(error);
});

// Full Day Rate and increment, by the month they start.
export const getPayRates = (employeeId) => salary.get(`/employees/${encodeURIComponent(employeeId)}/pay-rates`);
export const savePayRate = (employeeId, rate) => salary.post(`/employees/${encodeURIComponent(employeeId)}/pay-rates`, rate);

// Every salary term of one employee, each with how it compares with the saved employment contract.
export const getSalaryTerms = (employeeId) => salary.get(`/employees/${encodeURIComponent(employeeId)}`);
// Which salary applies in a month (YYYY-MM): confirmed, pending_confirmation, discrepancy or missing.
export const resolveSalary = (employeeId, month) => salary.get(`/employees/${encodeURIComponent(employeeId)}/resolve`, { params: { month } });
// Read-only payroll check for a month: eligible, or the blockers (with where to fix each). Writes nothing.
export const getPayrollEligibility = (employeeId, month) => salary.get(`/employees/${encodeURIComponent(employeeId)}/payroll-eligibility`, { params: { month } });
export const createSalaryTerm = (employeeId, term) => salary.post(`/employees/${encodeURIComponent(employeeId)}`, term);
export const updateSalaryTerm = (id, term, version) => salary.put(`/terms/${encodeURIComponent(id)}`, { ...term, version });
// `confirmation`: { version, finalized, acknowledgeContractDifference?, note? }
export const confirmSalaryTerm = (id, confirmation) => salary.post(`/terms/${encodeURIComponent(id)}/confirm`, confirmation);
// Confirms a confirmed salary again after its contract changed: { version, acknowledgeContractDifference: true, note }
export const reconfirmSalaryTerm = (id, confirmation) => salary.post(`/terms/${encodeURIComponent(id)}/reconfirm`, confirmation);
export const withdrawSalaryTerm = (id, version, reason) => salary.post(`/terms/${encodeURIComponent(id)}/withdraw`, { version, reason });

// Auto-fill from the uploaded Offer Letter: the documents, their text a few pages at a time, then what they state.
export const getOfferLetters = (employeeId) => salary.get(`/employees/${encodeURIComponent(employeeId)}/offer-letters`);
export const getOfferLetterPages = (employeeId, documentId, from) => salary.get(`/employees/${encodeURIComponent(employeeId)}/offer-letters/${encodeURIComponent(documentId)}/pages`, { params: { from } });
export const parseOfferLetters = (employeeId, documents) => salary.post(`/employees/${encodeURIComponent(employeeId)}/offer-letters/parse`, { documents });

// Paid leave granted by the signed Offer Letter or contract. A record is withdrawn, never edited.
export const getLeaveTerms = (employeeId) => salary.get(`/employees/${encodeURIComponent(employeeId)}/leave-terms`);
export const withdrawLeaveTerms = (id, version, reason) => salary.post(`/leave-terms/${encodeURIComponent(id)}/withdraw`, { version, reason });

// The salary document register (3A.3.2). Only references are stored, never files.
export const getSalaryDocuments = (employeeId, month) => salary.get(`/employees/${encodeURIComponent(employeeId)}/documents`, { params: month ? { month } : {} });
export const getApplicableDocument = (employeeId, month) => salary.get(`/employees/${encodeURIComponent(employeeId)}/applicable`, { params: { month } });
export const createSalaryDocument = (employeeId, document) => salary.post(`/employees/${encodeURIComponent(employeeId)}/documents`, document);
export const updateSalaryDocument = (id, document, version) => salary.put(`/documents/${encodeURIComponent(id)}`, { ...document, version });
export const supersedeSalaryDocument = (id, body) => salary.post(`/documents/${encodeURIComponent(id)}/supersede`, body);
export const withdrawSalaryDocument = (id, version, reason) => salary.post(`/documents/${encodeURIComponent(id)}/withdraw`, { version, reason });
// A CANDIDATE term from the applicable document; HR still confirms it.
export const prepareTermFromDocument = (employeeId, month) => salary.post("/terms/prepare-from-document", { employeeId, month });
// HR's structured resolution of a salary discrepancy: { version, month?, determiningDocument, authoritativeAmount?, authoritativeCurrency?, reason }
export const resolveSalaryDiscrepancy = (id, body) => salary.post(`/terms/${encodeURIComponent(id)}/resolve-discrepancy`, body);
