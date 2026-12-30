// The HR access service wired to Firebase and the company mail account.
import { FieldValue } from "firebase-admin/firestore";
import { firebaseAuth, firestore } from "../config/firebase.js";
import { logAudit } from "./auditService.js";
import { createHrAccessService } from "./hrAccessService.js";
import { isMailConfigured, sendHrAccessNoticeMail, sendHrInviteMail } from "./mailService.js";

export const hrAccess = createHrAccessService({
  database: firestore,
  auth: firebaseAuth,
  mail: { ready: isMailConfigured, invite: sendHrInviteMail, notice: sendHrAccessNoticeMail },
  audit: logAudit,
  deleteField: () => FieldValue.delete(),
});
