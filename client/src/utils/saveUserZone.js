// Changes the signed-in user's time zone: shown at once, saved to their account, and put back if the
// save fails. Only the signed-in person's own record can be written (the server takes no user id).
import { saveMyTimeZone } from "../api/authApi";
import { toast } from "./toast";
import { applyUserZone, getUserZone, timeZoneLabel } from "./userTime";

export const saveUserZone = async (zone) => {
  const previous = getUserZone();
  if (zone === previous) return;
  applyUserZone(zone);
  try {
    await saveMyTimeZone(zone);
    toast.success(`Saved. The HRMS now shows ${timeZoneLabel(zone)} for you.`);
  } catch (error) {
    applyUserZone(previous);
    toast.error(error.response?.data?.message || "Your time zone could not be saved. Nothing was changed.");
  }
};
