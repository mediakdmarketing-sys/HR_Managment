// Reads salary and leave facts out of the TEXT of an Offer Letter. PURE: no database, no files, no clock beyond
// the `today` it is given.
//
// The rule is the same everywhere: a value is returned only when the text states it. Nothing is filled in from
// company defaults, and nothing is chosen between two statements. What is missing, unclear or contradictory is
// left empty and named in `flags`, each one tied to the field it affects:
//   { field, level: "missing" | "check" | "conflict", message }
// HR reviews and confirms every value before it is saved; this only saves the typing.

const MONTH_NAMES = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH = "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\b\\.?";
const ORDINAL = "(?:st|nd|rd|th)?";
const DATE = `(?:${MONTH}\\s+\\d{1,2}${ORDINAL},?\\s+\\d{4}|\\d{1,2}${ORDINAL}\\s+(?:of\\s+)?${MONTH},?\\s+\\d{4}|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}\\s?[./-]\\s?\\d{1,2}\\s?[./-]\\s?\\d{4})`;
const CURRENCY = "(?:LKR|SLR|INR|USD|US\\$|Rs\\.?|₹|\\$)";
const FIGURE = "\\d{1,3}(?:,\\d{2,3})+(?:\\.\\d{1,2})?|\\d+(?:\\.\\d{1,2})?";
const NUMBER_WORDS = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const SCALES = { hundred: 100, thousand: 1_000, lakh: 100_000, lakhs: 100_000, lac: 100_000, million: 1_000_000, crore: 10_000_000 };
const COUNT_WORD = `(?:\\d{1,3}|${Object.keys(NUMBER_WORDS).join("|")})`;

const pad = (value) => String(value).padStart(2, "0");
const realDate = (year, month, day) => {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? `${year}-${pad(month)}-${pad(day)}` : "";
};
const monthNumber = (name) => MONTH_NAMES.findIndex((full) => full.startsWith(String(name).toLowerCase().replace(/\./g, "").slice(0, 3))) + 1;

/** { iso, ambiguous }: a numeric date such as 05/06/2026 could be either day, so it is never guessed. */
export const parseDate = (value) => {
  const text = String(value ?? "").trim();
  let found = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (found) return { iso: realDate(+found[1], +found[2], +found[3]), ambiguous: false };
  found = text.match(new RegExp(`^(${MONTH})\\s+(\\d{1,2})${ORDINAL},?\\s+(\\d{4})$`, "i"));
  if (found) return { iso: realDate(+found[3], monthNumber(found[1]), +found[2]), ambiguous: false };
  found = text.match(new RegExp(`^(\\d{1,2})${ORDINAL}\\s+(?:of\\s+)?(${MONTH}),?\\s+(\\d{4})$`, "i"));
  if (found) return { iso: realDate(+found[3], monthNumber(found[2]), +found[1]), ambiguous: false };
  found = text.match(/^(\d{1,2})\s?[./-]\s?(\d{1,2})\s?[./-]\s?(\d{4})$/);
  if (!found) return { iso: "", ambiguous: false };
  const [first, second, year] = [+found[1], +found[2], +found[3]];
  if (first > 12) return { iso: realDate(year, second, first), ambiguous: false };
  if (second > 12) return { iso: realDate(year, first, second), ambiguous: false };
  if (first === second) return { iso: realDate(year, first, second), ambiguous: false };
  return { iso: "", ambiguous: true };
};

/** "Forty Thousand" -> 40000; anything that is not plain English number words -> null. */
export const wordsToNumber = (words) => {
  const parts = String(words ?? "").toLowerCase().replace(/[-,]/g, " ").split(/\s+/).filter((part) => part && part !== "and" && part !== "only");
  if (!parts.length) return null;
  let total = 0;
  let current = 0;
  for (const part of parts) {
    if (part in NUMBER_WORDS) current += NUMBER_WORDS[part];
    else if (part === "hundred") current = (current || 1) * 100;
    else if (part in SCALES) { total += (current || 1) * SCALES[part]; current = 0; } else return null;
  }
  return total + current;
};

