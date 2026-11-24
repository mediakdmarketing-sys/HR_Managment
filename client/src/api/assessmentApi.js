import axios from "axios";
import { configureApiAuth } from "../config/axiosAuth";

const API_BASE = import.meta.env.VITE_API_URL ?? "http://localhost:5000/api";

// The candidate has no account: these requests carry only the token from their link.
const candidate = axios.create({ baseURL: `${API_BASE}/assessment` });
export const openAssessment = (token) => candidate.post("/open", { token });
export const startAssessment = (token) => candidate.post("/start", { token });
export const saveAssessment = (token, answers) => candidate.post("/save", { token, answers });
export const submitAssessment = (token, answers) => candidate.post("/submit", { token, answers });
// A voice note for one question: the recording is sent as text and checked again on the server.
export const uploadAssessmentAudio = (token, questionId, { fileName, fileBase64, durationSeconds }) => candidate.post("/audio", { token, questionId, fileName, fileBase64, durationSeconds });
export const removeAssessmentAudio = (token, questionId) => candidate.post("/audio/remove", { token, questionId });

// HR.
const hr = axios.create({ baseURL: `${API_BASE}/recruitment/assessments` });
configureApiAuth(hr);
const id = encodeURIComponent;

export const getAssessmentOverview = () => hr.get("/");
export const saveAssessmentSettings = (payload) => hr.put("/settings", payload);
export const getQuestionnaire = (questionnaireId) => hr.get(`/questionnaires/${id(questionnaireId)}`);
export const saveQuestionnaire = (questionnaireId, payload) => (questionnaireId
  ? hr.put(`/questionnaires/${id(questionnaireId)}`, payload)
  : hr.post("/questionnaires", payload));
export const installOfficialQuestionnaires = (items) => hr.post("/questionnaires/install-official", { items });
export const installProposedQuestionnaires = (items) => hr.post("/questionnaires/install-proposed", { items });
export const restoreQuestionnaire = (questionnaireId) => hr.post(`/questionnaires/${id(questionnaireId)}/restore`);
export const publishQuestionnaire = (questionnaireId) => hr.post(`/questionnaires/${id(questionnaireId)}/publish`);
export const archiveQuestionnaire = (questionnaireId) => hr.post(`/questionnaires/${id(questionnaireId)}/archive`);
export const deleteQuestionnaire = (questionnaireId) => hr.delete(`/questionnaires/${id(questionnaireId)}`);

export const getApplicationAssessment = (applicationId) => hr.get(`/applications/${id(applicationId)}`);
export const assignAssessment = (applicationId, questionnaireId) => hr.post(`/applications/${id(applicationId)}/assign`, { questionnaireId });
export const createAssessmentLink = (applicationId) => hr.post(`/applications/${id(applicationId)}/link`);
export const emailAssessmentLink = (applicationId, resend) => hr.post(`/applications/${id(applicationId)}/invitation`, { resend });
export const cancelAssessment = (applicationId) => hr.post(`/applications/${id(applicationId)}/cancel`);
export const extendAssessment = (applicationId, days) => hr.post(`/applications/${id(applicationId)}/extend`, { days });
export const allowAssessmentAttempt = (applicationId) => hr.post(`/applications/${id(applicationId)}/allow-attempt`);
export const reviewAssessment = (applicationId, payload) => hr.put(`/applications/${id(applicationId)}/review`, payload);
// A recording, fetched with HR's sign-in and played from memory: it has no public address.
export const fetchAssessmentAudio = (applicationId, attempt, questionId) => hr.get(`/applications/${id(applicationId)}/audio/${id(attempt)}/${id(questionId)}`, { responseType: "blob" });
