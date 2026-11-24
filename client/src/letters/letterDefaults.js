import { userToday } from "../utils/userTime.js";
// Default content for offer and service letters. Everything here is editable per letter.

const ONES = [
  "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
  "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

const belowThousand = (number) => {
  const hundreds = Math.floor(number / 100);
  const rest = number % 100;
  const parts = [];
  if (hundreds) parts.push(`${ONES[hundreds]} Hundred`);
  if (rest >= 20) parts.push(`${TENS[Math.floor(rest / 10)]}${rest % 10 ? `-${ONES[rest % 10]}` : ""}`);
  else if (rest) parts.push(ONES[rest]);
  return parts.join(" ");
};

export const numberToWords = (value) => {
  let number = Math.floor(Number(value));
  if (!Number.isFinite(number) || number <= 0) return "";
  const scales = ["", "Thousand", "Million", "Billion"];
  const parts = [];
  for (let scale = 0; number > 0 && scale < scales.length; scale += 1) {
    const chunk = number % 1000;
    if (chunk) parts.unshift(`${belowThousand(chunk)}${scales[scale] ? ` ${scales[scale]}` : ""}`);
    number = Math.floor(number / 1000);
  }
  return parts.join(" ");
};

const CURRENCY_WORDS = { LKR: "Rupees", USD: "US Dollars", INR: "Rupees", GBP: "Pounds", EUR: "Euros" };

export const amountInWords = (currency, amount) => {
  const words = numberToWords(amount);
  if (!words) return "";
  return `${CURRENCY_WORDS[currency] || currency} ${words} Only`;
};

export const formatAmount = (amount) => {
  const number = Number(String(amount).replace(/,/g, ""));
  return Number.isFinite(number) && String(amount).trim() !== ""
    ? number.toLocaleString("en-US")
    : String(amount || "");
};

export const formatLetterDate = (value) => {
  if (!value) return "";
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric" }).format(date);
};

const todayKey = () => userToday();

export const TITLES = ["Mr.", "Ms.", "Mrs.", "Miss", "Dr."];

export const pronouns = (title) => {
  if (title === "Mr.") return { subject: "he", object: "him", possessive: "his" };
  if (["Ms.", "Mrs.", "Miss"].includes(title)) return { subject: "she", object: "her", possessive: "her" };
  return { subject: "they", object: "them", possessive: "their" };
};

const OFFER_LEAVE_POLICY = [
  "Upon successful completion of three (3) months, you will be entitled to five (5) paid holidays per year: January 1st, July 4th, December 25th and Two (2) cultural holidays (with prior manager approval)",
  "All other leave will be considered unpaid and must be approved in advance.",
].join("\n");

// The only role duties the app supplies itself are the ones in the company's signed offer letter,
// and only for that exact position. Every other position starts empty: HR types or picks the duties.
export const BUILT_IN_DUTY_TEMPLATES = [
  {
    id: "signed-junior-full-stack-developer",
    name: "Junior Full Stack Developer",
    builtIn: true,
    duties: [
      "Develop, maintain, and update websites using front-end and back-end technologies, including customizing WordPress websites, themes, plugins, and integrating GoHighLevel (GHL) as required.",
      "Develop, maintain, and troubleshoot commission calculator software and its related functionalities.",
      "Audit and review GHL workflows, automations, integrations, and system configurations to ensure accuracy and proper functionality.",
    ].join("\n"),
  },
];

const samePosition = (first, second) => String(first || "").trim().toLowerCase() === String(second || "").trim().toLowerCase();
export const dutiesFor = (position, templates = BUILT_IN_DUTY_TEMPLATES) =>
  templates.find((template) => samePosition(template.name, position))?.duties || "";

const plainAmount = (value) => String(value ?? "").replace(/,/g, "").trim();
const validAmount = (value) => /^\d+(\.\d{1,2})?$/.test(plainAmount(value)) && Number(plainAmount(value)) > 0;

export const monthName = (month) => {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month || ""))) return "";
  const [year, number] = month.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" }).format(new Date(year, number - 1, 1));
};
const monthBefore = (month) => {
  const [year, number] = month.split("-").map(Number);
  return number === 1 ? `${year - 1}-12` : `${year}-${String(number - 1).padStart(2, "0")}`;
};

// The salary sentence of the offer letter, in one step or two, worded as the signed letter words it.
export const salarySentence = (letter) => {
  const figure = (amount, words) => {
    const money = plainAmount(amount) ? `${letter.currency} ${formatAmount(plainAmount(amount))}` : "[amount]";
    return words ? `${money} (${words})` : money;
  };
  const opening = "The Employee shall be entitled to a monthly salary of ";
  if (plainAmount(letter.initialSalaryAmount) && monthName(letter.salaryChangeMonth)) {
    return `${opening}${figure(letter.initialSalaryAmount, letter.initialSalaryWords)} until ${monthName(monthBefore(letter.salaryChangeMonth))}. Effective ${monthName(letter.salaryChangeMonth)}, the monthly salary shall be increased to ${figure(letter.salaryAmount, letter.salaryWords)}, ${letter.salaryNote}`;
  }
  return `${opening}${figure(letter.salaryAmount, letter.salaryWords)}, ${letter.salaryNote}`;
};

