# Phase 3A.3.1 completion report: Salary Term management (2026-12-18)

## What changed
- `server/services/salaryTermService.js` (additive; `resolve` is untouched, proven by a golden comparison against a frozen copy of the Phase 2 service):
  - the source document is described fully: `reference`, `issueDate`, `effectiveDate`, `signedStatus` (signed / accepted / unsigned / unclear), `signedOn` kept apart from the issue date; types now Offer Letter, Employee Agreement, Employment Agreement, Employment Contract, later signed amendment, Other (the Phase 2 value `hrDecision` stays valid); a document that states only a month starts on the 1st; a stated date must fall in the start month; future issue/sign dates and a signing date on an unsigned document are refused.
  - every audit entry now carries previous and new status, version, source type and reference, and the reason or note where one is required (withdrawal reason, confirmation note).
  - `payrollEligibility(employeeId, month)`: read-only payroll-strict check, part 1. Calls `resolve`, then the withdrawn-term guard (Reading 1), currency, all-inclusive and mid-month checks. Returns every blocker in order with its message and where to fix it; only a confirmed, undisputed, all-inclusive salary that starts on the 1st passes (basic salary = amount, allowance 0, incentive 0).
- `controllers/salary.controller.js`, `routes/salary.route.js`: one new read route `GET /api/salary/employees/:employeeId/payroll-eligibility?month=` (HR with the payroll permission).
- Client: `Pages/SalaryTerms.jsx` (new source fields, source details and a mid-month note on each term, a read-only "Can payroll use this salary?" check, fuller history lines), `utils/salaryTerms.js`, `api/salaryApi.js`.

## Results actually run
- Server suite (in-memory database): 836 tests, 836 pass. New `salaryTermManagement.test.js` (23): source validation, all document types, Reading 1 cases (a)-(d), candidate never usable, newer candidate pending while earlier months keep the older term, mid-month, all-inclusive, currency, disputed, no allowance double count, read-only check, employee isolation, previous term and its audit entries byte-identical after a new confirmation, audit contents, Paid month protected, `resolve` golden comparison (9 scenarios x 7 months).
- Permission tests through the real route file (`salaryRouteAccess.test.js`, now eight routes): HR with payroll, HR without it, HR with an empty list, Finance, Employee, anonymous, non-Active HR: all refused with nothing changed; HR with payroll gets the eligibility answer.
- Emulator (private ports 18085/19099/19199): `salaryTerms.emu.test.js` 8/8, including concurrent confirm/withdraw (exactly one wins, audit matches), audit in the same transaction, strict check against real documents.
- Client unit 213/213; eslint clean; build OK; Playwright `salaryTerms.spec.js` 11/11 (new: newer document -> pending -> confirm -> mid-month -> withdrawn; form refusals).

## Existing tests changed (with reason)
Fixtures gained the now-required source fields (`reference`, `issueDate`, `signedStatus`) in `salaryTerms.test.js`, `salaryRouteAccess.test.js` (also: route count 7 -> 8), the emulator test and `salaryTerms.spec.js`; one client unit expectation for the new type list.

## Known limits
- A document's signed status is recorded but not yet judged (unsigned/unclear terms can still be confirmed); document validity and conflicts are 3A.3.2.
- Part-month pay is still not calculated: the mid-month check blocks that month (D1).
- Existing Phase 2 terms have no new fields; they read as "effective on the 1st" and are never rewritten.
