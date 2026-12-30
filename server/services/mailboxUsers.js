// The HR users a mailbox can be opened to: ids and names only.
import { firestore } from "../config/firebase.js";
import { isActiveHrRecord } from "../utils/employeeDirectory.js";

export const activeHrUsers = async () => (await firestore.collection("employees").where("role", "==", "HR").get()).docs
  .filter((doc) => isActiveHrRecord(doc.data()))
  .map((doc) => ({ id: doc.id, name: doc.data().name || doc.data().email || doc.id }))
  .sort((a, b) => a.name.localeCompare(b.name));
