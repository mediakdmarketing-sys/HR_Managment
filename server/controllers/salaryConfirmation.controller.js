import { sendSalaryCodeMail, sendSalaryConfirmationMail } from "../services/mailService.js";
import { createSalaryConfirmation } from "../services/salaryConfirmationService.js";
import { confirmationSource } from "../services/payrollService.js";
import { firestore } from "../config/firebase.js";
import { appLinkBase } from "../config/origins.js";

const confirmation = createSalaryConfirmation({
  database: { collection: (name) => firestore.collection(name), runTransaction: (work) => firestore.runTransaction(work) },
  source: confirmationSource,
  mail: { link: sendSalaryConfirmationMail, code: sendSalaryCodeMail },
  linkBase: appLinkBase,
});

const answer = (work, statusCode = 200) => async (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    return res.status(statusCode).json({ success: true, data: await work(req) });
  } catch (error) {
    const code = Number.isInteger(error.statusCode) ? error.statusCode : 500;
    if (code === 500) console.error("Salary confirmation request failed:", error.code || error.message);
    return res.status(code).json({ success: false, code: error.code, message: code === 500 ? "Something went wrong. Please try again." : error.message });
  }
};

const actor = (req) => req.user.name || req.user.email || req.user.id || "HR";
const session = (req) => req.get("x-salary-session") || "";
const target = (req) => [req.params.employeeId, req.params.period];

export const confirmationView = answer((req) => confirmation.view(...target(req)));
export const confirmationGenerate = answer((req) => confirmation.generate(...target(req), actor(req)), 201);
export const confirmationSend = answer((req) => confirmation.send(...target(req), actor(req), req.get("origin")));
export const confirmationAct = answer((req) => confirmation.act(...target(req), req.params.action, actor(req), req.body?.note));

export const requestCode = answer((req) => confirmation.requestCode(req.body?.token));
export const verifyCode = answer((req) => confirmation.verify(req.body?.token, req.body?.code));
export const myStatement = answer((req) => confirmation.overview(session(req)));
export const respond = answer((req) => confirmation.respond(session(req), req.body || {}));
