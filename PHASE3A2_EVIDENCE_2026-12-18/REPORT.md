# Phase 3A.2 completion report (2026-12-18)

Scope: every route by which a `joiningDate` is set, changed or cleared now needs a source (D1c, D1d).
Paths closed: Employee Edit (PATCH), Add employee (POST), CSV import (POST /import, one common source for the file),
and the letter editor's save-back to the profile (it no longer writes a joining date; HR changes it in Employee Edit).

## Results actually run
- Server suite (in-memory database): 813 tests, 813 pass. New: `joiningDateSource.test.js` (41: 35 shared-fixture cases, audit builder, two code scans),
  `joiningDateRoutes.test.js` (15 real-route tests: HR with and without the employees permission, Finance, Employee, anonymous).
- Emulator (private ports 18085/19099/19199): `joiningDate.emu.test.js` 4/4 and `import.emu.test.js` 2/2 pass.
- Client unit: 212 tests, 212 pass (`joiningDateSource.test.js` runs the same shared fixture and compares the rule table with the server's copy).
- Playwright (fake API): `joiningDateSource.spec.js` 4/4; `departments`, `employeeImport`, `employeePhotos` specs 20/20.
- Client lint clean; production build succeeds.

## Existing tests changed (with reason)
- `server/test/employeeDirectory.test.js`: the creation/import tests now supply one common source through a small wrapper (a joining date needs a source); the in-test fake database gives `doc()` an automatic id; one expected list of collections now includes `employeeAuditLog`.
- `server/test/emulator/import.emu.test.js`: same wrapper.

## Known limitations
- The audit write is inside the employee transaction; the pre-existing bank-field audit (`EMPLOYEE_BANK_DETAILS_UPDATED`) is still written after it, unchanged.
- The letter editor shows a notice instead of saving a changed start date to the employee record.

## Addendum 2026-12-18 (verification)
Two older browser tests add or edit a joining date without a source and were not updated in this stage: `uiPhase.spec.js` (employee edit) and `uiRefresh.spec.js` (new employee). They had not been run. The app correctly refused to save. Both now enter a source and assert that it is sent. See `PHASE3A_VERIFICATION_EVIDENCE_2026-12-18/`.