// What stops an offer letter (missing) and what HR must look at before issuing it (check).
export const offerLetterIssues = (letter, company = {}) => {
  const text = (key) => String(letter[key] ?? "").trim();
  const missing = [
    ["employeeId", "Employee ID"], ["fullName", "Full name"], ["address", "Address"], ["designation", "Position"],
    ["joiningDate", "Start date"], ["reportingTo", "Reporting to"], ["responsibilities", "Job responsibilities"],
  ].filter(([key]) => !text(key)).map(([, label]) => label);
  if (!validAmount(letter.salaryAmount)) missing.push("Monthly salary");
  const hasFirst = Boolean(plainAmount(letter.initialSalaryAmount));
  const hasMonth = Boolean(text("salaryChangeMonth"));
  if (hasFirst && !validAmount(letter.initialSalaryAmount)) missing.push("First salary (a number)");
  if (hasFirst && !hasMonth) missing.push("Month the new salary starts");
  if (!hasFirst && hasMonth) missing.push("First salary");
  for (const [key, label] of [["name", "Company name"], ["address", "Company address"], ["phone", "Company phone"], ["email", "Company email"]]) {
    if (!String(company[key] ?? "").trim()) missing.push(label);
  }

  const check = [];
  const name = text("fullName");
  if (name && name.split(/\s+/).length < 2) check.push("The full name is a single word.");
  if (text("address") && !/[,\n]/.test(text("address"))) check.push("The address has only one part.");
  const id = text("nationalId");
  if (!id) check.push("There is no National ID card number.");
  else if (!/^(\d{9}[VvXx]|\d{12})$/.test(id)) check.push("The National ID number is not 9 digits with V or X, or 12 digits.");
  if (/^[a-z]/.test(text("reportingTo"))) check.push("\"Reporting to\" starts with a small letter.");
  if (/^[a-z]/.test(name)) check.push("The name starts with a small letter.");
  if (hasFirst && validAmount(letter.salaryAmount) && Number(plainAmount(letter.salaryAmount)) < Number(plainAmount(letter.initialSalaryAmount))) {
    check.push("The later salary is lower than the first one.");
  }
  return { missing, check };
};

// Fields that are also stored on the employee record.
export const PROFILE_FIELDS = ["title", "designation", "address", "nationalId", "joiningDate"];

const employeeBasics = (employee) => ({
  employeeId: employee.id || "",
  title: employee.title || "Mr.",
  fullName: employee.name || "",
  address: employee.address || "",
  nationalId: employee.nationalId || "",
  designation: employee.designation || employee.role || "",
  department: employee.department || "",
  joiningDate: employee.joiningDate || (employee.createdAt || "").slice(0, 10),
});

export const createOfferLetter = (employee, company) => {
  const basics = employeeBasics(employee);
  return {
    ...basics,
    // The signed letter has no department line; HR may still type one.
    department: "",
    date: todayKey(),
    reportingTo: employee.assignedTeamLead && employee.assignedTeamLead !== "Not assigned"
      ? employee.assignedTeamLead
      : "CEO",
    currency: "LKR",
    salaryAmount: "",
    salaryWords: "",
    // Both empty for a single salary.
    initialSalaryAmount: "",
    initialSalaryWords: "",
    salaryChangeMonth: "",
    salaryNote:
      "inclusive of all applicable allowances, payable in accordance with the Company’s payroll policies.",
    confidentiality:
      "The Employee shall maintain strict confidentiality regarding their salary and compensation details and shall not disclose or share this information with other team members, colleagues, or any other unauthorized persons, except where disclosure is required by law or to exercise applicable legal rights.",
    paymentDay: "10th",
    workDays: "Monday to Saturday",
    // New York is GMT-4 only while daylight saving time is on.
    workHours: "8:00 AM to 6:00 PM – New York Time (GMT-5; GMT-4 during daylight saving time)",
    breaks: "1 hour in total (30-minute meal break and two 15-minute short breaks)",
    responsibilities: dutiesFor(basics.designation),
    responsibilitiesNote:
      "Further details of your duties and performance expectations will be provided during onboarding and training.",
    probationPeriod: "six (6) months",
    leavePolicy: OFFER_LEAVE_POLICY,
    noticePeriod: "one (1) month's",
    employmentTerms: [
      "This offer and your employment are contingent upon your agreement to comply with all Company policies, procedures, and confidentiality requirements.",
      "Detailed terms of employment will be provided in your Employee Agreement, which must be signed upon joining.",
    ].join("\n"),
    workArrangement: "This is a remote (online) position. You are required to:",
    workRequirements: [
      "Work online through Zoom with your camera on during all working hours.",
      "Install and use the company’s Invigilator software for attendance and monitoring.",
      "Maintain a stable internet connection and a quiet, professional workspace.",
    ].join("\n"),
    workRequirementsNote: "Failure to follow these requirements may result in disciplinary action.",
    documentsIntro: "Please submit the following documents:",
    // One document per line; a line starting with "- " is listed under the document above it.
    documentsRequired: [
      "Government-issued ID proof (ID card / Passport) – if not already submitted.",
      "Updated resume.",
      "Address proof – not required if the address is the same as the one mentioned in the ID.",
      "Passport-sized photograph.",
      "Certified educational and professional qualification certificates.",
      "Previous employment documents, including:",
      "- Experience letters.",
      "- Relieving letter.",
      "- Last three months’ payslips, if any.",
      "- Achievement certificates or supporting documents, if any.",
    ].join("\n"),
    documentInstructions: [
      "Ensure all submitted copies are clear and legible.",
      "Scanned copies must be shared through the HR department’s official email.",
      "Do not send documents through WhatsApp.",
    ].join("\n"),
    signatoryName: "",
    signatoryTitle: company.signatoryTitle,
  };
};

