// Each HR user's own display time zone, kept on their own employee record. It only changes how dates
// are shown to that user: stored timestamps, attendance, leave and pay never depend on it.
import { OFFICIAL_TIME_ZONE, isSupportedTimeZone } from "./officialTime.js";

export const TIME_ZONE_PREFERENCE_FIELD = "timeZonePreference";

/** The saved choice, or New York (the previous behaviour) when there is none. */
export const timeZonePreferenceOf = (record) =>
  (isSupportedTimeZone(record?.[TIME_ZONE_PREFERENCE_FIELD]) ? record[TIME_ZONE_PREFERENCE_FIELD] : OFFICIAL_TIME_ZONE);
