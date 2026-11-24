# Phase 3B readiness assessment (Revision 6)

Not started. Nothing below is implemented. 3B begins only on your explicit approval.

## What 3B will implement
Plan section 9 (3B) and section 4A: the **Leave Terms module only**. No change to how leave behaves today.

- A Leave Terms record per employee, entered by HR from that employee's Offer Letter: effective-dated, versioned, `candidate`, `confirmed` or `withdrawn`, with its source documents, stated leave categories, paid holidays, other leave, custom-type mapping, unclear points and HR's confirmation.
- An append-only audit log written in the same transaction as each change.
- A pure classification function: for one date, Paid or Unpaid (No Pay), with a reason code.
- A new Leave Terms screen, HR with the `payroll` permission only. Finance, Employee and anonymous are refused.
- Informational notes on the payroll readiness screen.
- New files: `services/leavePolicyService.js`, `controllers/leavePolicy.controller.js`, `routes/leavePolicy.route.js`, `utils/leaveClassification.js`, `Pages/LeaveTerms.jsx`, `api/leaveTermsApi.js`, `utils/leaveTerms.js`. Changed: `server/index.js`, `App.jsx`, `Sidebar.jsx`, `payrollReadinessService.js`.

Not in 3B: approval dialog, cancellation and amendments, Attendance overlay (3C); calculation snapshots and finalization (3D).

## Dependencies on Phase 3A
| Needs from 3A | Why |
|---|---|
| Audited joining date (3A.2) and the start-date rule (3A.4) | paid-holiday eligibility is counted from the start date |
| Money and date helpers (`money.js`, `leaveDays.js`, working calendar) | classification works on exact dates and cents |
| Engine's per-date leave input (`leave[date].paid`) | 3B produces the classification; reading real leave requests comes in 3C |
| Readiness service and panel | 3B adds notes to it |
| Audit and candidate/confirm pattern from Salary Terms | reused for Leave Terms |

## Remaining decisions

1. **D29 as you clarified it needs one more answer before the classification rule can be written.** You said a Paid Holiday the Offer Letter explicitly grants stays paid even if the Leave Terms confirmation is incomplete. The system does not store Offer Letters, so it only knows what HR records. Plan 4A.6 also says a holiday that depends on an unclear point is classed unpaid.
   - **A (recommended):** a grant HR has recorded from the named Offer Letter counts as explicit even while the record is still a candidate or has other unclear points. Only the holiday's own unmet or unclear condition keeps it unpaid.
   - **B:** only confirmed Leave Terms count. This matches the plan text but not your clarification.
   - **C:** an explicit grant is paid even when its eligibility condition is unclear (for your letter: after 3 or after 6 months).
2. **D17, Finance access to Leave Terms.** Recommended: none. 3B can be built with Finance refused.
3. **HR data, not build decisions:** the seven review items in 4A.6 for the reviewed letter (eligibility months, counting method, year basis, approval evidence, cultural holiday dates, non-working days, labelling). Needed before real terms can be confirmed.

Not needed for 3B: D5, D6, D10b, D12, D14 (3C); D4b, D4c, D7 (3E).

## Risks
| Risk | Effect | Handling |
|---|---|---|
| Wrong Leave Terms entered | wrong pay once 3C/3D use them | candidate then confirm, named source, "matches the signed document" statement, audit |
| Terms not entered before release | approved leave classed unpaid (under-payment until corrected) | HR enters terms before 3C is released |
| D29 left ambiguous | paid holidays deducted, or paid without a condition being met | answer decision 1 first |
| Agreement wording hard-coded as a company rule | wrong entitlement for other employees | source-search test; every field starts "Not stated" |
| Live data | the local app is connected to live Firebase | tests stay on fakes and private emulators |
| 3A and earlier work is uncommitted | exists only on this disk (inside OneDrive) | your decision when to commit |

## Required tests
- **Unit:** nothing stated grants nothing; stated days pay exactly that many; no grant ignores HRMS defaults; missing, candidate-only, withdrawn-only, unclear, conflicting and unmapped cases; eligibility and yearly cap; fixed holiday with and without approval condition; late approval; no leakage between employees; your D29 case in every variant.
- **Integration:** candidate, confirm, withdraw; effective dating; audit entries; Paid months protected.
- **Emulator:** concurrent confirm; append-only audit.
- **Browser:** form with every field "Not stated"; unclear-point flow; source display; phone width.
- **Access:** real route file for HR with and without `payroll`, Finance, Employee, anonymous, forged token.
