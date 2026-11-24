# Phase 3A verification report (2026-12-18)

**Final status: Partially verified.** The attendance conflict rule, salary terms, the document register, the joining date and the payroll preview worked in the real app against the real database. Leave is not yet connected to Attendance or Payroll (Phases 3B–3D, not built), and several items below were not tested in the real app.

Statuses: **PASS** tested and passed · **FAIL** tested and failed · **BLOCKED** could not be tested (the reason is given) · **NOT TESTED** · **UNVERIFIED** evidence is insufficient. "Real app" means signed in, in the browser, on the real database. Screenshot numbers refer to `screenshots/`.

## 1. Screen verification (real app)

### Salary Terms
| Check | Status | Note |
|---|---|---|
| Listing, employee history | PASS | 04–06 |
| Candidate is not used by payroll | PASS | `SALARY_PENDING` (05) |
| HR confirmation | PASS | "payroll can use LKR 26,000.00" (06) |
| Withdrawn term | PASS | kept, listed under withdrawn; see D5 |
| Document disagrees with confirmed salary | PASS | `SALARY_TERM_AMOUNT_MISMATCH`, neither figure chosen (21) |
| Effective date | PASS | December term used for January; February candidate held February |
| Future issue date refused | PASS | |
| Change history | PASS | 6 entries with user, time, reason |
| Request without sign-in | PASS | 401 |
| "Prepare candidate from document" | NOT TESTED | button appears, not pressed |
| Reconfirmation and contract comparison | NOT TESTED | the test employees have no saved contract; automated tests only |
| Part-month (not the 1st) salary | NOT TESTED | |
| Signed-in non-HR user refused | NOT TESTED | only an HR account was used; automated tests only |

### Salary Document Register
| Check | Status | Note |
|---|---|---|
| Add, view, reference, effective date, status, employee | PASS | 03, 04, 21 |
| Registering a document creates or changes no salary | PASS | |
| Withdraw with reason; record kept | PASS | 22; confirmed in the database |
| Audit and persistence | PASS | |
| Edit, supersede, HR choosing between two documents | NOT TESTED | automated tests only |
| File name, upload date or type alone do not decide | NOT TESTED | |

### Employee Add / Edit
| Check | Status | Note |
|---|---|---|
| Joining date with supporting document type, reference, date | PASS | 02, 24 |
| Joining date without a source refused | PASS | |
| Change without a reason refused | PASS | no request sent |
| Previous and new value, reason, user, time in the audit log | PASS | read from the database |
| Value persists after reload | PASS | 24 |
| CSV import | NOT TESTED | |
| Renewal contract not treated as the original | FAIL | D4 (shown by calling the function directly, not on screen) |

### Payroll
| Check | Status | Note |
|---|---|---|
| Page, month selection, readiness, blockers per employee | PASS | 11, 20 |
| Open attendance conflict holds payment | PASS | "Confirm paid" disabled |
| Payroll save and re-save | PASS | test record only |
| Payslip view/print, monthly salary sheet | NOT TESTED | |
| Employee payslip confirmation and dispute | BLOCKED | not built (3F) |
| HR payment confirmation | NOT TESTED | deliberately not pressed |

## 2. Attendance conflict rule (implemented)
A day marked Absent that has a clock-in, a clock-out or both is **not** counted as absent or worked until HR decides. The warning reads `Attendance Conflict – Absent status with recorded working hours.`

