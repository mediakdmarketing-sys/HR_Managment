// A short date in a sheet (03-12-26) is read as day-month-year. When reading it as month-day-year gives
// another real date on the same weekday, only HR can say which was meant. The question stays open,
// however the record is edited, until HR confirms one of the two with a reason.
const SHORT = /^(\d{2})-(\d{2})-(\d{2})$/;

const realDate = (year, month, day) => {
  const text = `${year}-${month}-${day}`;
  const date = new Date(`${text}T00:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text ? null : text;
};
const weekday = (isoDate) => new Date(`${isoDate}T00:00:00Z`).getUTCDay();

/** The sheet's own text of the date, kept at the top or, for a converted row, with the import source. */
export const writtenDateOf = (record = {}) => String(record.dateSource || record.source?.dateSource || "");

/** null when there is nothing to ask; otherwise the two possible sheet dates. */
export const dateQuestionOf = (record = {}) => {
  const written = writtenDateOf(record);
  const match = SHORT.exec(written);
  if (!match || record.dateConfirmation?.written === written) return null;
  const [, first, second, year] = match;
  const readAs = realDate(`20${year}`, second, first);
  const other = realDate(`20${year}`, first, second);
  return readAs && other && readAs !== other && weekday(readAs) === weekday(other) ? { written, readAs, other } : null;
};
