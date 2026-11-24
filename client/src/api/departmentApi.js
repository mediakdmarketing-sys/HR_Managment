import axios from "axios";

const API_BASE = import.meta.env.VITE_API_URL ?? "http://localhost:5000/api";
const API = `${API_BASE}/departments`;

// The departments with their jobs and counts (any signed-in HR user can read them).
export const getDepartments = () => axios.get(API);
export const createDepartment = (name) => axios.post(API, { name });
export const renameDepartment = (id, name) => axios.put(`${API}/${encodeURIComponent(id)}`, { name });
export const deleteDepartment = (id) => axios.delete(`${API}/${encodeURIComponent(id)}`);
export const changeJobDepartment = (jobId, departmentId) => axios.put(`${API}/jobs/${encodeURIComponent(jobId)}`, { departmentId });
export const reassignDepartmentJobs = (id, toDepartmentId) => axios.post(`${API}/${encodeURIComponent(id)}/reassign-jobs`, { toDepartmentId });