- **Screens:** conflict list on Attendance, review form (Confirm Absent / Confirm Worked, reason of 10+ characters), monthly summary count, payroll readiness, payroll table hold.
- **Effects:** that employee's month cannot be marked paid, exported for the bank or sent as a payslip link. Ordinary edit and delete of the day are refused. Paid payroll is never changed. No `Blocked` payment status was added.
- **Audit and security:** HR role only; record version checked; original values, new values, user, time and reason stored.
- **Limit:** a saved payroll record is not recomputed. It is held until HR opens and saves it again (D3).
- **Server files:** `utils/attendanceCalculation.js`, `utils/attendanceConflict.js` (new), `services/attendanceRecordService.js`, `services/payrollEngine.js`, `services/payrollReadinessService.js`, `services/payrollService.js`, `controllers/attendance.controller.js`, `controllers/payroll.controller.js`, `routes/attendance.route.js`.
- **Client files:** `utils/attendanceConflict.js`, `components/attendance/ConflictReview.jsx`, `ConflictList.jsx` (new); attendance, readiness and payslip screens; `api/attendanceApi.js`.
- **Fixed during this testing:** Confirm Worked without a clock-out suggested a "No clock out" status the form does not offer; two register history entries showed internal codes (`utils/salaryTerms.js`).

## 3. Login
- **URL:** `http://localhost:5173`, the local app (includes Phase 3A) connected to the live database. The hosted app does not have Phase 3A code.
- **Result:** PASS. `POST /api/auth/login` 200, `/api/auth/me` 200, HR dashboard. You signed in; no password was seen or typed by me. Role: HR. Screenshot 01.
- **Earlier failure:** a new safety guard makes `npm run dev` refuse the live database, so the login request had no server behind it.
- **Resolution:** the server was started with the deliberate `--allow-live-firebase` switch and sending, background jobs and automation off. Authentication was not changed. That server is now stopped.

To start it again, from `server/` (PowerShell):

```powershell
$env:ALLOW_REAL_MESSAGES='false'; $env:ENABLE_BACKGROUND_JOBS='false'; $env:INTERVIEW_AUTOMATION='false'; $env:AI_AUTO_ANALYSIS='false'; node index.js --allow-live-firebase
```

## 4. Real database verification
- **Environment:** Firebase project `hrms-65efa`, the same database the hosted app uses.
- **Method:** a full snapshot (per-document hashes) before testing, compared with one after.
- **Result:** PASS. Only new documents, plus two counters (employee ID, leave request number). **No existing document was changed or removed.** The email outbox is unchanged.

Test records, all left in place (they are visible in the hosted app too):

| Record | ID | State |
|---|---|---|
| Employees | EMP1036 "ZZ-TEST Phase3A One", EMP1037 "ZZ-TEST Phase3A Two" | active, joining 2026-12-02 and 2026-12-01; no sign-in accounts |
| Attendance | 11 records: EMP1036 six (January 2027), EMP1037 five (January, March) | three conflicts resolved |
| Payroll record | `EMP1036_2027-01` | Unpaid, 20,000 |
| Salary terms | `EMP1036_2026-12`, `EMP1037_2026-12` | confirmed, 26,000 |
| Salary term | `EMP1037_2027-02` | withdrawn; EMP1037 is now held from February (D5) |
| Salary documents | `TWRFU7K4mjhTAgKQBBAw` (EMP1036), `8HkxnRxQOd2UNS40wRpb` (EMP1037) | valid; withdrawn |
| Leave | LV-0008, LV-0009 (EMP1037) | approved; rejected |
| Also created | audit entries, 2 in-app notifications, 1 payslip code and number | |

## 5. Payroll (January 2027, salary LKR 26,000, 26 working days)
| Check | Status | Note |
|---|---|---|
| Daily = monthly ÷ working days; hourly = daily ÷ 9; exact cents | PASS | 1,000.00 and 111.11 |
| Monday–Saturday, Sunday off | PASS | short Sunday not deducted |
| Short hours deducted exactly | PASS | 1 h = 111.11 |
| Absent without clock times: full day | PASS | 1,000.00 |
| Absent with clock times: held for HR | PASS | |
| Missing attendance does not deduct or block | PASS | 26,000.00 of 26,000.00 with no records |
| Pending leave does not deduct or block | PASS | |
| Preview for EMP1037 | PASS | 24,888.89 on screen |
| Preview for EMP1036 after the three decisions | UNVERIFIED on screen | the hand-entered test record makes the screen show `LEGACY_RECORD_EXISTS`; the pay engine run on the stored records gives 23,777.78, matching the hand calculation |
| Over 9 hours earns nothing extra; shortfall in seconds | NOT TESTED | automated tests only |
| Confirmed term used; candidate, missing, mismatched handled | PASS | |
| Paid and unpaid leave, paid holidays | BLOCKED | not built (3B, 3C) |