const countOf = (value) => (value === undefined || value === null ? null : /^\d+$/.test(value) ? Number(value) : NUMBER_WORDS[String(value).toLowerCase()] ?? null);

const tidy = (text) => String(text ?? "").replace(/\r\n?/g, "\n").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[ \t ]+/g, " ").replace(/ *\n */g, "\n").trim();
const shorten = (text) => { const clean = String(text ?? "").replace(/\s+/g, " ").trim(); return clean.length > 240 ? `${clean.slice(0, 237)}...` : clean; };

// The text as sentences. A numbered heading, a "Label:" line or an empty line also ends one, so a heading or a
// signature line is never read as part of the sentence before it.
const sentencesOf = (text) => {
  const blocks = [];
  let current = "";
  const end = () => { if (current.trim()) blocks.push(current.trim()); current = ""; };
  for (const line of text.split("\n")) {
    if (!line) { end(); continue; }
    if (/^\d{1,2}[.)]\s+[A-Z]/.test(line)) { end(); blocks.push(line); continue; }
    if (/^[A-Z][A-Za-z &/]{1,35}:/.test(line)) end();
    current += `${current ? " " : ""}${line}`;
  }
  end();
  return blocks.flatMap((block) => block.split(/(?<!\b(?:Rs|No|Mr|Ms|Mrs|Dr|Ref|St)\.)(?<=[.!?])\s+(?=[A-Z0-9(])/)).map((sentence) => sentence.trim()).filter(Boolean);
};

const unique = (values) => [...new Set(values)];

const readDates = (text, flags, today) => {
  const flag = (field, level, message) => flags.push({ field, level, message });
  const result = { issueDate: "", startDate: "", signedOn: "" };
  const one = (field, label, matches, missing) => {
    const parsed = matches.map((value) => ({ value, ...parseDate(value) }));
    if (parsed.some((item) => item.ambiguous)) return flag(field, "check", `${label}: "${parsed.find((item) => item.ambiguous).value}" could be read two ways. Enter the date from the document.`);
    const dates = unique(parsed.map((item) => item.iso).filter(Boolean));
    if (dates.length > 1) return flag(field, "conflict", `${label}: the letter gives different dates (${dates.join(", ")}).`);
    if (!dates.length) return missing && flag(field, "missing", missing);
    result[field] = dates[0];
    return undefined;
  };
  const all = (pattern) => [...text.matchAll(pattern)].map((match) => match[1]);
  // The letter's own date: the first line that starts with "Date:" (a signature line starts with "Signature:").
  one("issueDate", "Issue date", all(new RegExp(`^(?:Date|Issue Date|Date of Issue)\\s*[:\\-]\\s*(${DATE})`, "gim")).slice(0, 1), "The letter's own date was not found.");
  one("startDate", "Start date", all(new RegExp(`(?:(?:Start|Commencement|Joining) Date|Date of (?:Joining|Commencement))\\s*[:\\-]\\s*(${DATE})`, "gi")), "A start date was not found.");
  one("signedOn", "Signed date", all(new RegExp(`(?:Signature\\b[^\\n]{0,60}?\\b[DP]ate|Signed on|Date of Signature)\\s*[:\\-]?\\s*(${DATE})`, "gi")), "No signing date was read.");
  if (result.issueDate > today) { flag("issueDate", "conflict", `The letter is dated ${result.issueDate}, which is in the future.`); result.issueDate = ""; }
  if (result.signedOn > today) { flag("signedOn", "conflict", `The signing date ${result.signedOn} is in the future.`); result.signedOn = ""; }
  // Whether it is signed cannot be seen from text.
  flag("signedStatus", "check", "The app cannot verify a signature. Open the document and choose whether it is signed.");
  return result;
};

