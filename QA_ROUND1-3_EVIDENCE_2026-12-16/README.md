# Evidence for QA Rounds 1-3 (2026-12-16)

Added while preparing the master report. It only collects what still exists; nothing here was changed afterwards.

| Path | Content |
|---|---|
| `test-input-files/qa-employees.csv` | The synthetic employee import file used in Round 3 (valid, duplicate, bad email, bad department, bad status, role `SuperAdmin` rows) |
| `test-input-files/qa-leave.csv` | The synthetic leave import file used in Round 3 (valid, end-before-start, unknown employee, unknown type, bad date, duplicate external id, overlapping rows) |
| `sandbox-scripts/` | Small read-only helper scripts used to inspect the emulator sandbox (`ob.mjs` and `cols.mjs` contain only the literal emulator admin header `Bearer owner`, not a secret) and the Round 3 loopback fake-mailbox runner (`qa-run.mjs`) |

What is NOT here, and why
- **Round 1 (live, read-only):** the evidence was screen observation and network inspection of the running app on the live Firebase project. No screenshots or logs were saved to files. The observations are written into the original report `QA_E2E_FUNCTIONAL_TEST_REPORT_2026-12-16.md` (sections 1-7).
- **Round 2 and Round 3 (emulator sandbox):** the sandbox and its data were discarded after each run, as promised. Results are recorded in sections 8 and 9 of the original report. The Round 3 loopback harness itself (`qa-harness.mjs`) is not copied because it contains the sandbox sign-in secret for the emulator.
- **Round 4:** see `QA_ROUND4_EVIDENCE_2026-12-16/`.
- **Earlier (November 2026) documented QA:** screenshots remain in `QA_EVIDENCE/` and the project root; they were not moved or changed.