## 6. Attendance
| Check | Status |
|---|---|
| Daily and monthly views, records, clock values, persistence | PASS |
| New York official time; Sri Lanka display before and after daylight saving (8:00 AM → 6:30 PM in January, 5:30 PM in March) | PASS |
| File time zone not stated: day saved as written, not calculated | PASS |
| Monday–Saturday, Sunday, 9 productive hours, shortfall | PASS |
| No absence inferred from missing attendance | PASS |
| Conflicts with clock-in only, clock-out only, both | PASS |
| Confirm Absent, Confirm Worked, reason required, incomplete times refused | PASS |
| Resolved conflict cannot be resolved again | PASS on screen (no button); server refusal in automated tests |
| Original values and audit kept | PASS |
| Request without sign-in | PASS (401) |
| No overtime on a day over 9 hours | NOT TESTED in the real app |
| Approved leave shown in Attendance; two-stage leave conflict; multi-day | BLOCKED (not built: 3C, 3E) |

## 7. Leave
| Check | Status | Note |
|---|---|---|
| Page, list, details, pending display | PASS | |
| Add two test requests; end before start refused | PASS | |
| Approve and reject; decided request cannot be decided again | PASS | 23; on screen |
| Pending does not block or deduct; rejected not treated as approved | PASS | |
| Persistence; request without sign-in refused | PASS | |
| No HRMS default allowance grants paid leave | FAIL | D1 |
| Cancel or amend approved leave, and its audit | BLOCKED | not built (3C) |
| Paid/unpaid from Offer Letter and Leave Terms; explicit paid holidays | BLOCKED | not built (3B) |
| Payroll receives approved leave; no double deduction | BLOCKED | not built (3C) |

## 8. Cross-module scenarios
| # | Scenario | Records | Expected | Observed | Status |
|---|---|---|---|---|---|
| 1 | Normal 9 h day | EMP1037, 4 Jan | no deduction | Full Day, none | PASS |
| 2 | 8 h day | EMP1037, 5 Jan | 111.11 | 111.11 | PASS |
| 3 | Absent, no clocks | EMP1037, 6 Jan | 1,000.00 | 1,000.00 | PASS |
| 4a | Absent with clocks: hold, HR decision, release | EMP1036, 7, 8, 11 Jan | hold until decided and re-saved | as expected (09–17) | PASS |
| 4b | Recalculated amount on screen | EMP1036 | 23,777.78 | screen shows `LEGACY_RECORD_EXISTS`; engine gives 23,777.78 | UNVERIFIED |
| 5 | Approved unpaid leave | LV-0008, 13 Jan | 1,000.00 deducted | not read; preview unchanged | BLOCKED (not built) |
| 6 | Paid holiday, Leave Terms incomplete | none | stays paid | nowhere to record it | BLOCKED (not built) |
| 7 | Pending leave | LV-0009 while pending | no effect | preview unchanged | PASS |
| 8 | Approved leave with actual work | none | two HR confirmations | | BLOCKED (not built) |
| 9 | Missing attendance | EMP1037 before import | no absence | 26,000.00 | PASS |
| 10 | One employee's conflict does not affect others | EMP1036, EMP1037 | isolated | only EMP1036 held; existing records unchanged | PASS |

