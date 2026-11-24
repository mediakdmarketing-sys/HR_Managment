# HRMS – HR Management Portal

A role-based HR management system for KD Marketing Group. Each role gets its own dashboard and sidebar. HR manages employees, attendance, leave, payroll, documents, letters and recruitment. Employees request leave and track their requests.

- **Frontend:** React 19 + Vite + Tailwind CSS (`client/`), deployed on **Vercel**
- **Backend:** Node.js + Express 5 (`server/`), deployed on **Render**
- **Database & auth:** Firebase Authentication (email/password) + Cloud Firestore
- **Files:** Firebase Storage (recruitment CVs and documents), accessed only through the backend
- **Letters:** offer and service letters generated as PDF in the browser with `@react-pdf/renderer`
- **Recruitment email:** IMAP (`imapflow`) for incoming applications, SMTP (`nodemailer`) for replies

---

## Features

| Area | What it does |
|---|---|
| **Role-based access** | The sidebar and dashboard change with the user's role: HR, Manager, Team Lead, Employee, Recruiter or Finance. |
| **Dashboards** | HR sees live headcount, active employees, new joiners (added in the last 14 days), departures, people on leave today and pending leave approvals. Other roles see their own leave summary, profile, recent requests and upcoming leave. |
| **Employee management** (HR) | Add, view, edit and disable employees. |
| **Leave management** | Employees submit leave with an optional PDF/PNG/JPEG attachment (max 5 MB). Requests are approved or rejected according to the routing rules below. |
| **Birthday reminders** (HR) | From 2 days before an employee's birthday (based on the date of birth in their profile), every HR user gets one "Upcoming birthday" notification. The check runs when HR's notifications load, at most once an hour, so it works on Render's free plan without a scheduled job. |
| **Notifications** | The bell shows real notifications. New ones also appear as toasts (green for approved, red for rejected). The app checks for new ones every 10 seconds. |
| **Letter templates** (HR) | Offer and service letters for any employee. HR sets the logo, an optional signature and the company details once. Picking an employee opens an editor pre-filled from their record, with a live preview of the exact PDF; every field and clause can be edited before downloading. |
| **Expense tracker** (HR) | Record income and expense entries (name, description, value, date). Shows total income, total expenses and the net balance, with a from–to date range picker (presets: this month, last month, last 30 days, this year, all time). Entries can be edited or deleted. |
| **Passwords** | **Forgot password** on the login page emails a reset link that opens `/reset-password` to choose a new password. The server sends this email through your own email account (SMTP settings below), because Firebase doesn't let this project change where its own reset links go. Without SMTP settings it falls back to Firebase's email and Firebase's reset page. Logged-in users change their password from their profile page (current password required). |
| **My profile** | Clicking your name at the bottom of the sidebar opens `/profile`: upload, change or remove a profile photo (cropped to a square and shrunk in the browser), see your name, company email and personal email (read-only; HR changes them), and change your password. The photo also shows in the sidebar and on the dashboard. |
| **HR AI assistant** (HR) | Chat button at the bottom right of every page. Answers questions about employees, leave, expenses and payroll, and explains how to use the portal, using Google Gemini (free tier). Each question sends Gemini a summary of the current data, which leaves out bank details, national IDs, addresses, phone numbers, personal emails and leave reasons. It can't change data. |
| **Employee directory & import** (HR) | HR-only directory with search, employee details and edit pages, and validated CSV bulk import. |
| **Attendance** | HR imports attendance CSV files; rows are validated and stored in Firestore. |
| **Employee documents & work reports** | Identity documents and work reports per employee, with HR-only access to sensitive details. |
| **Recruitment** (HR) | Jobs, candidates, applications, interviews, AI CV screening (Groq), candidate chat, bulk email/SMS (SMS via GoHighLevel) and send history. CVs (PDF, DOCX, TXT) are stored in Firebase Storage. |
| **Recruitment email** (HR) | The recruitment mailbox is polled over IMAP (TLS required). Recruitment emails appear in **Mail Inbox**; an email with a CV that names an open job creates the candidate and application automatically. Emails without a valid CV stay in *Needs Review*. HR replies from the Mail Inbox through the saved SMTP account. Mailbox passwords are stored encrypted and are never returned by the API. |
| **Hiring Alerts** | Every new application, from email or created manually, creates one alert. Alerts appear in Recruitment → Hiring Alerts and in the main Notifications page (HR only); read state is shared. |
| **Payroll & payslips** (HR, Finance) | Pick a month, then for each employee: **Add/Edit** the full days, half days and lagging hours (count × editable rate: defaults LKR 1,000 / 500 / 100) plus a monthly increment. Rates and the increment carry over to the following months. **View & print** shows the payslip with the letterhead. **WhatsApp** opens a WhatsApp Web chat with the employee (from the phone number in their profile) with a short message containing a private link to the payslip PDF (valid 30 days; a new link replaces the old one). Payslip numbers look like `999DI4821`: company code, first 2 letters of the department, and 4 random digits that are unique within the department. |

