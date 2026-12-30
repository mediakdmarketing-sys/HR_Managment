// The monthly report upload link pages. They use their own client, without the HR sign-in: the
// private token in the request body is what grants access.
import axios from "axios";

const API_BASE = import.meta.env.VITE_API_URL ?? "http://localhost:5000/api";
const client = axios.create({ baseURL: `${API_BASE}/report-upload`, timeout: 60000 });

export const checkUploadLink = (token) => client.post("/check", { token });
export const sendReport = (payload) => client.post("", payload);
