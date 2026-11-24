import axios from "axios";

const API_BASE = import.meta.env.VITE_API_URL ?? "http://localhost:5000/api";
const authConfig = () => ({
  headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
});

export const getContracts = () => axios.get(`${API_BASE}/templates/contracts`, authConfig());
export const createContractRecord = (payload) => axios.post(`${API_BASE}/templates/contracts`, payload, authConfig());
export const setContractRenewal = (id, payload) =>
  axios.post(`${API_BASE}/templates/contracts/${encodeURIComponent(id)}/renewal`, payload, authConfig());
export const updateContractRecord = (id, payload) =>
  axios.put(`${API_BASE}/templates/contracts/${encodeURIComponent(id)}`, payload, authConfig());
export const getDutyTemplates = () => axios.get(`${API_BASE}/templates/duty-templates`, authConfig());
export const saveDutyTemplate = (data) => axios.put(`${API_BASE}/templates/duty-templates`, data, authConfig());
export const getLetterhead = () => axios.get(`${API_BASE}/templates/letterhead`, authConfig());
export const getLetterSettings = () => axios.get(`${API_BASE}/templates/settings`, authConfig());
export const saveTemplateLogo = (data) =>
  axios.put(`${API_BASE}/templates/logo`, data, authConfig());
export const saveTemplateSignature = (data) =>
  axios.put(`${API_BASE}/templates/signature`, data, authConfig());
export const removeTemplateSignature = () =>
  axios.delete(`${API_BASE}/templates/signature`, authConfig());
export const saveCompanyDetails = (data) =>
  axios.put(`${API_BASE}/templates/company`, data, authConfig());
export const saveDocumentAppearance = (data) =>
  axios.put(`${API_BASE}/templates/appearance`, data, authConfig());
export const getLetterAssets = () => axios.get(`${API_BASE}/templates/assets`, authConfig());
export const addLetterAsset = (data) => axios.post(`${API_BASE}/templates/assets`, data, authConfig());
export const setDefaultLetterAsset = (id) => axios.put(`${API_BASE}/templates/assets/${encodeURIComponent(id)}/default`, {}, authConfig());
export const archiveLetterAsset = (id) => axios.put(`${API_BASE}/templates/assets/${encodeURIComponent(id)}/archive`, {}, authConfig());
export const getLetterImages = (ids) => axios.get(`${API_BASE}/templates/images?ids=${ids.map(encodeURIComponent).join(",")}`, authConfig());
export const getLetterTemplates = () => axios.get(`${API_BASE}/templates/letter-templates`, authConfig());
export const saveLetterTemplate = (data) => axios.put(`${API_BASE}/templates/letter-templates`, data, authConfig());
export const recordIssuedLetter = (data) => axios.post(`${API_BASE}/templates/issued`, data, authConfig());
export const getIssuedLetters = (employeeId) => axios.get(`${API_BASE}/templates/issued?employeeId=${encodeURIComponent(employeeId)}`, authConfig());
