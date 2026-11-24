# Phase 3A verification: consolidated report (2026-12-18)

Branch `HRMS`, HEAD `410384c`. Nothing staged or committed.

## 1. What Phase 3A is
| Stage | Contents |
|---|---|
| 3A.1 | Working time and shortfall in exact whole seconds |
| 3A.2 | Every new or changed joining date needs a documented source, audited |
| 3A.3.1 | Salary terms with document details; a read-only "can payroll use this salary?" check |
| 3A.3.2 | Salary document register, side-by-side discrepancy resolution, candidate salaries HR confirms |
| 3A.4 | Exact-cent payroll calculation; read-only readiness panel for HR |

It saves no payroll calculation and reads no leave. Earlier reports are in the five `PHASE3A*_EVIDENCE_2026-12-18/` folders.

## 2. Browser tests on the final code
| Total | Passed | Failed | Skipped | Unverified |
|---|---|---|---|---|
| 291 | 291 | 0 | 0 | 0 |

**How the 291 were reached.** It is not one invocation with 291 green:
- One full run in 10 sequential batches: **288 passed, 3 failed** (`logs/browser-full-batch-*.log`).
- The 3 were fixed and their files rerun: **8 of 8 passed** (`logs/browser-rerun-final.log`).

| Failure in the full run | Cause | Fix |
|---|---|---|
| 2 × `contentSecurityPolicy` | My build command: Git Bash rewrote `/api` to a Windows path | Rebuilt correctly. No project change |
| 1 × `acknowledgementQuestions`, phone layout | The test measured while the sidebar was still sliding shut. 5 of 5 failures without a wait, 3 of 3 passes with one | The test now waits for the layout to settle; same assertion |

**The 67 previously unverified:** all pass. First batch run: 55 passed, 12 failed. Rerun on their own: 9 passed (slow machine), 3 failed again because two older tests gave no joining-date source (3A.2 requires one). After adding the source, all 3 pass. Per test: `PREVIOUSLY_UNVERIFIED_67.md`.

**Correction to earlier reports:** the security-policy tests had passed against an old `client/dist` built before 3A.4. They have now passed against a build of the current code.

**Test setup.** One worker, one batch at a time, its own dev server, fake Firebase project, and a browser that could not resolve any outside host. Config: `playwright.isolated.config.js.txt` (removed from `client/` afterwards).

## 3. Other checks, on the final code
| Check | Result |
|---|---|
| Server tests | 913 of 913 |
| Emulator tests (`demo-hrms-test`, private ports) | 141 of 141 |
| Client unit tests | 217 of 217 |
| Lint | clean |
| Build (fake project, scratch folder) | succeeds |

## 4. Screenshots (`screenshots/`, fictional data)
01 readiness panel; 02 salary terms review; 03 mid-month candidate; 04 document register candidate; 05 discrepancy resolution; 06 amount mismatch; 07 joining-date source; 08 import with a common source; 09 attendance hours and minutes.

## 5 to 7. Business rules, the four choices, security and access
See `RULES_AND_ACCESS.md`. In short: the rules built in 3A hold after two fixes; leave classification is not built; salary routes and readiness are HR with `payroll` only.

## Changes made during this verification (`verification.patch`)
| File | Change |
|---|---|
| `server/services/salaryTermService.js` | mid-month check for an HR-selected document; no candidate from an unclear document |
| `server/test/salaryDocumentConflict.test.js` | 3 tests for the above |
| `client/src/components/payroll/ReadinessPanel.jsx` | "Ready" is now "No blockers found (preview)"; each amount reads "Estimate before leave, not the payable amount"; rounding to the second is shown |
| `client/tests/payrollReadiness.spec.js` | expects the new wording |
| `client/tests/uiPhase.spec.js`, `uiRefresh.spec.js` | enter and assert the joining-date source |
| `client/tests/acknowledgementQuestions.spec.js` | waits for the layout to settle |

## 8. Remaining defects and gaps
| Severity | Item |
|---|---|
| Medium | A day saved as Absent that also has clock times is deducted in full, and the preview does not say it was flagged (needs decision 1) |
| Medium | Readiness includes no leave, so it overstates pay for anyone with unpaid leave. Stated on the panel; closes with 3B to 3D |
| Low | If only a renewal contract is saved, a correct joining date is reported as a conflict (decision 2) |
| Low | Daily and hourly rates are not shown on the panel |
| Low (dormant) | Two unused services treat missing attendance as Absent (decision 4) |

**Not checked:** the screens against a running server and real data (by design), performance with many employees, and real phones or other browsers than Chromium.

## 9. Decisions that need your approval
1. **Absent with clock times:** keep deducting and show a warning (recommended), or deduct nothing until HR corrects the record?
2. **Renewal contracts:** keep blocking until the original is saved (recommended), or add a "renewal" marker to contracts?
3. **D29 for 3B:** does a paid holiday HR has recorded from the Offer Letter count as explicit while the Leave Terms are unconfirmed? See `PHASE3B_READINESS.md`.
4. **D18:** remove the two unused services in a later cleanup, or leave them?
5. **D17:** Finance read access (needed before 3D; refused until then).

## 10. Confirmation
- No production Firebase data was read or changed by anything run for this verification; tests used in-memory fakes, the demo emulators and a fake project.
- Browser runs earlier today, before this task, used the normal test config, which starts the app with the live project's public settings while the tests fake the API. The runs for this report did not.
- No email, WhatsApp message or notification was sent; no scheduled job or function was enabled.
- Nothing was deployed, committed, pushed, merged or staged. B-14 data, `.env` files, rules and earlier evidence were not changed (earlier reports only gained a dated addendum).
- Phase 3B has not been started. Assessment: `PHASE3B_READINESS.md`.
