import axios from "axios";

const API_BASE = import.meta.env.VITE_API_URL ?? "http://localhost:5000/api";
const API = `${API_BASE}/hr-access`;

export const getHrAccess = () => axios.get(API);
export const giveHrAccess = (body) => axios.post(API, body);
export const removeHrAccess = (id) => axios.delete(`${API}/${encodeURIComponent(id)}`);