const readReference = (text, flags) => {
  const number = text.match(/\b(?:Ref(?:erence)?\.?(?:\s*(?:No\.?|Number))?|Letter No\.?)\s*[:#]\s*([A-Z0-9][A-Z0-9/._-]{2,60})/i);
  if (number) return { reference: number[1].replace(/[.]+$/, ""), title: "" };
  const subject = text.match(/^Subject\s*:\s*(.{4,160})$/im)?.[1]?.trim() || "";
  if (subject) flags.push({ field: "reference", level: "check", message: "The letter has no reference number, so its subject line is used." });
  else flags.push({ field: "reference", level: "missing", message: "No reference number or subject line was found." });
  return { reference: subject.slice(0, 120), title: subject };
};

const readName = (text) => {
  const dear = text.match(/\bDear\s+(?:(?:Mr|Ms|Mrs|Miss|Dr)\s*[.,]?\s*)?([A-Z][A-Za-z.' -]{2,80}?)\s*[,:]/);
  const accept = text.match(/\b[I|l],\s*([A-Z][A-Za-z.' -]{2,80}?),\s*accept/);
  return (dear?.[1] || accept?.[1] || "").trim();
};

const QUALIFIER_DATE = `(?:(${DATE})|(${MONTH})\\s*,?\\s+(\\d{4}))`;
const qualifier = (segment, words) => {
  const found = segment.match(new RegExp(`\\b(?:${words})\\s+(?:the\\s+)?(?:month of\\s+)?${QUALIFIER_DATE}`, "i"));
  if (!found) return null;
  if (found[1]) { const date = parseDate(found[1]).iso; return date ? { month: date.slice(0, 7), date } : null; }
  return { month: `${found[3]}-${pad(monthNumber(found[2]))}`, date: "" };
};
const FROM_WORDS = "from|effective from|effective|with effect from|starting|starting from|commencing|as of|w\\.e\\.f\\.?";
const TO_WORDS = "until|till|up to|upto|through|up until";
const currencyOf = (written) => {
  const value = written.toUpperCase().replace(/\./g, "");
  if (value === "LKR" || value === "SLR") return "LKR";
  if (value === "INR" || value === "₹") return "INR";
  if (value === "USD" || value === "US$") return "USD";
  return ""; // "Rs" and "$" do not say which country's money it is.
};

const readSalary = (sentences, startDate, flags) => {
  const flag = (field, level, message) => flags.push({ field, level, message });
  const lines = [];
  const relevant = sentences.filter((sentence) => /\b(salary|remuneration|basic pay|monthly pay|stipend)\b/i.test(sentence) && !/\b(deduct\w*|penalty|bond|fine)\b/i.test(sentence));
  for (const sentence of relevant) {
    const money = new RegExp(`(${CURRENCY})\\s?(${FIGURE})(?:\\s?/-)?|(${FIGURE})\\s?(LKR|SLR|INR|USD)\\b`, "g");
    const found = [...sentence.matchAll(money)].filter((match) => !/allowance\s+(?:of\s+)?$/i.test(sentence.slice(0, match.index)));
    if (!found.length) continue;
    if (/\b(per annum|per year|annual(?:ly)?|yearly|p\.a\.)\b/i.test(sentence) && !/\b(month|monthly)\b/i.test(sentence)) {
      flag("salary", "check", "The letter states a yearly figure. No monthly salary is worked out from it.");
      continue;
    }
    const inclusive = /\b(inclusive of (?:all )?(?:applicable )?allowances|all[- ]inclusive)\b/i.test(sentence) ? "yes"
      : /\b(excluding (?:any |all )?allowances|exclusive of (?:all )?allowances|plus allowances)\b/i.test(sentence) ? "no" : "unknown";
    // Each amount's own wording: the text after the previous amount up to the next one, cut at "and", ";" or "thereafter".
    const ends = found.map((match) => {
      const after = sentence.slice(match.index + match[0].length);
      const words = after.match(/^\s*\(\s*(?:Rupees|Rs\.?|Sri Lankan Rupees|Indian Rupees|US Dollars|Dollars)?\s*([A-Za-z ,-]+?)\s*(?:Rupees|Dollars)?\s*(?:Only)?\s*\)/i);
      return { end: match.index + match[0].length + (words ? words[0].length : 0), words: words?.[1] ?? "" };
    });
    found.forEach((match, index) => {
      const written = match[2] ?? match[3];
      const amount = Number(written.replace(/,/g, ""));
      const currency = currencyOf(match[1] ?? match[4]);
      const cut = /;|\band\b|\bthereafter\b|\bthen\b/i;
      let before = sentence.slice(index ? ends[index - 1].end : 0, match.index);
      if (index) before = before.split(cut).at(-1);
      let after = sentence.slice(ends[index].end, found[index + 1]?.index ?? sentence.length);
      if (found[index + 1]) after = after.split(cut)[0];
      const from = qualifier(before, FROM_WORDS) || qualifier(after, FROM_WORDS);
      const until = qualifier(after, TO_WORDS) || qualifier(before, TO_WORDS);
      const said = ends[index].words ? wordsToNumber(ends[index].words) : null;
      lines.push({
        amount: String(amount), currency, allInclusive: inclusive, fromMonth: from?.month || "", toMonth: until?.month || "", effectiveDate: from?.date || "",
        evidence: shorten(sentence), issues: [],
        inWords: said, afterProbation: !from && /\b(?:after|upon|on)\s+(?:successful\s+)?(?:completion|confirmation|probation)\b/i.test(`${before} ${after}`),
      });
    });
  }
  // The same statement made twice is one salary.
  const distinct = lines.filter((line, index) => lines.findIndex((other) => other.amount === line.amount && other.currency === line.currency && other.fromMonth === line.fromMonth && other.toMonth === line.toMonth) === index);
  distinct.forEach((line, index) => {
    const issue = (field, level, message) => line.issues.push({ field, level, message });
    if (line.inWords !== null && line.inWords !== Number(line.amount)) {
      issue("amount", "conflict", `The figures say ${line.amount} but the words say ${line.inWords}. Enter the amount from the document.`);
      line.amount = "";
    }
    if (!line.currency) issue("currency", "missing", "The letter does not say which currency (\"Rs\" or \"$\" alone is not enough).");
    if (!line.fromMonth) {
      const firstOfSeveral = index === 0 && line.toMonth;
      if (line.afterProbation) issue("fromMonth", "missing", "The letter ties this salary to the end of probation or confirmation. Choose the month it starts.");
      else if (startDate && (distinct.length === 1 || firstOfSeveral)) {
        line.fromMonth = startDate.slice(0, 7);
        issue("fromMonth", "check", "No first month is written for this amount; the month of the start date is used.");
      } else issue("fromMonth", "missing", "The letter does not say from which month this amount applies.");
    }
    if (startDate && line.fromMonth === startDate.slice(0, 7) && !line.effectiveDate && !startDate.endsWith("-01")) {
      line.effectiveDate = startDate;
      issue("effectiveDate", "check", `The employment starts on ${startDate}, partway through this month. Payroll does not calculate a part month.`);
    }
    if (line.fromMonth && line.toMonth && line.toMonth < line.fromMonth) issue("toMonth", "conflict", "The last month is before the first month.");
    if (line.allInclusive === "unknown") issue("allInclusive", "check", "This sentence does not say whether the amount includes allowances.");
  });
  for (const [index, line] of distinct.entries()) {
    for (const other of distinct.slice(index + 1)) {
      const overlap = line.fromMonth && other.fromMonth && line.fromMonth <= (other.toMonth || "9999-12") && other.fromMonth <= (line.toMonth || "9999-12");
      if (overlap && (line.amount !== other.amount || line.currency !== other.currency)) {
        for (const item of [line, other]) item.issues.push({ field: "amount", level: "conflict", message: "The letter states two different amounts for the same month." });
      }
    }
  }
  if (!distinct.length) flag("salary", "missing", "No monthly salary amount was found.");
  return distinct.map(({ inWords, afterProbation, ...line }) => line);
};

const readAllowances = (sentences) => {
  const found = [];
  const named = new RegExp(`\\b([A-Za-z]+(?: [A-Za-z]+)?) allowance (?:of |: ?)?(${CURRENCY})\\s?(${FIGURE})`, "gi");
  const trailing = new RegExp(`(${CURRENCY})\\s?(${FIGURE})(?:\\s?\\([^)]*\\))? (?:as |for )?(?:a |an )?([A-Za-z]+) allowance`, "gi");
  for (const sentence of sentences) {
    for (const match of sentence.matchAll(named)) found.push({ name: `${match[1].replace(/^(?:a|an|the|plus|and|of)\s+/i, "")} allowance`, currency: currencyOf(match[2]), amount: String(Number(match[3].replace(/,/g, ""))), evidence: shorten(sentence) });
    for (const match of sentence.matchAll(trailing)) found.push({ name: `${match[3]} allowance`, currency: currencyOf(match[1]), amount: String(Number(match[2].replace(/,/g, ""))), evidence: shorten(sentence) });
  }
  return found.filter((item, index) => found.findIndex((other) => other.name.toLowerCase() === item.name.toLowerCase() && other.amount === item.amount) === index);
};

// The app's own names for the leave types it already has, so a granted type matches the requests made for it.
const LEAVE_TYPE_NAMES = { annual: "Annual leave", casual: "Casual leave", sick: "Medical / sick leave", medical: "Medical / sick leave" };
// The day is never the first digits of a year: "December 2026" is a month, not 20 December.
const HOLIDAY_DATE = new RegExp(`(?:\\b(${MONTH})\\s+(\\d{1,2})(?!\\d)${ORDINAL}|\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH}))(?!,?\\s*\\d{4})`, "gi");

const readLeave = (sentences, flags) => {
  const flag = (field, level, message) => flags.push({ field, level, message });
  const holidays = [];
  const leave = [];
  const about = sentences.filter((sentence) => /\b(holidays?|leaves?)\b/i.test(sentence));
  const granting = about.filter((sentence) => /\bpaid\b/i.test(sentence) && !/\b(not|no) paid\b/i.test(sentence));
  const totals = [];
  for (const sentence of granting) {
    for (const match of sentence.matchAll(HOLIDAY_DATE)) {
      const month = monthNumber(match[1] || match[4]);
      const day = Number(match[2] || match[3]);
      // The year is only used to check the day exists (2028 is a leap year).
      if (!realDate(2028, month, day)) continue;
      const monthDay = `${pad(month)}-${pad(day)}`;
      if (!holidays.some((item) => item.monthDay === monthDay)) holidays.push({ name: match[0].trim(), monthDay, evidence: shorten(sentence) });
    }
    // Not the tail of an amount: a table row "LKR 5,000 | Paid Holidays" does not state a number of holidays.
    const total = sentence.match(new RegExp(`(?<![\\d,.])\\b(${COUNT_WORD})(?:\\s*\\((\\d{1,3})\\))?\\s+paid\\s+holidays\\b`, "i"));
    if (total) totals.push(countOf(total[2] ?? total[1]));
  }
  const counted = new RegExp(`\\b(${COUNT_WORD})(?:\\s*\\((\\d{1,3})\\))?\\s+(?:working\\s+)?(?:days?\\s+(?:of\\s+)?)?(?:paid\\s+)?(cultural|annual|casual|sick|medical|maternity|paternity|earned|vacation|personal|floating|optional)\\s+(holidays?|leaves?(?:\\s+days)?|days)\\b`, "gi");
  for (const sentence of about) {
    for (const match of sentence.matchAll(counted)) {
      const spelled = countOf(match[1]);
      const figure = countOf(match[2]);
      const kind = match[3].toLowerCase();
      const leaveType = LEAVE_TYPE_NAMES[kind] || `${kind[0].toUpperCase()}${kind.slice(1)} ${/holiday/i.test(match[4]) ? "holiday" : "leave"}`;
      if (!granting.includes(sentence)) { flag("paidLeave", "check", `${leaveType} is mentioned but the sentence does not say it is paid, so it is not filled in.`); continue; }
      if (figure !== null && spelled !== null && figure !== spelled) { flag("paidLeave", "conflict", `${leaveType}: the letter writes both ${spelled} and ${figure} days.`); continue; }
      const days = figure ?? spelled;
      const existing = leave.find((item) => item.leaveType === leaveType);
      if (existing && existing.daysPerYear !== days) {
        flag("paidLeave", "conflict", `${leaveType}: the letter states ${existing.daysPerYear} and ${days} days.`);
        leave.splice(leave.indexOf(existing), 1);
      } else if (!existing) {
        leave.push({ leaveType, daysPerYear: days, approvalNeeded: /\bapproval\b/i.test(sentence), evidence: shorten(sentence) });
        if (!LEAVE_TYPE_NAMES[kind]) flag("paidLeave", "check", `"${leaveType}" is not a leave type of the company policy. Under the policy only cultural holidays can be paid leave.`);
      }
    }
  }
  if (granting.length && !granting.some((sentence) => /\b(per|a|each|every)\s+(calendar\s+)?year\b|\bannually\b/i.test(sentence))) {
    flag("paidLeave", "check", "The letter does not say the paid days are per year.");
  }
  const total = unique(totals);
  const listed = holidays.length + leave.filter((item) => /holiday$/.test(item.leaveType)).reduce((sum, item) => sum + item.daysPerYear, 0);
  if (total.length > 1) flag("paidHolidays", "conflict", `The letter states ${total.join(" and ")} paid holidays.`);
  else if (total.length === 1 && total[0] !== listed) flag("paidHolidays", "conflict", `The letter says ${total[0]} paid holidays but ${listed} could be read from it. Compare with the document.`);
  if (!granting.length) flag("paidLeave", "missing", "The letter grants no paid leave or paid holiday that could be read.");
  return { paidHolidays: holidays, paidLeave: leave, granted: granting.length > 0, leaveSentences: about };
};

const readEligibility = (sentences, leave, flags) => {
  const flag = (field, level, message) => flags.push({ field, level, message });
  const months = (match) => countOf(match[2] ?? match[1]);
  const count = `(${COUNT_WORD})(?:\\s*\\((\\d{1,2})\\))?\\s+months?`;
  const probation = unique(sentences.flatMap((sentence) => {
    const found = sentence.match(new RegExp(`\\b(?:initial period of employment|probation(?:ary)?(?: period)?)\\b[^.]{0,40}?\\b(?:will be|shall be|is|of)\\s+${count}`, "i"));
    return found ? [months(found)] : [];
  }));
  const result = { probationMonths: probation.length === 1 ? probation[0] : null, eligibleAfterMonths: null, eligibilityEvidence: "" };
  if (!leave.granted) return result;
  const stated = [];
  let byProbation = false;
  for (const sentence of leave.leaveSentences) {
    const found = sentence.match(new RegExp(`\\b(?:completion of|after|completing)\\s+(?:the\\s+)?(?:first\\s+)?${count}`, "i"));
    if (found) stated.push({ value: months(found), sentence });
    else if (/\b(?:completion of|after|completing)\s+(?:the\s+)?probation/i.test(sentence)) byProbation = sentence;
  }
  const values = unique(stated.map((item) => item.value));
  if (values.length === 1) {
    result.eligibleAfterMonths = values[0];
    result.eligibilityEvidence = shorten(stated[0].sentence);
    if (result.probationMonths && result.probationMonths !== values[0]) {
      flag("eligibleAfterMonths", "check", `Paid leave is stated as after ${values[0]} months, but probation is ${result.probationMonths} months. Confirm which applies.`);
    }
  } else if (values.length > 1) flag("eligibleAfterMonths", "conflict", `The letter states ${values.join(" and ")} months before paid leave.`);
  else if (byProbation && result.probationMonths !== null) {
    result.eligibleAfterMonths = result.probationMonths;
    result.eligibilityEvidence = shorten(byProbation);
    flag("eligibleAfterMonths", "check", "Paid leave starts after probation; the probation length stated in the letter is used.");
  } else flag("eligibleAfterMonths", "missing", "The letter does not say after how many months paid leave starts. Enter it (0 if from the start).");
  return result;
};

// Shown for reference only; nothing here is saved or used by payroll.
const readOtherTerms = (sentences, probationMonths) => {
  const terms = [];
  const add = (label, value, evidence) => { if (value && !terms.some((item) => item.label === label)) terms.push({ label, value, evidence: shorten(evidence) }); };
  if (probationMonths) add("Probation", `${probationMonths} months`, sentences.find((sentence) => /probation|initial period of employment/i.test(sentence)));
  for (const sentence of sentences) {
    const pay = sentence.match(/\bon the (\d{1,2})(?:st|nd|rd|th)? of (?:each|every) month\b/i);
    if (pay) add("Pay day", `${pay[1]} of each month`, sentence);
    const notice = sentence.match(new RegExp(`\\b(${COUNT_WORD})(?:\\s*\\((\\d{1,3})\\))?\\s+(months?|weeks?|days?)'?s?\\s+(?:written\\s+)?notice\\b`, "i"));
    if (notice) add("Notice period", `${countOf(notice[2] ?? notice[1])} ${notice[3].toLowerCase()}`, sentence);
    const hours = sentence.match(/Working Hours\s*:\s*([^\n]{5,80}?)(?:\s+Breaks\b|$)/i);
    if (hours) add("Working hours", hours[1], sentence);
    if (/all other leave will be considered unpaid/i.test(sentence)) add("Other leave", "Unpaid, and must be approved in advance", sentence);
  }
  return terms;
};

// The job and working arrangement, and a day rate or increment, only where the letter states them.
const lineValue = (text, label) => (text.match(new RegExp(`^(?:${label})\\s*[:\\-]\\s*(.{2,120})$`, "im"))?.[1] || "").trim();
const statedAmount = (sentences, words) => {
  const pattern = new RegExp(`\\b(?:${words})\\b[^.\\d]{0,40}?(${CURRENCY})\\s?(${FIGURE})`, "i");
  const found = sentences.map((sentence) => ({ sentence, match: sentence.match(pattern) })).filter((item) => item.match);
  const values = unique(found.map((item) => `${currencyOf(item.match[1])} ${Number(item.match[2].replace(/,/g, ""))}`));
  if (values.length !== 1) return { value: null, several: values.length > 1 };
  const { sentence, match } = found[0];
  const from = qualifier(sentence, FROM_WORDS);
  return { value: { amount: String(Number(match[2].replace(/,/g, ""))), currency: currencyOf(match[1]), fromMonth: from?.month || "", evidence: shorten(sentence) }, several: false };
};
const readJob = (text, sentences, flags) => {
  const jobTitle = lineValue(text, "Position|Job Title|Designation|Role")
    || (text.match(/\bfor the (?:position|role|post) of ([A-Z][A-Za-z0-9 /&().-]{2,80}?)(?= with\b| at\b| in\b|[,.\n])/)?.[1] || "").trim();
  const rate = statedAmount(sentences, "full[- ]day rate|daily rate|day rate|rate per day");
  const increment = statedAmount(sentences, "increment");
  if (rate.several) flags.push({ field: "fullDayRate", level: "conflict", message: "The letter states more than one day rate." });
  if (increment.several) flags.push({ field: "increment", level: "conflict", message: "The letter states more than one increment." });
  return {
    jobTitle, department: lineValue(text, "Department"), workSchedule: lineValue(text, "Work Schedule|Working Days"),
    workingHours: lineValue(text, "Working Hours|Hours of Work"), breaks: lineValue(text, "Breaks?"),
    fullDayRate: rate.value, increment: increment.value,
  };
};

export const parseOfferLetter = (rawText, { today = "9999-12-31" } = {}) => {
  const text = tidy(rawText);
  const flags = [];
  const sentences = sentencesOf(text);
  const dates = readDates(text, flags, today);
  const { reference, title } = readReference(text, flags);
  const salaryLines = readSalary(sentences, dates.startDate, flags);
  const leave = readLeave(sentences, flags);
  const eligibility = readEligibility(sentences, leave, flags);
  const job = readJob(text, sentences, flags);
  return {
    employeeName: readName(text), reference, title, ...job, ...dates, salaryLines, allowances: readAllowances(sentences),
    paidHolidays: leave.paidHolidays, paidLeave: leave.paidLeave, ...eligibility, otherTerms: readOtherTerms(sentences, eligibility.probationMonths),
    flags: flags.filter((item, index) => flags.findIndex((other) => other.field === item.field && other.message === item.message) === index),
  };
};

const nameTokens = (name) => String(name ?? "").toLowerCase().replace(/\b(mr|ms|mrs|miss|dr)\b\.?/g, " ").split(/[^a-z]+/).filter((token) => token.length > 1);

/** "match" | "differs" | "unknown": does the letter appear to be addressed to this employee? */
export const compareNames = (letterName, employeeName) => {
  const [letter, record] = [nameTokens(letterName), nameTokens(employeeName)];
  if (!letter.length || !record.length) return "unknown";
  const shorter = letter.length <= record.length ? letter : record;
  const longer = shorter === letter ? record : letter;
  return shorter.every((token) => longer.includes(token)) || shorter.filter((token) => longer.includes(token)).length >= 2 ? "match" : "differs";
};

/**
 * Where do the letters of one employee disagree? Each entry names the field and what each document says.
 * Nothing here picks a winner.
 */
export const conflictsBetween = (documents) => {
  const conflicts = [];
  const compare = (field, label, describe) => {
    const stated = documents.map((document) => ({ documentId: document.documentId, fileName: document.fileName, value: describe(document.facts) })).filter((item) => item.value);
    if (new Set(stated.map((item) => item.value)).size > 1) conflicts.push({ field, label, values: stated });
  };
  const months = unique(documents.flatMap((document) => document.facts.salaryLines.map((line) => line.fromMonth).filter(Boolean))).sort();
  for (const month of months) {
    compare("salary", `Salary for ${month}`, (facts) => {
      const line = facts.salaryLines.filter((item) => item.fromMonth && item.fromMonth <= month && (!item.toMonth || item.toMonth >= month)).at(-1);
      return line?.amount ? `${line.currency} ${line.amount}`.trim() : "";
    });
  }
  compare("startDate", "Start date", (facts) => facts.startDate);
  compare("paidHolidays", "Paid holidays", (facts) => facts.paidHolidays.map((item) => item.monthDay).sort().join(", "));
  compare("paidLeave", "Paid leave", (facts) => facts.paidLeave.map((item) => `${item.leaveType}: ${item.daysPerYear}`).sort().join(", "));
  compare("eligibleAfterMonths", "Months before paid leave", (facts) => (facts.eligibleAfterMonths === null ? "" : String(facts.eligibleAfterMonths)));
  return conflicts.filter((item, index) => conflicts.findIndex((other) => other.field === item.field && JSON.stringify(other.values) === JSON.stringify(item.values)) === index);
};
