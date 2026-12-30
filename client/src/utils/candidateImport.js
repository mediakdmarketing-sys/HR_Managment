// The rules of the bulk candidate import: reading a spreadsheet's rows and spotting problems.
const HEADERS = {
  name: ["name", "full name", "candidate name", "candidate"],
  email: ["email", "email address", "e-mail"],
  phone: ["phone", "phone number", "mobile", "mobile number", "contact number", "telephone"],
};
const EMAIL = /^[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]{2,}$/;
const clean = (value) => String(value ?? "").trim();
const digits = (value) => clean(value).replace(/\D/g, "");

// `table` is rows of cells, the first being the headings. Columns may be in any order.
export const candidatesFromTable = (table) => {
  const header = (table[0] || []).map((cell) => clean(cell).toLowerCase());
  const column = Object.fromEntries(Object.entries(HEADERS).map(([key, names]) => [key, header.findIndex((cell) => names.includes(cell))]));
  if (column.name < 0) throw new Error('The first row needs a "Name" column (and "Email" or "Phone").');
  return table.slice(1)
    .map((cells) => Object.fromEntries(Object.entries(column).map(([key, index]) => [key, index < 0 ? "" : clean(cells[index])])))
    .filter((row) => row.name || row.email || row.phone);
};

// Why a row cannot or should not be imported, or "" when it is ready. `others` are candidates already
// saved plus the rows above this one. A CV counts as a way to reach someone, as on the single form.
export const rowProblem = (row, others) => {
  if (!clean(row.name)) return "Enter a name.";
  const email = clean(row.email).toLowerCase();
  if (email && !EMAIL.test(email)) return "The email address is not valid.";
  if (!email && !clean(row.phone) && !row.file) return "Needs an email address or a phone number.";
  const phone = digits(row.phone);
  if (email && others.some((other) => clean(other.email).toLowerCase() === email)) return "Already in the list (same email).";
  if (phone.length >= 9 && others.some((other) => digits(other.phone) === phone)) return "Already in the list (same phone).";
  return "";
};
