// Phone number helpers shared by WhatsApp and candidate records. (Text messaging by SMS was removed
// from the HRMS; only these number checks remain.)
// Country calling codes where a trunk '0' immediately after the country code is invalid in E.164
// (e.g. +94 0742224763 -> +94 742224763). Ordered longest-first for prefix matching.
const TRUNK_ZERO_INVALID_CODES = [
  "998", "996", "995", "994", "993", "992", "977", "976", "975", "974", "973", "972", "971", "970",
  "968", "967", "966", "965", "964", "963", "962", "961", "960", "886", "880", "856", "855", "853", "852",
  "598", "597", "595", "593", "591", "507", "506", "505", "504", "503", "502", "423", "421", "420",
  "389", "387", "386", "385", "381", "380", "375", "374", "373", "372", "371", "370", "359", "358",
  "357", "356", "355", "354", "353", "352", "351", "268", "267", "266", "265", "264", "263", "262",
  "261", "260", "258", "257", "256", "255", "254", "253", "252", "251", "250", "249", "248", "244",
  "243", "242", "241", "240", "239", "238", "237", "236", "235", "234", "233", "232", "231", "230",
  "229", "228", "227", "226", "225", "224", "223", "222", "221", "220", "218", "216", "213", "212",
  "98", "95", "94", "93", "92", "91", "90", "86", "84", "82", "81", "66", "65", "64", "63", "62", "61", "60",
  "58", "57", "56", "55", "54", "53", "52", "51", "49", "48", "47", "46", "45", "44", "43", "41", "40",
  "36", "34", "33", "32", "31", "30", "27", "20", "7", "1",
];

const compactPhone = (value) => {
  const raw = String(value || "").trim();
  if (!raw) return "";
  let compact = raw.replace(/[\s().-]/g, "");
  if (compact.startsWith("00")) compact = `+${compact.slice(2)}`;
  return compact;
};

export const trunkZeroCountryCode = (value) => {
  const compact = compactPhone(value);
  if (!/^\+[1-9]\d{7,14}$/.test(compact)) return null;
  const digits = compact.slice(1);
  return TRUNK_ZERO_INVALID_CODES.find((code) => digits.startsWith(`${code}0`)) || null;
};

// International format (+<country code><number>) or null. Local numbers without a country
// code and trunk-zero numbers like +940742224763 are rejected rather than guessed.
export const normalizePhone = (value) => {
  const compact = compactPhone(value);
  if (!/^\+[1-9]\d{7,14}$/.test(compact)) return null;
  if (trunkZeroCountryCode(compact)) return null;
  if (compact.startsWith("+94") && compact.length !== 12) return null;
  return compact;
};

export const phoneProblem = (value) => {
  if (!String(value || "").trim()) return "Missing phone number";
  const cc = trunkZeroCountryCode(value);
  if (cc) {
    // FIX: Provide clear guidance for trunk-zero errors (e.g., +940742224763 → +94742224763)
    const compact = compactPhone(value);
    return `Remove the leading 0 after +${cc} (use international format without the trunk 0, e.g. +94 74 222 4763). Current: ${compact}`;
  }
  return normalizePhone(value) ? null : "Phone number must be in international format, e.g. +94 77 123 4567";
};

export const maskPhone = (value) => {
  const phone = normalizePhone(value) || String(value || "");
  if (phone.length < 6) return phone ? "••••" : "";
  return `${phone.slice(0, 3)} ••• ••${phone.slice(-3)}`;
};
