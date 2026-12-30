# HRMS – Human Resource Management System

A web application for the HR team of KD Marketing Group. It keeps employee records, attendance, leave, salary terms, payroll, letters and recruitment in one place.

**Who uses it**

- **HR** signs in to the application. It is the only role with screens of its own.
- **Employees** have no HR account. They use private links to request leave, check a salary statement, open a payslip or upload a monthly work report.
- **Candidates** apply by email and answer screening assessments through a private link.

## Modules

| Module | What it does |
|---|---|
| **Dashboard** | Headcount, pending approvals, recruitment overview, quick links and New York / Sri Lanka clocks. |
| **Employee management** | Add, import (CSV or paste), edit, archive, restore and delete employees; profile photos; encrypted identity documents; employment end date. |
| **Monthly work reports** | Private upload links for employees; HR reviews, accepts or rejects. |
| **Attendance & work hours** | Daily and monthly views; Excel/CSV import with a preview, validation and Excel date confirmation; corrections, bulk edit, bulk delete and change history. |
| **Leave management** | Approve or reject, paid and unpaid days, team calendar, policies, CSV import and private leave request links confirmed by an emailed code. |
| **Salary terms** | Monthly salary and Full Day Rate by effective month, confirmed by HR against signed documents, with history. |
| **Payroll & payslips** | Pay calculated from checked attendance, readiness checks, warnings when records change after saving, payslip PDF, print and share, optional salary confirmation by the employee. Paid records are locked. |
| **Letter templates** | Offer letters, service letters and contracts as PDF; letterhead, logos and signatures; saved templates and contract renewals; reading of signed offer letters (local text recognition). |
| **Recruitment (SmartHire)** | Jobs, candidates, applications, screening assessments, interview scheduling, AI-assisted CV review, hiring alerts. |
| **Recruitment email** | Several mailboxes (IMAP/SMTP) with per-user access, inbox and sent mail, templates, automations, bulk send and history. |
| **Expense tracker** | Income and expense entries with totals and a date range. |
| **Notifications** | In-app notifications, sounds and reminders, including upcoming birthdays. |
| **Settings** | Appearance, time zone, security, departments, email, interview scheduling, reminders and AI CV review. |
| **Help** | Searchable guide to every module, with steps and screenshots. Public at `/help`, so it can be read before signing in. |

### Pay and leave rules

- A standard day is 08:00 to 18:00 New York time: 9 working hours and 1 hour break. Sunday is not paid.
- Up to December 2026, pay is checked working hours × (Full Day Rate ÷ 9), plus any fixed bonus.
- From January 2027, pay is based on the confirmed monthly salary (Monday to Saturday), less unpaid time.
- After 3 full months there are five paid holidays a year (1 January, 4 July, 25 December and two approved cultural holidays). All other leave is unpaid.

### Security

- Firebase Authentication with optional two-step sign-in (authenticator app) and a forced first password change.
- Every HR route checks the ID token and the role; HR accounts can be limited to certain permissions.
- The password is asked again for payroll and salary changes. Payroll, leave, salary, attendance and deletion changes are logged.
- Uploads are checked for type and size; mailbox passwords and identity numbers are encrypted.
- Firestore and Storage rules deny direct client access. All data goes through the API.

### Limitations

| Item | State |
|---|---|
| Bank payment files (Wise, BOC) | Draft exports only. They are not bank-ready. |
| Background email, reminders and mailbox sync | Code exists (`server/functions.js`); the scheduled functions are not deployed. |
| Email from the system | Needs SMTP settings or a connected mailbox. |
| WhatsApp reminders | Needs a Meta WhatsApp Business account and approved template. |
| HR chat assistant | Needs an OpenRouter key. HR records are sent only if explicitly allowed. |
| Make-up / cover hours, support tickets | Not available. |

## Technology

| Layer | Tools |
|---|---|
| Frontend | React 19, React Router 7, Vite 8, Tailwind CSS 4, Axios, Lucide, Lottie, `@react-pdf/renderer` |
| Backend | Node.js, Express 5, Firebase Admin SDK, Cloud Functions for Firebase (2nd gen) |
| Data and hosting | Firebase Authentication, Cloud Firestore, Cloud Storage, Firebase Hosting |
| Email and documents | ImapFlow, Nodemailer, mailparser, Mammoth, PDF.js, Tesseract.js |
| AI (optional) | Google Gemini or Groq for CV review, OpenRouter for the assistant |
| Testing | Node test runner, Firebase Emulator Suite, Playwright, ESLint |

## Project structure

