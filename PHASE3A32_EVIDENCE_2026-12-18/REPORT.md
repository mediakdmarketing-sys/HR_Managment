# Phase 3A.3.2: salary document conflict management (2026-12-18)

Local only. Not committed, pushed or deployed. No production data, migration, job, email or WhatsApp.

## What was built
- **Salary document register** (`salaryDocuments`): type (Offer Letter, Employee Agreement, Employment Agreement, Employment Contract, later amendment, other), reference, issue and effective dates, signed status and signing date (kept apart), validity, employee identity confirmation, relationship, salary lines. Edit, supersede and withdraw are version-checked and audited with the applicable document before and after. Only references are stored, never files.
- **Priority rule** (`utils/salaryDocumentPriority.js`, pure): the latest officially issued valid document applies; no type outranks another; upload time and file name are never read. Missing or unclear dates, validity, status, identity or relationship, or a same-date tie, go to HR.
- **Structured resolution**: HR selects the authoritative signed document (nothing pre-selected), its reference, date and reason. A saved contract's or registered document's amount is read, not typed. The original disagreement is kept; any later change makes the decision stale.
- **Payroll check**: `SALARY_DISCREPANCY_UNRESOLVED` and `SALARY_TERM_AMOUNT_MISMATCH`. Old note-only acknowledgements stay blocked until resolved.
- **Candidate from a document**: prepares a candidate term only; HR confirms it.
- **Screen**: register, side-by-side resolution panel, warning banner, status on each term.

## Verified
| Check | Result |
|---|---|
| `server/test/salaryDocumentConflict.test.js` | 35/35 |
| `server/test/salaryRouteAccess.test.js` (16 routes, real route file) | 11/11 |
| Emulator `salaryTerms.emu.test.js` (private ports) | 12/12 |
| Browser: `salaryDocumentConflict.spec.js` + `salaryTerms.spec.js` (fake API, real services) | 18/18 |
| `resolve` answers compared with the frozen Phase 2 service | identical |

Full regression counts are in the 3A.4 report.

## Found and fixed while testing
- The new button label "Add a salary document" also matched "Add a salary" and broke three existing browser tests. Renamed to "Register a document".
- Other failures during the stage were in the new tests themselves (future-dated fixtures, wrong expected method or outcome).

## Behaviour change to know about
A salary that is disputed now returns both `SALARY_DISPUTED` and `SALARY_DISCREPANCY_UNRESOLVED`.

## Not verified
Not exercised against the real project. The local app talks to live Firebase, so the screen was checked only through browser tests with a fake API.

Files: `sub-step.patch`, `changed-files.sha256.txt`.

## Addendum 2026-12-18 (verification)
Two gaps found against Revision 6 and fixed: (1) a mid-month document that HR selected in a resolution did not raise `SALARY_CHANGE_MID_MONTH`; (2) a candidate could be prepared from a document marked unsigned, unclear or identity unconfirmed. Three tests added. Patch and results: `PHASE3A_VERIFICATION_EVIDENCE_2026-12-18/`.
