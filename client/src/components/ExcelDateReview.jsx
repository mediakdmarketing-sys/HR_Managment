// The Excel date cells HR still has to confirm. Nothing can be checked or imported while any remain.
import { CalendarClock } from "lucide-react";
import { dayLabel } from "../utils/dayLabel";

const choice = "rounded-lg border border-amber-300 bg-white px-3 py-2 text-left text-sm font-semibold text-slate-800 hover:border-teal-600 hover:bg-teal-50 disabled:opacity-50";

export default function ExcelDateReview({ questions, disabled, onAnswer }) {
  if (!questions.length) return null;
  const all = (key) => onAnswer(questions.map((question) => ({ question, date: question[key] })));
  return (
    <div className="mt-4 rounded-2xl border border-amber-300 bg-amber-50 p-4" role="group" aria-label="Confirm Excel dates" data-testid="excel-date-review">
      <p className="flex items-center gap-2 text-sm font-bold text-amber-900">
        <CalendarClock size={18} aria-hidden="true" /> Please confirm {questions.length} date{questions.length === 1 ? "" : "s"} from Excel
      </p>
      <p className="mt-1 text-sm text-amber-900">Excel may have mixed up the day and the month. Choose the date you meant. Nothing is saved until every date here is confirmed.</p>
      {questions.length > 1 && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" disabled={disabled} className={choice} onClick={() => all("stored")}>All are correct as Excel shows them</button>
          <button type="button" disabled={disabled} className={choice} onClick={() => all("swapped")}>All have day and month the other way</button>
        </div>
      )}
      <ul className="mt-3 max-h-80 space-y-2 overflow-y-auto">
        {questions.map((question) => (
          <li key={`${question.rowNumber}-${question.column}`} className="rounded-xl bg-white p-3 ring-1 ring-amber-200" data-testid="excel-date-question">
            <p className="text-xs font-semibold text-slate-500">
              Row {question.rowNumber} · {question.header}{question.who ? ` · ${question.who}` : ""} · in the file: {dayLabel(question.stored)}{question.day ? ` · Day column: ${question.day}` : ""}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" disabled={disabled} className={choice} onClick={() => onAnswer([{ question, date: question.stored }])}>Keep {dayLabel(question.stored)}</button>
              <button type="button" disabled={disabled} className={choice} onClick={() => onAnswer([{ question, date: question.swapped }])}>Use {dayLabel(question.swapped)}</button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