export const createServiceLetter = (employee, company) => {
  const basics = employeeBasics(employee);
  const isActive = employee.status === "Active";
  return {
    ...basics,
    date: todayKey(),
    referenceNo: `${employee.id || "EMP"}/SL/${userToday().slice(0, 4)}`,
    currentlyEmployed: isActive,
    lastWorkingDate: employee.lastWorkingDate || (isActive ? "" : todayKey()),
    employmentType: "Full-time",
    workArrangement: "Remote (online)",
    responsibilities: "",
    conduct:
      "During the period of service, {name} demonstrated professionalism, dedication, and a strong commitment to {possessive} responsibilities. {Subject} maintained good conduct and character throughout {possessive} employment with us.",
    purpose: "whatever purpose it may serve",
    signatoryName: "",
    signatoryTitle: company.signatoryTitle,
  };
};

export const CONTRACT_TYPES = ["Full-time", "Part-time", "Contract", "Internship"];

// A new contract: the person's saved details and the terms of the company's signed offer letter.
// The salary is left empty for HR to fill in. The agreement wording is in contractStandard.js.
export const createContract = (person, company) => {
  const basics = employeeBasics(person);
  return {
    date: todayKey(),
    referenceNo: "",
    title: basics.title,
    fullName: basics.fullName,
    address: basics.address,
    nationalId: basics.nationalId,
    email: person.email || "",
    phone: person.phone || "",
    // Same fallback as the offer letter: the employee's designation, else their role (QA L-1).
    designation: person.designation || person.jobTitle || person.role || "",
    department: basics.department,
    reportingTo: person.assignedTeamLead && person.assignedTeamLead !== "Not assigned" ? person.assignedTeamLead : "",
    contractType: "",
    startDate: person.joiningDate || "",
    endDate: "",
    currency: "LKR",
    salaryAmount: "",
    salaryWords: "",
    paymentDay: "10th",
    workDays: "Monday to Saturday",
    workHours: "8:00 AM to 6:00 PM – New York Time (GMT-5; GMT-4 during daylight saving time)",
    terms: "",
    format: "standard",
    agreementDate: todayKey(),
    duties: dutiesFor(person.designation || person.jobTitle || person.role || ""),
    probationPeriod: "six (6) months",
    leavePolicy: OFFER_LEAVE_POLICY,
    noticePeriod: "one (1) month's",
    includedClauses: "",
    initialSalaryAmount: "",
    initialSalaryWords: "",
    salaryChangeMonth: "",
    ...Object.fromEntries([1, 2].flatMap((number) => ["Name", "Position", "Company", "Relation", "Email", "Phone"].map((key) => [`referee${number}${key}`, ""]))),
    signatoryName: "",
    signatoryTitle: company.signatoryTitle || "",
  };
};

// Replaces {name}, {subject}, {Subject}, {object}, {possessive} in free-text paragraphs.
export const fillPronouns = (text, letter) => {
  const words = pronouns(letter.title);
  const capitalize = (word) => word.charAt(0).toUpperCase() + word.slice(1);
  return String(text || "")
    .replaceAll("{name}", `${letter.title} ${letter.fullName}`.trim())
    .replaceAll("{Subject}", capitalize(words.subject))
    .replaceAll("{subject}", words.subject)
    .replaceAll("{object}", words.object)
    .replaceAll("{possessive}", words.possessive);
};

// "One\n- under one\nTwo" -> [{ text: "One", items: ["under one"] }, { text: "Two", items: [] }].
export const outline = (text) =>
  String(text || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .reduce((entries, line) => {
      const nested = /^-\s+/.test(line);
      if (nested && entries.length) entries.at(-1).items.push(line.replace(/^-\s+/, ""));
      else entries.push({ text: line.replace(/^-\s+/, ""), items: [] });
      return entries;
    }, []);

export const lines = (text) =>
  String(text || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