### Leave approval routing

| Request from | Who can view and approve or reject it |
|---|---|
| HR | Any **Manager** |
| Everyone else | **HR** and the employee's **assigned team lead** |

No one can approve their own request. The requester is notified when a decision is made. A request can only be decided once. Submitting a request that overlaps one of your own pending or approved requests is rejected.

### Access control

- **Pages:** every page except `/` and `/login` requires login. Each page is limited to the roles that see it in the sidebar. Other URLs redirect to the dashboard.
- **API:** all `/api` routes (except `/api/auth`, `/api/health` and the payslip links `/api/payslips/<token>`) require a valid Firebase ID token. Adding, editing and disabling employees is HR only. The employee directory is limited to HR, Managers, Team Leads and Recruiters. Everyone can read their own record.
- **Sessions:** Firebase ID tokens always expire after 1 hour, so the client requests a fresh token from Firebase before each API call. A session lasts until logout, or `VITE_SESSION_HOURS` (default 12 hours), whichever comes first. An expired or rejected session sends the user back to the login page.

---

## Project structure

```
HR_Portal/
├── client/                 React frontend (Vercel)
│   ├── src/Pages/          Dashboard, Employees, Leave, Templates, Attendance, ...
│   ├── src/components/     Sidebar, NavBar (notifications)
│   ├── src/layouts/        UserLayout (notification polling)
│   ├── src/api/            Axios API clients
│   ├── src/letters/        offer & service letter content and PDF layout
│   ├── src/navigation/     recruitment routes and per-page data mapping
│   ├── src/utils/          auth, session, CSV and theme helpers
│   ├── test/               unit tests (node:test)
│   ├── tests/              Playwright end-to-end tests
│   └── vercel.json         SPA rewrite so deep links work on refresh
└── server/                 Express API (Render)
    ├── routes/ controllers/ services/
    ├── middleware/         Firebase token auth, role checks, rate limits
    ├── utils/              validation, mail security, credential encryption, startup
    ├── config/firebase.js  Firebase Admin SDK setup (Firestore, Auth, Storage)
    ├── database/init.js    Verifies Firestore connectivity on startup
    └── test/               automated tests (node:test, in-memory fakes, no network)
```

### Where data is stored (Firestore)

| Collection | Contents |
|---|---|
| `employees` | Employee records (document ID = employee ID, e.g. `EMP001`). `uid` links to Firebase Auth. |
| `leaveRequests` | Leave requests |
| `leaveAttachments` | Attachment files, stored in chunks of about 900 KB (so Firebase Storage is not needed) |
| `notifications` | In-app notifications |
| `transactions` | Expense tracker income and expense entries |
| `payrollRecords` | Monthly payroll per employee (document ID `<employeeId>_<YYYY-MM>`) |
| `payslipNumbers`, `payslipCodes` | Each employee's payslip number, and the codes used per department (keeps them unique) |
| `payslipShares` | Payslip PDFs behind the private WhatsApp links (expire after 30 days) |
| `profilePhotos` | Profile photos (document ID = employee ID) |
| `settings/banks` | Bank names typed under "Others", shown in the bank dropdown afterwards |
| `settings/letterLogo`, `settings/letterSignature`, `settings/letterCompany` | Letterhead logo, authorised signature and company details used in letters |
| `recruitment*` | Recruitment data: jobs, candidates, applications, resumes, AI results, interviews, messages, email inbox, notifications (Hiring Alerts), settings (mailbox settings with encrypted passwords) and unique-key reservations |

