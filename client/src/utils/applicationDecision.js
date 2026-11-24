// Saving HR's decision on one application: the same steps wherever HR chooses a status.
import { saveApplicationStatus } from "../api/recruitmentApi";
import { statusConsequence, statusOf } from "./applicationStatus";
import { confirmAction } from "./confirm";
import { errorMessage } from "./friendlyMessage";
import { toast } from "./toast";
import { automationNote } from "./automationNote";

export const SAVE_FAILED = "We couldn't save the HR review. Please check your information and try again.";

/**
 * `confirm`: ask first (a status picked from a list); a "Save" button is already explicit.
 * Resolves "saved", "failed" (reload: someone else may have changed it) or "cancelled".
 */
export const decideApplication = async ({ application, status, who = "The application", jobTitle = "", confirm = true }) => {
  const from = statusOf(application);
  if (status === from) return "cancelled";
  if (confirm) {
    const subject = jobTitle ? `${who} · ${jobTitle}` : who;
    const agreed = await confirmAction(`${subject}\n${from} → ${status}\n\n${statusConsequence(status)}`, { title: `Change the status to ${status}?`, confirmLabel: "Save status", tone: status === "Rejected" ? "danger" : "primary" });
    if (!agreed) return "cancelled";
  }
  try {
    const response = await saveApplicationStatus(application.id || application.applicationId, status, from);
    const automated = automationNote(response?.data?.automation);
    toast.success(`${who}: status saved as ${status}.${automated}`);
    return "saved";
  } catch (error) {
    toast.error(errorMessage(error, SAVE_FAILED));
    return "failed";
  }
};