## 9. Discrepancies against Revision 6
| ID | Severity | Actual | Expected | Proposal | Your approval |
|---|---|---|---|---|---|
| D1 | High | Leave approval grants paid days from HRMS default allowances (casual test request: "1 paid") | only the employee's Offer Letter and Leave Terms | 3B and 3C; payroll never reads old `paidDays` | needed (3B) |
| D2 | High | Leave is not connected to Attendance or Payroll | connected | 3C, 3E | needed |
| D3 | Medium | Saved payroll is hand-entered and ignores daily attendance; re-saving unchanged clears the hold | recalculated from attendance | 3D; until then HR checks the preview | needed |
| D4 | Medium | A renewal-only saved contract raises a false `START_DATE_CONFLICT` | renewal is not original evidence | mark contracts as renewals | needed |
| D5 | Medium | Withdrawing a salary that was never confirmed holds payroll from its month | follows the wording of D13b; likely not intended for unconfirmed entries | only withdrawn **confirmed** terms should hold | needed |
| D6 | Low | Employee details show no joining date or its history | visible | add to details | your choice |
| D7 | Low | Changing only the joining date also logs "bank details updated" | only real changes logged | fix in employee save (older behaviour) | your choice |
| D8 | Low | New employees default to 8 h and 240 monthly hours (older behaviour); the pay engine uses 9 h | consistent | change defaults | needed |
| D9 | Low | Monthly "Break hours" includes breaks of absent days | worked days only | adjust summary | your choice |
| D10 | Low | Approving unpaid leave warns it "exceeds the available paid balance" | no warning | 3C | |
| D11 | Info | Conflict decisions need the HR role, not the payroll permission | rule does not say | confirm | your choice |

## 10. Automated tests (separate from the real-app checks above)
| Run | Result | When |
|---|---|---|
| Server `npm test` | 928 passed, 0 failed, 0 skipped | current server code |
| Emulator tests (private ports) | 143 passed, 0 failed, 0 skipped | current server code |
| Client unit | 218 passed, 0 failed, 0 skipped | final code |
| Lint | passed | final code |
| Build (fake Firebase values) | passed | final code |
| Browser (Playwright, fake data), most files, on a built copy of the app | 251 passed, 0 failed | final code |
| Browser, three files that stub or import `/src` files, on the development server | 44 passed, 0 failed | final code |

All 295 browser tests passed, one at a time (251 + 44). Getting there took four attempts, recorded so nothing is hidden:
1. All on the development server: many tests failed because pages were still loading at the time limit (OneDrive was syncing the test output inside the project; the likely cause).
2. All on a built copy, three at a time (against your instruction to run sequentially; not used as the result): 285 passed, 10 failed, all in the three files that need the development server.
3. Those three files on the development server, output outside the synced folder: 44 passed.
4. The other files on a built copy, one at a time: 251 passed.

No automated run uses the real database. The hosted app was not tested.

## 11. Security and access
- Requests without sign-in, or with a false token, were refused (401) for payroll, attendance, conflict resolution, salary and leave: PASS.
- Role and permission refusals: automated tests only.
- Screenshots contain test records and your first name; other employees' rows were hidden or not captured.

## 12. Evidence
`screenshots/` 01–24: login, employees, salary register and confirmation, attendance import and conflicts, payroll hold and readiness, time zones, mismatch and withdrawal, leave, joining date.

## 13. Remaining defects
D1–D10 above are open. None was found that changes an already-paid record.

## 14. Why "Partially verified"
Verified in the real app: login, the conflict rule end to end, salary candidate/confirm/withdraw/mismatch, the register, joining-date audit, readiness, attendance time handling, leave approve/reject. Not verified: anything that depends on Phases 3B–3F, the EMP1036 preview on screen, contract comparison and reconfirmation, CSV import, payslip output, payment confirmation and non-HR accounts.

## 15. Phase 3B plan
See `PHASE3B_PLAN.md`. Phase 3B has not been started.

## 16. Safety confirmation
No genuine record was changed or deleted. No payroll was marked Paid and no money was moved. No email or WhatsApp message was sent. No scheduled job or background function was enabled. No migration, backfill or cleanup was run. Firestore rules and indexes are unchanged. Nothing was staged, committed, pushed or deployed. SMS was not reintroduced; WhatsApp, email and in-app notifications remain.
