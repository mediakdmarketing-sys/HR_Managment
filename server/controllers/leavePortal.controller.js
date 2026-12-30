import { sendLeaveCodeMail, sendLeaveLinkMail } from "../services/mailService.js";
import { createLeavePortal } from "../services/leavePortalService.js";
import { submitPortalLeave } from "../services/leaveService.js";
import { firestore } from "../config/firebase.js";
import { appLinkBase } from "../config/origins.js";

const portal = createLeavePortal({
  database: { collection: (name) => firestore.collection(name), runTransaction: (work) => firestore.runTransaction(work) },
  mail: { link: sendLeaveLinkMail, code: sendLeaveCodeMail },
  submitLeave: submitPortalLeave,
  linkBase: appLinkBase,
});

const answer = (work, statusCode = 200) => async (req, res) => {
  try {
    return res.status(statusCode).json({ success: true, data: await work(req) });
  } catch (error) {
    const code = Number.isInteger(error.statusCode) ? error.statusCode : 500;
    if (code === 500) console.error("Leave portal request failed:", error.code || error.message);
    return res.status(code).json({ success: false, code: error.code, message: code === 500 ? "Something went wrong. Please try again." : error.message });
  }
};

const actor = (req) => req.user.name || req.user.email || req.user.id || "HR";
const session = (req) => req.get("x-leave-session") || "";

export const linkList = answer(() => portal.list());
export const createAllLinks = answer((req) => portal.createAll(actor(req), req.get("origin")));
export const linkStatus = answer((req) => portal.status(req.params.employeeId));
export const createLink = answer((req) => portal.create(req.params.employeeId, actor(req), req.get("origin")), 201);
export const regenerateLink = answer((req) => portal.regenerate(req.params.employeeId, actor(req), req.get("origin")));
export const revokeLink = answer((req) => portal.revoke(req.params.employeeId, actor(req), req.body?.reason));

export const requestCode = answer((req) => portal.requestCode(req.body?.token));
export const verifyCode = answer((req) => portal.verify(req.body?.token, req.body?.code));
export const myLeave = answer((req) => portal.overview(session(req)));
export const submitMyLeave = answer((req) => portal.submit(session(req), req.body), 201);