```
├── client/                 React application
│   ├── src/Pages/          One file per page
│   ├── src/components/     Shared and module components
│   ├── src/api/            API clients
│   ├── src/help/           Help page content
│   ├── src/letters/        Letter and contract PDFs
│   ├── src/navigation/     Recruitment routes
│   ├── scripts/            Local development and test runners
│   ├── test/               Unit tests
│   └── tests/              Playwright browser tests
├── server/                 Express API
│   ├── routes/ controllers/ services/
│   ├── middleware/         Authentication, permissions, rate limits, audit
│   ├── utils/              Calculations, validation, security
│   ├── scripts/            Maintenance and backup scripts
│   ├── test/               Unit tests; emulator/ for emulator tests
│   ├── index.js            Express app
│   └── functions.js        Cloud Functions entry
├── scripts/                Deployment helpers
├── firebase.json           Hosting, function and rules configuration
├── firestore.rules
└── storage.rules
```

## Installation

**Requirements**

- Node.js 22.13 or newer
- Firebase CLI (`npm install -g firebase-tools`)
- Java (needed by the Firebase emulators)

```bash
cd server && npm install
cd ../client && npm install
```

## Local development

### Safe mode: emulators and fictional data (recommended)

```bash
cd client
npm run dev:isolated
```

Opens the application on http://localhost:5199 against local Firebase emulators. No live data is read or written, and no real messages are sent. The terminal prints the test sign-in. Data is discarded when you stop it.

`npm run dev:accounts` does the same but keeps a set of test accounts and data between runs, in your user folder.

### Against the live project

> **This reads and writes real HR data.** Use it only on purpose.

```bash
cd server && npm run dev:live      # http://localhost:5000
cd client && npm run dev           # http://localhost:5173
```

A plain `npm run dev` in `server/` refuses to start without emulators, to prevent accidental changes to live data. A development machine does not send real email or WhatsApp unless `ALLOW_REAL_MESSAGES=true`.

## Configuration

Copy the example files and fill them in. **Never commit real values or service-account keys.**

```bash
cp server/.env.example server/.env
cp client/.env.example client/.env
```

The full, commented list is in [server/.env.example](server/.env.example).

### Client

| Variable | Purpose |
|---|---|
| `VITE_API_URL` | API address: `http://localhost:5000/api` locally, `/api` in `client/.env.production` |
| `VITE_FIREBASE_*` | Web app configuration from the Firebase console |
| `VITE_SESSION_HOURS` | Maximum login session in hours (default 12) |

### Server

| Variable | Purpose |
|---|---|
| `FIREBASE_PROJECT_ID`, `FIREBASE_STORAGE_BUCKET` | Firebase project and Storage bucket |
| `GOOGLE_APPLICATION_CREDENTIALS` | Path to a service-account key kept outside the repository (or use `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY`) |
| `CLIENT_URL`, `APP_URL` | Allowed web origins and the public address used in email links |
| `RECRUITMENT_CREDENTIALS_KEY` | Encrypts saved mailbox passwords (32 random bytes, base64) |
| `IDENTITY_ENCRYPTION_KEY` | Encrypts identity numbers (a different key) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM_NAME` | System email, such as password reset |
| `GEMINI_API_KEY`, `GROQ_API_KEY`, `CV_REVIEW_PROVIDER` | AI CV review (optional) |
| `OPENROUTER_API_KEY`, `OPENROUTER_ALLOW_HR_DATA` | HR chat assistant (optional; keep HR data `false` unless approved) |
| `WHATSAPP_*` | WhatsApp Business reminders (optional) |
| `MS_OAUTH_*` | Microsoft 365 mailboxes (optional) |
| `REQUIRE_MFA` | `true` refuses HR users without two-step sign-in |

Keep both encryption keys backed up and unchanged: saved data cannot be read without them.

## Tests

```bash
cd server && npm test                  # API unit tests
cd server && npm run test:emulator     # API tests on the emulators
cd client && npm run test:unit         # frontend unit tests
cd client && npm test                  # browser tests (API stubbed)
cd client && npm run test:e2e:emulator # browser tests on the emulators
cd client && npm run lint
cd client && npm run build
```

## Deployment

The application is served by Firebase Hosting, with `/api/**` routed to the Cloud Function `api` (us-central1). The project is set in `.firebaserc`.

1. Put production server settings in `server/.env.hrms-65efa` (see `server/.env.hrms-65efa.example`) and set `VITE_API_URL=/api` in `client/.env.production`.
2. Run the tests and back up Firestore with `server/scripts/backup-firestore.js`.
3. Deploy the API: run `node scripts/stage-functions.mjs`, then `npm ci --omit=dev` in `.deploy/functions`, and deploy with a copy of `firebase.json` that has no `functions.predeploy` (the predeploy step restages the folder and removes its installed packages):
   ```bash
   firebase deploy --only functions:api --config firebase.deploy.json
   ```
4. Deploy the website and rules:
   ```bash
   firebase deploy --only hosting,firestore:rules,storage
   ```
5. Check `/api/health` and sign in.

Do not deploy the scheduled functions until their effect on real email and WhatsApp has been reviewed. A plain `firebase deploy` would include them.

## Backups

`server/scripts/backup-firestore.js` exports Firestore to a folder outside the repository and never writes to Firebase. Uploaded files in Storage are not included. Backups contain sensitive HR data: never commit or share them.
