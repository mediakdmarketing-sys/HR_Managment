# Phase 3A against Revision 6: rules, the four choices and access

Source: `PHASE3_IMPLEMENTATION_PLAN_2026-12-18.md`. "Verified" means the code was read and an executed test covers it. All data is fictional.

## Discrepancies found and corrected
| # | Severity | What was wrong | Spec | Fix |
|---|---|---|---|---|
| 1 | High | When HR's resolution selected a register document that took effect partway through the month, payroll passed with no blocker and would have paid a full month at the new amount | 3.2 `SALARY_CHANGE_MID_MONTH` ("by the priority rule, or by HR's resolution") | The selected document's effective date is checked (`salaryTermService.js`) |
| 2 | Medium | "Prepare candidate" accepted a document marked unsigned, validity unclear, identity unconfirmed or relationship unclear, when no other document disagreed. It still needed HR confirmation before payroll | 3.4 D26b step 7: no candidate from unclear validity, status or relationship | Refused with the reasons; an established document stating the same amount is used instead |

Three tests were added to `server/test/salaryDocumentConflict.test.js`. All three failed before the change and pass after it.

## Business rules
| Rule | Result | Evidence |
|---|---|---|
| Whole-second working time and shortfall | Verified | `attendanceCalculation.js`; `attendanceExactTime.test.js` |
| Exact cents, half-up once per category | Verified | `money.js` (BigInt); `payrollEngine.test.js` |
| Monday to Saturday working; Sunday not | Verified | `payrollPeriod.js`, `leaveDays.js` |
| Daily = salary / working days of the month; hourly = daily / 9 | Verified. Deductions use exact fractions, not the rounded rates | `payrollEngine.js` |
| No overtime pay | Verified | a day of 9 h or more is "full day" with no addition |
| Explicit Absent deducts one day | Verified | engine and readiness tests; see choice A |
| Missing attendance creates no Absent and no deduction, never blocks | Verified | month with no records: 0 absent days, 40,000.00, no blocker. No code on a live route generates attendance |
| Pending leave neither blocks nor deducts | Verified for 3A | readiness does not read leave requests |
| Approved leave classified from Offer Letter and confirmed Leave Terms | **Not built** (3B, 3C) | engine takes the classification as input |
| Explicit Paid Holiday stays paid | Engine only: a date marked `paid: true` is never deducted. Classification is 3B | `payrollEngine.js` |
| HR approval never makes unpaid leave paid | Engine only: only `paid === true` is paid | `payrollEngine.js` |
| Unpaid leave deducts only its dates | Verified at engine level | `payrollEngine.test.js` |
| Last working date and Not Active never block or prorate | Verified: warning and note only | `payrollReadinessService.js` |
| No Blocked payment status | Verified | readiness state is "needs_action"; a test scans for a Blocked status |
| Withdrawn term (D13b) | Verified | `salaryTermManagement.test.js` |
| Candidate or disputed salary never used | Verified | strict check returns no amount |
| Latest valid document (D26, D23) | Verified after fixes 1 and 2 | `salaryDocumentConflict.test.js` |
| Paid and existing payroll records not modified | Verified for 3A: readiness writes nothing | in-memory and emulator snapshot tests |

## The four choices
**A. An Absent day with a review note is deducted.** A review note alone never creates an Absent: the status must be saved as Absent, and the status is required on every entry and import path. No clock-out, "No clock out", "Leave" and missing records have no effect. **One point needs your decision:** a day saved as Absent that *also has clock times* is flagged "Clock times are recorded on a day marked Absent" and is still deducted in full, and the preview does not mention the flag. Plan 3.1 puts the Absent row before the "review flag" row, but its paragraph on incomplete records says flagged records are not approved decisions. Not changed.

**B. Joining date against the earliest saved contract.** With the original and a renewal both saved, the renewal does not conflict. **Limit:** contract records have no "renewal" marker, so if only a renewal is saved, a correct joining date is reported as `START_DATE_CONFLICT` and that employee cannot be calculated until HR saves the original contract. It fails safe and no date is changed. Plan D1b does not say how to treat renewals. Not changed.

**C. "Needs HR action".** No Blocked status exists. Kept.

**D. Finance cannot see readiness.** Matches the plan (3A.4 refuses Finance until D17 is approved). Kept.

## Smaller gaps recorded, not changed
- Daily and hourly rates are returned by the readiness API but not shown on the panel. The plan says they are displayed but does not say on which screen.
- `payrollCalculationService.js` and `coverHoursService.js` treat a missing record as Absent. No route or controller imports them, so they cannot run. This is open decision D18; if either were ever wired in, it would break the missing-attendance rule.

## Access
| Route group | Allowed | Refused | Evidence |
|---|---|---|---|
| All salary term, document, applicable, prepare and resolution routes | HR with `payroll` | HR without it, Finance, Employee, anonymous | `salary.route.js`; `salaryRouteAccess.test.js` loads the real route file |
| `GET /api/payroll/readiness` | HR with `payroll` | HR without it, Finance, Employee, anonymous | `payroll.route.js`; `payrollReadinessAccess.test.js` |
| Direct database or file access from a browser | nobody | everyone | `firestore.rules` and `storage.rules` deny all (read only; not changed, not re-deployed) |

Candidate salaries and salary documents are returned only by the HR routes above. No other controller or service reads those collections except payroll readiness.

## Leave integration still required
- 3B: Leave Terms per employee and the paid or unpaid classification.
- 3C: read approved leave and paid holidays, pass them per date into the engine, handle approved leave against recorded work (conflicts), and keep the audit of changes.
- 3D: only then can a calculation be saved or finalized. Until all of this, readiness is a preview and **not** a payable salary.
