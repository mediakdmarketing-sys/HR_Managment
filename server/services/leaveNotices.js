// In-app notice to HR when an employee sends a leave request from the leave page.
import { firestore } from "../config/firebase.js";
import { isActiveHrRecord } from "../utils/employeeDirectory.js";

// A failed notice must not undo the request.
export const notifyHrOfLeaveRequest = async (request, employeeName) => {
  try {
    const snapshot = await firestore.collection("employees").where("role", "==", "HR").get();
    const reviewers = snapshot.docs.filter((doc) => isActiveHrRecord(doc.data()) && doc.id !== request.employeeId);
    const dates = request.startDate === request.endDate ? request.startDate : `${request.startDate} to ${request.endDate}`;
    await Promise.all(reviewers.map((doc) => firestore.collection("notifications").doc(`leave-request_${request.id}_${doc.id}`).set({
      recipientEmployeeId: doc.id,
      type: "leave_submitted",
      title: "Leave request to review",
      message: `${employeeName || "An employee"} requested ${request.type} (${dates}).`,
      entityId: request.id,
      employeeId: request.employeeId,
      isRead: false,
      createdAt: new Date().toISOString(),
    })));
  } catch (error) {
    console.error("Leave request notification failed:", error.code || "error");
  }
};
