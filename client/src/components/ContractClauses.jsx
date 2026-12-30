// The parts of the original agreement HR must decide about: some are left out until confirmed,
// others are printed with a note asking for a second look.
import { CONTRACT_PARTS, contractParts } from "../letters/contractStandard";

function ContractClauses({ letter, onToggle, onUseStandard }) {
  if (letter.format !== "standard") {
    return (
      <div className="rounded-2xl bg-white p-4 text-sm text-slate-700 shadow-sm ring-1 ring-slate-200/70">
        <p>This contract was saved in the earlier short form and prints as it was saved.</p>
        <button type="button" className="action-btn mt-2" onClick={onUseStandard}>Use the company’s full agreement</button>
      </div>
    );
  }
  const printed = contractParts(letter);
  return (
    <details open className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900" data-testid="contract-clauses">
      <summary className="cursor-pointer font-semibold">Clauses to confirm before issuing</summary>
      <p className="mt-2">Left out unless you include them:</p>
      <ul className="mt-1 space-y-1">
        {CONTRACT_PARTS.filter((part) => part.hold).map((part) => (
          <li key={part.id}>
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-teal-700" checked={printed.includes(part)} onChange={() => onToggle(part.id)} />
              <span>{part.hold}</span>
            </label>
          </li>
        ))}
      </ul>
      <p className="mt-3">Printed, but please check:</p>
      <ul className="mt-1 list-disc pl-5">
        {CONTRACT_PARTS.filter((part) => part.check).map((part) => <li key={part.id}>{part.check}</li>)}
      </ul>
    </details>
  );
}

export default ContractClauses;
