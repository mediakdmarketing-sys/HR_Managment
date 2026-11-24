import { FLAG_LABELS } from "../../utils/offerLetter";

// The note under a form field that was filled from an uploaded document and needs HR's attention.
export default function FieldFlag({ flag }) {
  if (!flag) return null;
  return (
    <span className={`mt-1 block text-xs font-medium ${flag.level === "check" ? "text-amber-700" : "text-red-700"}`} data-testid={`flag-${flag.level}`}>
      {FLAG_LABELS[flag.level]}: {flag.message}
    </span>
  );
}
