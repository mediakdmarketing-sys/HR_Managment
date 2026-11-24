# The 67 previously unverified browser tests

"Final" is the result on the final code.

| Test | Title | First batch run | Rerun on its own | Final |
|---|---|---|---|---|
| reminders.spec.js:51 | reminder settings default to HR on and candidates off; saving sends the chosen timings | FAIL | PASS | PASS |
| reminders.spec.js:78 | interviews show their reminders with retry, and ending an interview asks first | PASS | not needed | PASS |
| reminders.spec.js:98 | candidate reminders can be turned on with confirmation, and WhatsApp shows Not configured by setting name | FAIL | PASS | PASS |
| scheduling.spec.js:72 | dashboard: automatic mode needs no selection; the settings button opens the settings (desktop) | PASS | not needed | PASS |
| scheduling.spec.js:115 | settings: every rule and each call link can be added, edited, disabled and deleted (desktop) | FAIL | PASS | PASS |
| scheduling.spec.js:72 | dashboard: automatic mode needs no selection; the settings button opens the settings (tablet) | PASS | not needed | PASS |
| scheduling.spec.js:115 | settings: every rule and each call link can be added, edited, disabled and deleted (tablet) | PASS | PASS | PASS |
| scheduling.spec.js:72 | dashboard: automatic mode needs no selection; the settings button opens the settings (phone) | PASS | not needed | PASS |
| scheduling.spec.js:115 | settings: every rule and each call link can be added, edited, disabled and deleted (phone) | FAIL | PASS | PASS |
| scheduling.spec.js:193 | review mode: adjust and approve proposals; reschedule, cancel, retry and schedule again | PASS | not needed | PASS |
| scheduling.spec.js:222 | someone without the HR role cannot reach scheduling or its settings | FAIL | PASS | PASS |
| schedulingAndDocuments.spec.js:77 | the offer letter PDF keeps every section and adds the documents list; download and print work | PASS | not needed | PASS |
| schedulingAndDocuments.spec.js:107 | a contract form is filled in, saved, edited and downloaded with only what HR typed (desktop) | FAIL | PASS | PASS |
| schedulingAndDocuments.spec.js:107 | a contract form is filled in, saved, edited and downloaded with only what HR typed (tablet) | FAIL | PASS | PASS |
| schedulingAndDocuments.spec.js:107 | a contract form is filled in, saved, edited and downloaded with only what HR typed (phone) | FAIL | PASS | PASS |
| schedulingAndDocuments.spec.js:150 | a candidate's contract form opens from their page, filled from their records | FAIL | PASS | PASS |
| screenCheck.spec.js:49 | screen checks (desktop) › B-5 / B-18: each personal field appears once in the employee edit form, and the role list matches Add | PASS | not needed | PASS |
| screenCheck.spec.js:63 | screen checks (desktop) › B-16: picking a Sunday shows a warning under the date; a weekday does not | PASS | not needed | PASS |
| screenCheck.spec.js:76 | screen checks (desktop) › U-6: the notifications header says loading, then the real unread count | PASS | not needed | PASS |
| screenCheck.spec.js:83 | screen checks (desktop) › S-4: signing out clears everything kept in the tab's session storage | PASS | not needed | PASS |
| screenCheck.spec.js:95 | screen checks (desktop) › I-2: the employee import says only valid rows are saved and what happens to the others | PASS | not needed | PASS |
| screenCheck.spec.js:103 | screen checks (desktop) › I-4: the leave import has a Check records step before anything is saved | PASS | not needed | PASS |
| screenCheck.spec.js:118 | screen checks (desktop) › B-13: reminder settings say when real sending is switched off on this machine | PASS | not needed | PASS |
| screenCheck.spec.js:126 | screen checks (desktop) › B-1: the email settings show the last successful check, and warn when no check has finished lately | PASS | not needed | PASS |
| screenCheck.spec.js:135 | screen checks (desktop) › S-10: the email status banner refreshes after the settings are saved | PASS | not needed | PASS |
| screenCheck.spec.js:149 | screen checks (desktop) › R4-6: the email settings explain first-sync, repeat-email and failed-acknowledgement behaviour | PASS | not needed | PASS |
| screenCheck.spec.js:157 | screen checks (desktop) › U-10: the leave settings say they only link to the Leave page | PASS | not needed | PASS |
| screenCheck.spec.js:164 | screen checks (desktop) › U-8: Bulk Send shows 'checking…' while provider status loads, never a bare ellipsis | PASS | not needed | PASS |
| screenCheck.spec.js:171 | screen checks (desktop) › U-7: the candidate cards say what they count and Hired has its own card | PASS | not needed | PASS |
| screenCheck.spec.js:185 | screen checks (desktop) › U-9: a mailbox that never answers ends with a clear message after 30 seconds | PASS | not needed | PASS |
| screenCheck.spec.js:200 | narrow desktop window › U-11: at 656 px the sidebar starts as icons, so it does not take 40 % of the screen | PASS | not needed | PASS |
| screenCheck.spec.js:215 | simultaneous identical requests › B-6: three identical list requests made at once send one; a later request sends a fresh one | PASS | not needed | PASS |
| sendingAccounts.spec.js:47 | add accounts, test one, switch between them and remove one | PASS | not needed | PASS |
| sendingAccounts.spec.js:99 | the card fits a phone screen | PASS | not needed | PASS |
| soundBlocked.spec.js:64 | nothing plays before a click; HR is told how to allow it; the waiting chime plays on the first click | PASS | not needed | PASS |
| uiPhase.spec.js:71 | main settings › categories open only their own settings and lead back (desktop) | PASS | not needed | PASS |
| uiPhase.spec.js:71 | main settings › categories open only their own settings and lead back (phone) | PASS | not needed | PASS |
| uiPhase.spec.js:114 | main settings › someone without the HR role cannot open settings | PASS | not needed | PASS |
| uiPhase.spec.js:123 | edit popups › a job is created and edited in a popup; cancel saves nothing (desktop) | PASS | not needed | PASS |
| uiPhase.spec.js:157 | edit popups › candidate and employee edits open in popups and save (desktop) | FAIL | FAIL then PASS after test update | PASS |
| uiPhase.spec.js:123 | edit popups › a job is created and edited in a popup; cancel saves nothing (phone) | PASS | not needed | PASS |
| uiPhase.spec.js:157 | edit popups › candidate and employee edits open in popups and save (phone) | FAIL | FAIL then PASS after test update | PASS |
| uiPhase.spec.js:198 | edit popups › interviews are scheduled and edited in popups | PASS | not needed | PASS |
| uiPhase.spec.js:215 | a status change is confirmed with a message, and a refused one explains why | PASS | not needed | PASS |
| uiPhase.spec.js:235 | applications table › no cell spills into the next column at 1280px, with long names and titles | PASS | not needed | PASS |
| uiPhase.spec.js:235 | applications table › no cell spills into the next column at 1366px, with long names and titles | PASS | not needed | PASS |
| uiPhase.spec.js:235 | applications table › no cell spills into the next column at 1600px, with long names and titles | PASS | not needed | PASS |
| uiRefresh.spec.js:55 | candidates page forms (desktop) › Add candidate and Create application open in a drawer and close with Escape or after saving | PASS | not needed | PASS |
| uiRefresh.spec.js:75 | candidates page forms (desktop) › the status dropdown shows counts and hovering a row keeps its text readable in dark mode | PASS | not needed | PASS |
| uiRefresh.spec.js:97 | jobs are cards with application counts; a job can be closed from its card after confirmation | PASS | not needed | PASS |
| uiRefresh.spec.js:111 | employee management › an employee's name opens that employee's profile | PASS | not needed | PASS |
| uiRefresh.spec.js:118 | employee management › a new employee is sent to the server and appears in the directory | FAIL | FAIL then PASS after test update | PASS |
| unassigned.spec.js:93 | adding candidates (desktop) › a candidate is added for a job with a CV; the CV goes to that application | PASS | not needed | PASS |
| unassigned.spec.js:115 | adding candidates (desktop) › a candidate with no email, no phone and no CV is not added (QA B-12) | PASS | not needed | PASS |
| unassigned.spec.js:127 | adding candidates (desktop) › without a job the candidate is unassigned; a failed CV upload keeps the candidate and says so | PASS | not needed | PASS |
| unassigned.spec.js:143 | adding candidates (desktop) › invalid CV files are refused in the browser before anything is sent | PASS | not needed | PASS |
| unassigned.spec.js:162 | unassigned candidates (desktop) › HR reviews the CV details, saves them, and assigns an open job after confirming | PASS | not needed | PASS |
| unassigned.spec.js:195 | unassigned candidates (desktop) › keeping a candidate unassigned marks them reviewed; search is kept in the address | PASS | not needed | PASS |
| unassigned.spec.js:217 | unassigned candidates (mobile) › the list and the review page fit a phone screen | PASS | not needed | PASS |
| usability.spec.js:62 | Refresh reads fresh data with feedback, once at a time, and never writes | PASS | not needed | PASS |
| usability.spec.js:97 | every employee-management page has one Back button, and the list keeps its place (desktop) | PASS | not needed | PASS |
| usability.spec.js:97 | every employee-management page has one Back button, and the list keeps its place (tablet) | PASS | not needed | PASS |
| usability.spec.js:97 | every employee-management page has one Back button, and the list keeps its place (phone) | PASS | not needed | PASS |
| usability.spec.js:120 | a slow page shows the loading animation, and a failed load says what happened | PASS | not needed | PASS |
| usability.spec.js:136 | Settings no longer lists API & Integrations; its address still works | PASS | not needed | PASS |
| usability.spec.js:148 | a quiet chime once for every unread notification, old or new, never repeated or when switched off | PASS | not needed | PASS |
| whatsappConsent.spec.js:7 | HR records consent with its source and can withdraw it | PASS | not needed | PASS |
