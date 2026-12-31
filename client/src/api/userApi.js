import axios from "axios";


const API_BASE = import.meta.env.VITE_API_URL ?? "http://localhost:5000/api";
const API = `${API_BASE}/users`;

export const getUsers = (
  page,
  role,
  limit = 10
) => {

  return axios.get(
    `${API}/all?page=${page}&role=${role}&limit=${limit}`
  );

};

// Lets the leave link card look again as soon as someone is added.
const announce = (response) => {
  window.dispatchEvent(new Event("employees:changed"));
  return response;
};

export const createUser = (userData) => {
  return axios.post(API, userData).then(announce);
};

// `joiningDateSource` is the one common source for every joining date in the file (3A.2); `fileName`
// is recorded in the audit trail (the name only, never the contents).
export const importEmployeesCsv = (content, { dryRun = false, joiningDateSource, fileName } = {}) =>
  axios.post(`${API}/import`, { content, ...(dryRun ? { dryRun: true } : {}), ...(joiningDateSource ? { joiningDateSource } : {}), ...(fileName ? { fileName } : {}) })
    .then((response) => (dryRun ? response : announce(response)));

export const getUserById = (id) => axios.get(`${API}/${id}`);

export const getEmployeeOptions = () => axios.get(`${API}/options`);

export const updateUser = (id, userData) => axios.patch(`${API}/${id}`, userData);

export const disableUser = (id) => axios.patch(`${API}/${id}/disable`);
export const keepAfterWorkbuddyRemoval = (id) => axios.post(`${API}/${id}/keep-after-workbuddy-removal`);
// Full account number; the server requires a recently confirmed password.
export const getAccountNumber = (id) => axios.get(`${API}/${id}/account-number`);
export const getProfilePhoto = (id) => axios.get(`${API}/${id}/photo`);
export const saveProfilePhoto = (photo) => axios.put(`${API}/me/photo`, photo);
export const removeProfilePhoto = () => axios.delete(`${API}/me/photo`);

// Personnel File Documents
export const getEmployeeDocuments = (id) => axios.get(`${API}/${id}/documents`);
export const uploadEmployeeDocument = (id, payload) => axios.post(`${API}/${id}/documents`, payload);
export const deleteEmployeeDocument = (id, docId) => axios.delete(`${API}/${id}/documents/${docId}`);
export const downloadEmployeeDocument = (id, docId) => axios.get(`${API}/${id}/documents/${docId}/download`);

// Employee profile photos managed from the employee's record (HR).
export const getProfilePhotos = (ids) => axios.get(`${API}/photos`, { params: { ids: ids.join(",") } });
export const saveEmployeePhoto = (id, photo) => axios.put(`${API}/${encodeURIComponent(id)}/photo`, photo);
export const removeEmployeePhoto = (id) => axios.delete(`${API}/${encodeURIComponent(id)}/photo`);
export const getEmploymentEnd = (id) => axios.get(`${API}/${id}/employment-end`);
export const saveEmploymentEnd = (id, data) => axios.put(`${API}/${id}/employment-end`, data);
