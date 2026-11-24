// The mailboxes the signed-in HR user may open (incoming and outgoing).
import axios from "axios";
import { configureApiAuth } from "../config/axiosAuth";

const API_BASE = import.meta.env.VITE_API_URL ?? "http://localhost:5000/api";
const client = axios.create({ baseURL: `${API_BASE}/mailboxes` });
configureApiAuth(client);

const boxPath = (id) => `/${encodeURIComponent(id)}`;
const messagePath = (id, uid) => `${boxPath(id)}/messages/${encodeURIComponent(uid)}`;

export const getMailboxes = () => client.get("");
export const getMailboxUsers = () => client.get("/users");
// Reading a mailbox waits for the mail server, so it has an end: after this long HR sees a message (QA U-9).
export const MAILBOX_READ_TIMEOUT_MS = 30000;
export const getMailboxMessages = (id, { folder, page, search }) => client.get(`${boxPath(id)}/messages`, { params: { folder, page, search: search || undefined }, timeout: MAILBOX_READ_TIMEOUT_MS });
export const getMailboxMessage = (id, uid, folder) => client.get(messagePath(id, uid), { params: { folder }, timeout: MAILBOX_READ_TIMEOUT_MS });
export const getMailboxAttachment = (id, uid, index, folder) => client.get(`${messagePath(id, uid)}/attachments/${index}`, { params: { folder }, responseType: "blob" });
export const replyFromMailbox = (id, uid, payload) => client.post(`${messagePath(id, uid)}/reply`, payload);
export const sendFromMailbox = (id, payload) => client.post(`${boxPath(id)}/send`, payload);
