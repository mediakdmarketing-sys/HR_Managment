const CURRENCIES = [
  ["LKR", "LKR — Sri Lankan rupee"],
  ["USD", "USD — US dollar"],
  ["INR", "INR — Indian rupee"],
  ["GBP", "GBP — British pound"],
  ["EUR", "EUR — Euro"],
  ["AUD", "AUD — Australian dollar"],
  ["CAD", "CAD — Canadian dollar"],
  ["AED", "AED — UAE dirham"],
  ["PHP", "PHP — Philippine peso"],
  ["PKR", "PKR — Pakistani rupee"],
  ["BDT", "BDT — Bangladeshi taka"],
];

/** The dropdown list; a different currency already stored on the record stays selectable. */
export const currencyOptions = (current) => {
  const code = String(current || "").toUpperCase();
  return code && !CURRENCIES.some(([value]) => value === code) ? [...CURRENCIES, [code, code]] : CURRENCIES;
};
