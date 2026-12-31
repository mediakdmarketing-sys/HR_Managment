import axios from "axios";
import { configureApiAuth } from "../config/axiosAuth";

const API_BASE = import.meta.env.VITE_API_URL ?? "http://localhost:5000/api";
const attendance = axios.create({ baseURL: `${API_BASE}/attendance` });
configureApiAuth(attendance);

export const getAttendanceRecords = () => attendance.get("/");
export const getCompanyHolidays = () => attendance.get("/holidays");
export const addCompanyHoliday = (body) => attendance.post("/holidays", body);
export const removeCompanyHoliday = (date) => attendance.delete(`/holidays/${encodeURIComponent(date)}`);
// `dryRun`: the server checks every row (including duplicates) and saves nothing.
// `source: "manual"`: HR typed these, so a worked day needs both clock times.
// `sourceTimeZone`: the zone a file was exported in ("America/New_York", "Asia/Colombo" or
// "unknown"). Unknown rows are saved flagged for HR review, never guessed.
export const importAttendanceRecords = (records, { dryRun = false, source, sourceTimeZone } = {}) =>
  attendance.post("/import", { records, ...(dryRun ? { dryRun } : {}), ...(source ? { source } : {}), ...(sourceTimeZone ? { sourceTimeZone } : {}) });

export const getAttendanceRecord = (id) => attendance.get(`/${encodeURIComponent(id)}`);
export const getAttendanceHistory = (employeeId, month) => attendance.get("/history", { params: { employeeId, month } });
// `values.confirmTimeZone` (optional): HR states the time zone of a record that has none confirmed.
export const updateAttendanceRecord = (id, values, version) => attendance.put(`/${encodeURIComponent(id)}`, { values, version });
// HR's decision on an Absent day with clock times: { decision: "absent" | "worked", reason, version, values }.
export const resolveAttendanceConflict = (id, body) => attendance.post(`/${encodeURIComponent(id)}/resolve-conflict`, body);
// What a delete would remove: { scope: { type: "records" | "date" | "month", employeeId, date, month }, ids }.
export const confirmAttendanceDate = (id, body) => attendance.post(`/${encodeURIComponent(id)}/confirm-date`, body);
export const previewAttendanceDelete = (body) => attendance.post("/delete-preview", body);
// Deletes exactly the reviewed records ([{ id, version }]), with a reason, or nothing.
export const deleteAttendanceRecords = (body) => attendance.post("/delete", body);
// The same edit on other dates HR chose: a preview that saves nothing, then the confirmed save.
export const previewAttendanceApply = (id, body) => attendance.post(`/${encodeURIComponent(id)}/apply-preview`, body);
export const applyAttendanceToDates = (id, body) => attendance.post(`/${encodeURIComponent(id)}/apply`, body);