Firestore and Storage security rules (`firestore.rules`, `storage.rules`) deny direct client access; all data goes through the backend.

> Ticket-related files (`ticket.*`) are left over from an earlier project and are not used.

---

## Running locally

**Requirements:** Node.js 20.19 or newer and a Firebase project.

### 1. Firebase setup (once)

1. In the [Firebase Console](https://console.firebase.google.com/), open your Firebase project (for this development/testing setup: `hrms-65efa`).
   The Firebase CLI default in `.firebaserc` is also `hrms-65efa`. Run `firebase use` to confirm the active project before any CLI command.
2. **Build → Authentication → Get started**, then enable **Email/Password**.
3. **Build → Firestore Database**: create a database.
4. **Build → Storage**: create the default bucket (for example `<project-id>.firebasestorage.app`). Recruitment CV uploads fail until the bucket exists.
5. **Project settings → Service accounts → Generate new private key.** This downloads a JSON file with the backend credentials. Keep it outside the repository and never commit it.
6. **Project settings → General → Your apps**: add a **Web app** and copy its config values (for the frontend).


### 2. Backend

```bash
cd server
cp .env.example .env      # then fill in the values
npm install
npm run dev               # http://localhost:5000 (restarts automatically on file changes)
```

| Variable | Value |
|---|---|
| `PORT` | `5000` |
| `PAYSLIP_COMPANY_CODE` | Optional. Company code at the start of payslip numbers (default `999`). |
| `GEMINI_API_KEY` | Optional. Free key from [Google AI Studio](https://aistudio.google.com/apikey) for the HR AI assistant. |
| `GEMINI_MODEL` | Optional. Main Gemini model (default `gemini-3.5-flash`). |
| `GEMINI_FALLBACK_MODEL` | Optional. Used when the main model is slow or busy (default `gemini-flash-lite-latest`). |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | Optional. Email account for password reset emails. Gmail: `smtp.gmail.com`, `465`, the Gmail address, and an [app password](https://myaccount.google.com/apppasswords) (needs 2-Step Verification). |
| `MAIL_FROM_NAME` | Optional. Sender name on emails (default `KD Marketing Group HR`). |
| `BIRTHDAY_TIMEZONE` | Optional. Time zone used to decide "today" for birthday reminders (default `Asia/Colombo`). |
| `CLIENT_URL` | Allowed frontend origin(s), comma-separated. Not needed locally, because localhost:5173 is always allowed. |
| `FIREBASE_PROJECT_ID` | `project_id` from the service-account JSON |
| `FIREBASE_CLIENT_EMAIL` | `client_email` from the service-account JSON |
| `FIREBASE_PRIVATE_KEY` | `private_key` from the service-account JSON, in quotes, with `\n` line breaks |
| `GOOGLE_APPLICATION_CREDENTIALS` | Alternative to the three variables above: the path to the service-account JSON file, stored **outside** the repository. |
| `FIREBASE_STORAGE_BUCKET` | Name of the Storage bucket, e.g. `<project-id>.firebasestorage.app` (no `gs://`). Used for recruitment CVs and documents. |
| `RECRUITMENT_CREDENTIALS_KEY` | Required to save recruitment mailbox passwords (they are encrypted with it). 32 random bytes: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. Use one key per environment, keep it secret and backed up, and **restart the server after changing it**. |
| `GROQ_API_KEY`, `GROQ_MODEL` | Optional. AI CV summaries and job matching in Recruitment (Groq). `GROQ_MODEL` defaults to `llama-3.3-70b-versatile`. Without a key, analyses stay Pending and the app says why; no summary is ever generated locally. |
| `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_REMINDER_TEMPLATE` (+ `WHATSAPP_TEMPLATE_LANGUAGE`, `WHATSAPP_GRAPH_VERSION`) | Optional. Meta WhatsApp Business Cloud API for candidate interview reminders. Requires a verified Meta business, a WhatsApp business number and a Meta-approved template (body parameters, in order: candidate name, job title, date, time, time zone, mode, location). Messages are sent only to candidates with recorded consent, and only after HR turns WhatsApp reminders on. Meta charges per delivered template message. |
| `WHATSAPP_APP_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | Optional. Enables the signed delivery webhook (`/api/webhooks/whatsapp`) that marks WhatsApp reminders Delivered or Failed, and handles STOP replies (consent withdrawal). |
| `RECRUITMENT_TIMEZONE` | Optional. IANA time zone used for dates and times in interview invitation emails. Defaults to `Asia/Colombo`. |
| `GHL_TOKEN`, `GHL_LOCATION_ID` | Optional. GoHighLevel (LeadConnector) credentials for candidate SMS (Bulk Send and single SMS). Without both, SMS deliveries are recorded as "Not configured" and nothing is attempted. An SMS accepted by GoHighLevel is recorded as "Sent"; delivery to the handset is not confirmed (no delivery webhook is configured). There is no WhatsApp integration. |
| `RECRUITMENT_EMAIL_HOST`, `RECRUITMENT_EMAIL_PORT`, `RECRUITMENT_EMAIL_USER`, `RECRUITMENT_EMAIL_PASSWORD` | Optional fallback for the recruitment mailbox. Normally the IMAP/SMTP settings are entered in **Recruitment → Email Settings** and stored encrypted. |
| `RECRUITMENT_EMAIL_POLL_INTERVAL`, `RECRUITMENT_EMAIL_SINCE_DAYS`, `RECRUITMENT_EMAIL_ENABLED` | Optional. Poll interval in ms (default 60000), how many days back to read (default 2), and `false` to turn polling off. |

Run **one** backend instance per mailbox. Mailbox polling starts only after the server has bound its port; a second instance on the same port exits instead of polling.

### 3. Frontend

```bash
cd client
cp .env.example .env      # then fill in the values
npm install
npm run dev               # http://localhost:5173
```

| Variable | Value |
|---|---|
| `VITE_API_URL` | `http://localhost:5000/api` |
| `VITE_FIREBASE_*` | Values from the Firebase web app config |
| `VITE_SESSION_HOURS` | Optional. Maximum login session length in hours (default `12`). |

> Vite reads `.env` only when it starts. Restart `npm run dev` after changing it.

### 4. Tests

```bash
cd server && npm test                  # backend: node:test with in-memory Firestore and fake mail servers
cd client && npm run test:unit        # frontend unit tests (node:test, client/test/*.test.js)
cd client && npm run build             # production build
cd client && npm test                  # Playwright browser tests in client/tests/ (starts the dev server; APIs are stubbed)
cd client && npm run lint              # ESLint
```

`npm run test:unit` skips any Playwright file it finds in `client/test/` and names it in the output. A local live end-to-end file (`client/test/email-integration.test.js`, git-ignored) needs a real signed-in backend and is run only on purpose with `npm run test:e2e:live`; never point it at production.

The backend tests never contact real mail servers, send email or touch real Firestore data. The TLS tests generate a temporary certificate with `openssl` and are skipped if it is not installed.

---

## Deployment (Render + Vercel)

Do the steps in this order. The frontend needs the backend URL, and the backend needs the frontend URL.

### Step 1 – Backend on Render

1. In [Render](https://render.com/), go to **New → Web Service** and connect the GitHub repo.
2. Settings:

   | Setting | Value |
   |---|---|
   | Root Directory | `server` |
   | Runtime | Node |
   | Build Command | `npm install` |
   | Start Command | `npm start` |
   | Health Check Path | `/api/health` |

3. **Environment variables**: add `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `FIREBASE_STORAGE_BUCKET` and `RECRUITMENT_CREDENTIALS_KEY` (plus any optional keys you use). For `FIREBASE_PRIVATE_KEY`, paste the whole key, including the `-----BEGIN/END PRIVATE KEY-----` lines. Either real line breaks or `\n` work. Don't set `PORT`; Render provides it.
4. Deploy, then open `https://<your-service>.onrender.com/api/health`. It should return `{"success":true}`.

> On Render's free plan, the service sleeps after about 15 minutes without traffic. The first request after that can take about a minute.

### Step 2 – Frontend on Vercel

1. In [Vercel](https://vercel.com/), click **Add New → Project** and import the GitHub repo.
2. Settings:

   | Setting | Value |
   |---|---|
   | Root Directory | `client` |
   | Framework Preset | Vite |
   | Build Command | `npm run build` |
   | Output Directory | `dist` |

3. **Environment variables**: add all the `VITE_*` values from `client/.env`, but set the API URL to Render:
   ```
   VITE_API_URL=https://<your-service>.onrender.com/api
   ```
4. Deploy. If you change an environment variable later, **redeploy**, because Vite builds the values into the app.

### Step 3 – Connect them

| Where | What to add |
|---|---|
| **Render** → Environment | `CLIENT_URL=https://<your-app>.vercel.app` (no trailing slash; separate several with commas). Render redeploys automatically. |
| **Firebase Console** → Authentication → Settings → Authorized domains | `<your-app>.vercel.app` |
| **Google Cloud** → APIs & Services → Credentials → *Browser key (auto created by Firebase)* | Only if the key has **HTTP referrer** restrictions: add `https://<your-app>.vercel.app/*` |

The Render URL does **not** need to be added to Firebase. Firebase Auth is called from the browser, not from the server.

If you add a custom domain later, add it in the same places.

### Deployment checklist

- [ ] `/api/health` on Render returns `{"success":true}`
- [ ] Logging in on the Vercel URL works (if not, check the browser console for CORS errors, then check `CLIENT_URL`)
- [ ] Refreshing a page such as `/leave` works (handled by `client/vercel.json`)
- [ ] Letter templates: an offer letter preview appears and downloads as PDF

---

## Security notes

- **Never commit `.env` files or the service-account JSON.** They are listed in `.gitignore`. Use `.env.example` for placeholders; a test fails if a secret value is ever added to `server/.env.example`.
- The service-account private key was pushed to GitHub in an earlier commit. Replace it: in **Firebase → Project settings → Service accounts**, generate a new key. Then go to **Google Cloud → IAM & Admin → Service accounts → firebase-adminsdk → Keys** and delete the old one.
- Recruitment mailbox passwords are encrypted at rest (AES-256-GCM) with `RECRUITMENT_CREDENTIALS_KEY`, used only with the exact saved host, port, TLS mode and user, sent only over TLS with certificate verification, and removed from API responses and logs.
- Review dependency and build-script changes before running `npm run dev`, `npm run build` or `npm start` from any branch you did not create.

### Backups (read-only)

`server/scripts/backup-firestore.js` exports every Firestore collection to a folder **outside** the repository and never writes to Firebase. See the comments at the top of the file for usage. Backup folders contain sensitive HR data: never commit or share them.

## Known limitations / next steps

- Recruitment job matching relies on the email subject naming an open job (e.g. "Application for Junior Software Developer"); otherwise the CV is kept for manual assignment.
- The AI assistant uses Gemini's free tier: small daily limits, and Google may use free-tier prompts to improve its products. Use a paid key for production.
- WhatsApp Web links cannot attach files, so the message carries a link to the PDF instead. Sending the PDF itself as an attachment would need the WhatsApp Business API.
