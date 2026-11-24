# Phase 3A.4: payroll engine and read-only readiness, and 3A completion (2026-12-18)

Local only. Not committed, pushed or deployed. No production data, migration, job, email or WhatsApp.

## What was built
- `utils/money.js`: whole cents and whole seconds as BigInt, half-up rounding once. No floating point.
- `services/payrollEngine.js` (pure, rule `payroll-9h-v1`): per Monday-to-Saturday date: open conflict, paid leave, unpaid leave, explicit Absent, exact short seconds, otherwise no effect. N is the month's working-day count.
- `services/payrollReadinessService.js` and `GET /api/payroll/readiness?period=YYYY-MM` (HR with payroll permission): per employee, what blocks, warnings, notes and a preview. Writes nothing. Months before January 2027 are not calculated.
- `utils/leaveDays.js` (date expansion only; not yet wired), cut-over constant in `utils/payrollPeriod.js`.
- Payroll page: read-only readiness panel for HR.

## Rules confirmed by test
No attendance: no deduction. Explicit Absent: one day. Incomplete, flagged or mismatching records: no deduction. Pending leave: no effect. Paid only when explicitly granted. Not Active and last working date: note and warning only. Paid records untouched. One employee's blocker stops no other. Examples: 1 day 1,538.46; 2 days 3,076.92; 5 days 7,692.31; 8 productive hours 170.94; exact half cent rounds up.

## Choices for your review
1. A record saved as Absent is deducted even if it carries a review note.
2. The joining date is checked against the earliest saved contract; later contracts count as renewals.
3. The state is named "Needs HR action", so no "Blocked" status appears.
4. Finance cannot read readiness (D17 is undecided).
5. The handler is in its own file, not `payroll.controller.js`.

## Limits (by design for this step)
- Readiness reads **no leave and no Leave Terms** (3B, 3C): a preview for someone with unpaid leave is higher than what will be due. The screen says so.
- No open-conflict source yet (3E), no additional-payment entry (3D), nothing is saved.

## Verified
| Check | Result |
|---|---|
| `payrollEngine.test.js` | 22/22 |
| `payrollReadiness.test.js`, `payrollReadinessAccess.test.js` | 12/12, 3/3 |
| Emulator `payrollReadiness.emu.test.js` | 2/2 |
| Full server suite (`npm test`) | 910/910 |
| All emulator tests, 21 files, private ports | 141/141 |
| Client unit tests | 217/217 |
| ESLint, production build | clean, succeeded |
| Browser suite (291 tests) | **224 passed, 67 not run cleanly** (see below) |

### Browser suite
No single uninterrupted run finished: at about one test at a time it takes longer than the 25-minute limit used.
- The first run passed its first 127 tests with no failures before the time limit.
- The rest was split into two parallel groups. That overloaded the machine and tests failed on time limits. The first group's 27 failures all passed when rerun alone.
- The second group (85 tests) was stopped before it finished. Its 18 salary tests had already passed on their own. **The other 67 are not verified**: `reminders`, `scheduling`, `schedulingAndDocuments`, `screenCheck`, `sendingAccounts`, `soundBlocked`, `uiPhase`, `uiRefresh`, `unassigned`, `usability`, `whatsappConsent`. Of these, `screenCheck`, `soundBlocked`, `uiPhase`, `uiRefresh` and `usability` open screens that Phase 3A changed.

## Found and fixed while testing
- The joining-date code scan flagged the readiness service; it only reads the date, so it was added to the allow-list.
- One mail polling test failed once under load in a full run and passed alone and in the next full run.

Files: `sub-step.patch` (`Payslip.jsx` is compared with the last commit), `changed-files.sha256.txt`.

## Addendum 2026-12-18 (verification)
The browser results above are superseded by the single full run recorded in `PHASE3A_VERIFICATION_EVIDENCE_2026-12-18/`. The readiness panel wording was tightened: "Ready" is now "No blockers found (preview)", and each amount reads "Estimate before leave, not the payable amount".
