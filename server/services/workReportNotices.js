// In-app notice to the people who review work reports.
import { firestore } from "../config/firebase.js";
import { isActiveHrRecord } from "../utils/employeeDirectory.js";
import { hasPermission } from "../utils/permissions.js";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// A failed notice must not undo the submission.
export const notifyReviewers = async (report) => {
  try {
    const snapshot = await firestore.collection("employees").where("role", "==", "HR").get();
    const reviewers = snapshot.docs.filter((doc) => isActiveHrRecord(doc.data()) && hasPermission(doc.data(), "reports") && doc.id !== report.employeeId);
    await Promise.all(reviewers.map((doc) => firestore.collection("notifications").doc(`work-report_${report.id}_${doc.id}`).set({
      recipientEmployeeId: doc.id,
      type: "work_report_submitted",
      title: "Work report to review",
      message: `${report.employeeName || "An employee"} submitted the work report for ${MONTHS[report.month - 1]} ${report.year}.`,
      entityId: report.id,
      employeeId: report.employeeId,
      isRead: false,
      createdAt: new Date().toISOString(),
    })));
  } catch (error) {
    console.error("Work report notification failed:", error.code || "error");
  }
};
