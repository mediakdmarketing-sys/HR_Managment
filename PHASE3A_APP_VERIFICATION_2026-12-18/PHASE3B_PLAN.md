# Phase 3B plan (not started)

Nothing here is built. Work starts only on your explicit approval.

## Scope: one decision first
Your list covers three stages of Revision 6. I recommend approving them one at a time.

| Your heading | Revision 6 stage | Can start |
|---|---|---|
| A. Leave Terms management | **3B** | now |
| B. Leave management and Attendance | **3C** (and **3E** for the two-stage conflict check) | after D5, D6, D10b, D12, D14 (3E: D4b, D4c, D7) |
| C. Payroll integration | **3C** classification read into payroll, **3D** saved calculations | 3D after D17 |

## A. Stage 3B: Leave Terms
- One record per employee, from that employee's signed Offer Letter: `candidate`, `confirmed`, `withdrawn`; effective from a date; every version kept.
- Source document type, reference, date and signing date; HR's confirmation with identity and time.
- Each category is `Not stated` until HR records a grant. Nothing comes from HRMS default balances.
- Paid holidays: which dates, eligibility after how many completed months, approval needed, unclear points.
- Append-only audit written in the same transaction as each change.
- A pure function: for one employee and date, Paid or Unpaid, with a reason code.
- HR with the `payroll` permission only.

**Your paid-holiday rule, as it will be built:** a holiday HR has recorded from the named, signed Offer Letter as explicitly granted is paid when its own conditions are met, **even while the Leave Terms record is still unconfirmed**. It applies to that employee only. A condition that is not met or unclear keeps that date unpaid with the reason shown.

## B. Stages 3C and 3E: leave with Attendance
- Cancel and amend approved leave, one date or all; the original approval is preserved; new `leaveAuditLog`.
- Approval screen shows the source document and whether each date is paid or unpaid.
- Approved leave appears on its dates in Daily and Monthly Attendance; Pending, Rejected and Cancelled never appear as approved.
- Approved leave with actual work: two separate HR confirmations (verify the evidence, then confirm the change). Only that date changes; the rest of a multi-day leave stays.

## C. Payroll integration
- Payroll reads approved leave and its classification: paid = no deduction; unpaid = one day per date, only those dates.
- A date is deducted once. Order: open conflict (blocker), paid leave, unpaid leave, Absent, attendance result, no effect.
- Pending leave and missing attendance never deduct and never block.
- Saved, finalized calculations and their lock (3D); a change to leave, attendance or terms marks unpaid ones "inputs changed". Paid ones are never altered.

## Database changes
| Stage | Changes |
|---|---|
| 3B | new `employeeLeavePolicies`, `leavePolicyAuditLog` |
| 3C | `leaveRequests` gains version, `Cancelled`, per-date changes, terms reference; new `leaveAuditLog` |
| 3D | new `payrollCalculations` |
| 3E | new `leaveAttendanceConflicts` |

No backfill and no rewrite of existing records.

## Screen changes
3B: new Leave Terms screen, notes on readiness. 3C: Leave screen (cancel, amend, history, source in approval), Attendance overlay. 3D: calculation and finalize screens. 3E: conflict review.

## Dependencies on Phase 3A
Audited joining date (eligibility is counted from it); exact-cent helpers and working calendar; the engine's per-date leave input; the readiness panel; the candidate-and-confirm pattern from Salary Terms.

## Risks
| Risk | Handling |
|---|---|
| Terms not entered before 3C is released: approved leave counted unpaid | HR enters terms first |
| Wrong terms entered: wrong pay | candidate then confirm, named source, audit |
| One person's letter applied to others | every field starts `Not stated`; tests with different employees |
| Old `paidDays` on leave requests used by mistake | never read by payroll; test |
| Local app and hosted app share one database | tests on fakes and emulators; real data only with approved, marked test records |
| All 3A work is uncommitted, on one disk | your decision when to commit |

## Test plan
| Area | Cases | Data needed |
|---|---|---|
| Paid leave | granted category within days; holiday eligible and approved | fictional employees with different letters |
| Unpaid leave | not granted; missing, candidate-only, unclear, conflicting terms | employee with no terms |
| Your holiday rule | unconfirmed terms with explicit grant: paid; condition unmet: unpaid | one candidate record |
| Pending, rejected | no deduction, no block, not shown as approved | one request each |
| Multi-day, partial cancel, amendment | only affected dates change; original kept | a 5-day request across a Sunday |
| Conflicts | stage 2 before stage 1 refused; attendance edit resets | approved leave plus a worked record |
| Deduction accuracy | 1 day of 26, 27; no double deduction; rounding | January and March 2027 |
| Access | HR with and without `payroll`, Finance, Employee, anonymous, forged token | role accounts in the emulator |
| Audit, persistence | every change recorded; values after reload | emulator |
| Cross-module | request to approval to Attendance to payroll preview | emulator end to end |

## Found while testing the real app (2026-12-18)
| Finding | Where it belongs |
|---|---|
| The existing leave approval grants paid days from HRMS default allowances (a test casual-leave request offered "Approve (1 paid, 0 unpaid)" for an employee with no Leave Terms) | 3B/3C: the approval screen must use the employee's Leave Terms; payroll must never read the old `paidDays` |
| Approving **unpaid** leave shows "exceeds the available paid leave balance" | 3C wording |
| The saved payroll record is hand-entered counts × rate. It does not read daily attendance, and "save again" after a conflict decision does not recompute it | 3D |
| With a hand-entered record present, the system preview shows `LEGACY_RECORD_EXISTS`; there is no action to supersede it yet | 3D |

## Decisions that need your approval
1. Approve **3B only** (recommended), or a wider scope.
2. D17: may Finance read Leave Terms? Recommended: no.
3. Before 3C: D5, D6, D10b, D12, D14.
4. HR data, not build decisions: the seven review items in plan 4A.6 for the reviewed letter.
