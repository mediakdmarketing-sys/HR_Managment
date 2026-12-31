// The guide on the Help page, for HR users who do not need to know how the system is built. Plain
// English, describing only what is on the screen. Modules follow the sidebar, and each module's
// topics follow the order of the module itself.
//
// A topic: purpose, what you see, a picture, tasks as short steps, buttons, statuses, the order of
// a process (flow), rules, common questions (faq) and related topics. Words inside “quotes” in a
// step are drawn as the button or field to look for.

import { MORE } from "./helpMore.js";

const picture = (name, caption, type = "jpg") => ({ src: `/help/${name}.${type}`, caption });

const BASE_MODULES = [
  {
    id: "start", title: "Getting started", summary: "Signing in, finding your way and your own account.", start: true,
    topics: [
      {
        id: "introduction", title: "Signing in and moving around", path: "/dashboard",
        purpose: "The HRMS keeps employees, recruitment, attendance, leave, pay, letters and expenses in one place.",
        shows: ["The menu on the left opens every part. On a phone, press the three-line button first.", "The sun or moon button changes between light and dark.", "The bell shows new notifications.", "The round button at the bottom right is the HR AI assistant. It can be wrong, so check important figures on the screen."],
        steps: [
          { title: "Sign in", items: ["Type your email address and password.", "Press “Login”.", "If you turned on two-step sign-in, type the 6-digit code."], result: "The Dashboard opens." },
          { title: "Find something in a long list", items: ["Type a name in the search box.", "Choose a filter, such as a department or status.", "Press “Clear filters” to see everything again."] },
        ],
        rules: ["Only HR accounts that are Active can sign in.", "Some actions ask for your password again. This protects salary and personal details."],
        faq: [["Why was I signed out?", "Your session ended. Sign in again."], ["I forgot my password.", "Press “Forgot Password?” on the sign-in screen and follow the email."], ["A screen says it could not be loaded.", "Check your internet, then press “Try again”."]],
        related: ["profile", "dashboard-home"],
      },
      {
        id: "profile", title: "Your profile, password and time zone", path: "/profile",
        purpose: "Change your own photo and password, and choose how times are shown to you.",
        image: picture("profile", "My profile"),
        steps: [
          { title: "Change your password", items: ["Press your name at the bottom of the menu.", "Press “Change password”.", "Type the old password, then the new one twice."] },
          { title: "Turn on two-step sign-in", items: ["On your profile press “Turn on”.", "Scan the code with an authenticator app on your phone.", "Type the code it shows."], result: "From now on you need the app to sign in." },
          { title: "Choose your time zone", items: ["Open “Settings”, then “General”.", "Choose New York time or Sri Lanka time.", "Or press the clock at the top of any page."], result: "Only the way times are shown changes. Working days and pay always follow New York time." },
        ],
        faq: [["Why can't I change my name or email?", "They are changed in Employee Management."], ["Is “Logout” the same as closing the browser?", "No. Press “Logout” when you use a shared computer."]],
        related: ["settings-general"],
      },
    ],
  },
  {
    id: "dashboard", title: "Dashboard", path: "/dashboard", summary: "What needs your attention today.",
    topics: [
      {
        id: "dashboard-home", title: "Dashboard", path: "/dashboard",
        purpose: "A summary of the team and the things waiting for HR.",
        image: picture("dashboard", "The Dashboard (example data)"),
        shows: ["The time in New York and Sri Lanka.", "How many employees there are, new joiners and people who left.", "Departments, who is on leave today and today's attendance.", "Approvals waiting, recent leave requests, recruitment numbers and quick links."],
        steps: [{ title: "Start your day", items: ["Look at “Pending approvals”.", "Open the item, or use a button under “Quick links”.", "Press “Review leave” to see waiting leave requests."] }],
        faq: [["Why does it say there is no attendance today?", "Add or import today's attendance on the Attendance page."], ["Why are some figures missing?", "They could not be loaded. Press “Try again”."]],
        related: ["attendance-daily", "leave-requests"],
      },
    ],
  },
  {
    id: "recruitment", title: "Recruitment", path: "/recruitment/overview", summary: "Jobs, candidates, interviews and candidate email.",
    topics: [
      {
        id: "recruitment-overview", title: "Overview", path: "/recruitment/overview",
        purpose: "One page with the numbers for all open jobs.",
        image: picture("recruitment-overview", "Recruitment overview (example data)"),
        shows: ["Open jobs, candidates, applications and new ones in the last 7 days.", "A card for each open job with how many applications are waiting.", "Recent activity."],
        buttons: [["Refresh", "Loads the latest numbers."], ["Manage Jobs", "Opens Jobs."], ["Candidates Pipeline", "Opens Candidates."], ["Hiring Alerts", "Opens new notices."]],
        flow: ["Create a job", "Candidate applies", "Review", "Shortlist", "Interview", "Decide"],
        faq: [["Why is a new application missing?", "Press “Refresh”. Email applications appear only when the mailbox is connected."]],
        related: ["jobs", "candidates"],
      },
      {
        id: "jobs", title: "Jobs", path: "/recruitment/jobs",
        purpose: "The positions you are hiring for.",
        image: picture("jobs", "Jobs (example data)"),
        steps: [
          { title: "Create a job", items: ["Press “Add job”.", "Type the title and choose the department.", "Describe the work and the requirements.", "Press “Create job”."], result: "The job is Open and applications can be matched to it." },
          { title: "Stop hiring for a job", items: ["Find the job card.", "Press “Close job” and confirm."], result: "New applications are no longer matched to it. Old ones are kept." },
        ],
        buttons: [["Edit", "Change the job's details."], ["Close job", "Stops new applications."], ["Delete", "Removes the job after you confirm. This cannot be undone."]],
        statuses: [["Open", "Accepting applications."], ["Closed", "No longer hiring."]],
        faq: [["Should I close or delete a job?", "Close it. Deleting cannot be undone."]],
        related: ["candidates", "applications"],
      },
      {
        id: "candidates", title: "Candidates", path: "/recruitment/candidates",
        purpose: "Every person who applied or whom you added.",
        image: picture("candidates", "Candidates (example data)"),
        shows: ["Totals, search and filters by status and job.", "One card per person with their position, status and review buttons."],
        steps: [
          { title: "Add a candidate", items: ["Press “Add candidate”.", "Type the name and email, and attach the CV if you have it.", "Choose a job if they applied for one.", "Save."], result: "The person appears in the list." },
          { title: "Link a person to a job", items: ["Press “Create application”.", "Choose the candidate and the job."] },
          { title: "Make your decision", items: ["Press “HR Review” on the candidate.", "Read the CV.", "Choose the status and save."] },
        ],
        buttons: [["Profile", "All details of the person."], ["AI Analysis", "A computer comparison of the CV with your jobs. It never decides anything."], ["HR Review", "Where you read the CV and decide."], ["Chat History", "Your notes and messages with them."], ["Unassigned", "People whose application has no job yet."]],
        statuses: [["Pending", "Waiting for your review."], ["Shortlisted", "You want to go further."], ["Interview", "An interview stage."], ["Rejected", "Not continuing."]],
        faq: [["Why can't I add this candidate?", "Someone with the same email already exists. Search for the email."], ["Does the AI score reject people?", "No. Only HR changes a status."]],
        related: ["applications", "schedule-interview"],
      },
      {
        id: "applications", title: "Applications", path: "/recruitment/applications",
        purpose: "Each application: who applied for which job and where it stands.",
        image: picture("applications", "Applications (example data)"),
        steps: [
          { title: "Change a status", items: ["Find the applicant.", "Choose a status in the “Status” box.", "Read the message and press “Save status”."], result: "If an automatic email is switched on for that status, the candidate receives it." },
          { title: "Compare applicants", items: ["Press “Applicant ranking”.", "Choose the job."] },
        ],
        statuses: [["Pending", "Not decided."], ["Shortlisted", "Chosen for the next step."], ["Interview", "At the interview stage."], ["Rejected", "Not continuing."]],
        faq: [["One person shows twice. Why?", "They applied for two jobs. Each application has its own status."]],
        related: ["candidates", "all-interviews"],
      },
      {
        id: "assessments", title: "Assessments", path: "/recruitment/assessments",
        purpose: "Question sheets that candidates answer through a private link.",
        image: picture("assessments", "Candidate assessments (example data)"),
        steps: [
          { title: "Make a question sheet", items: ["Open the “Questionnaires” tab.", "Press “New questionnaire” and add questions.", "Preview it, then press “Publish”."], result: "Only published sheets can be sent." },
          { title: "Send it and read the answers", items: ["In the “Candidates” tab press “Open” beside a person.", "Create the link and email it.", "When they have answered, mark written answers and press “Save review”."] },
        ],
        statuses: [["To Be Reviewed", "Nothing sent yet."], ["Assessment Pending", "Link sent, not answered."], ["Assessment Submitted", "Answers are in."], ["Assessment Reviewed", "You saved your review."]],
        faq: [["The candidate's link expired.", "Open their assessment and press “Extend 7 days”."], ["I changed a published sheet. What happens?", "A new version is made. Earlier candidates keep the one they got."]],
        related: ["candidates", "email-templates"],
      },
      {
        id: "schedule-interview", title: "Interviews: Schedule Interview", path: "/recruitment/schedule-manage/schedule-interview",
        purpose: "Book interviews, by yourself or automatically.",
        image: picture("schedule-interview", "Schedule Interview (example data)"),
        steps: [
          { title: "Choose a time yourself", items: ["Press “Choose a time”.", "Select the candidate, date, time and how you will meet.", "Save."], result: "The interview appears in All Interviews." },
          { title: "Automatic booking", items: ["Add a meeting link in “Interview Scheduling Settings”.", "Keep the candidates you want shortlisted.", "Press “Run scheduling now”, or let it run by itself."] },
        ],
        rules: ["In test mode invitations are marked Simulated and no email is sent."],
        faq: [["Why is nothing being booked?", "Add an enabled meeting link in Settings → Interview Scheduling."], ["Why is a candidate waiting?", "They are shortlisted but not yet ready. The list says why."]],
        related: ["all-interviews", "settings-interview"],
      },
      {
        id: "all-interviews", title: "Interviews: All Interviews", path: "/recruitment/schedule-manage/all-interviews",
        purpose: "See, change and finish every interview.",
        image: picture("all-interviews", "All Interviews"),
        steps: [{ title: "After an interview", items: ["Find the interview.", "Press “More”.", "Choose completed, no-show, cancel or reschedule."] }],
        statuses: [["Scheduled", "Booked."], ["Completed", "It happened."], ["No-show", "The candidate did not come."], ["Cancelled", "Called off."], ["Outdated invitation", "The time changed: send the invitation again."]],
        faq: [["I rescheduled. Does the candidate know?", "Not until you send the invitation again."]],
        related: ["schedule-interview"],
      },
      {
        id: "inbox", title: "Messages: Inbox", path: "/recruitment/conversations/mail-inbox",
        purpose: "Email that arrives at the recruitment mailbox.",
        image: picture("inbox", "The recruitment inbox"),
        steps: [
          { title: "Handle an email", items: ["Press the email to open it.", "Read it and any attachment.", "Press reply or forward, or link it to a job or candidate."] },
          { title: "Get new email now", items: ["Press “Check mailbox”."] },
        ],
        buttons: [["New email", "Write a message."], ["Check mailbox", "Looks for new email now."], ["Refresh list", "Reloads the list."], ["Trash", "Removed emails. You can restore them."]],
        statuses: [["Unread", "Not opened yet."], ["Needs review", "The system could not tell which job it is for."], ["Replied", "You answered it."]],
        faq: [["Why is the inbox empty?", "The mailbox is not connected or is switched off. See Settings → Email Settings."], ["An application is under the wrong job.", "Open the email and link it to the right job."]],
        related: ["sent-mail", "settings-email"],
      },
      {
        id: "sent-mail", title: "Messages: Sent Mail", path: "/recruitment/conversations/mail-sent",
        purpose: "Everything the system sent, with the result.",
        image: picture("sent-mail", "Sent Mail"),
        statuses: [["Delivered", "The mail server accepted it."], ["Failed", "It was not sent. Open it to see why."], ["Simulated (not sent)", "Test mode: nothing left the system."]],
        faq: [["The candidate says nothing arrived.", "Check it says Delivered, then ask them to look in spam."]],
        related: ["inbox", "settings-email"],
      },
      {
        id: "mailboxes", title: "Messages: Mailboxes", path: "/recruitment/conversations/mailboxes",
        purpose: "The email addresses recruitment uses.",
        steps: [{ title: "Add or change a mailbox", items: ["Press “Add or edit accounts”.", "Fill in the account in Settings → Email Settings.", "Test the connection, then save."] }],
        faq: [["“Incoming mail is not set up.”", "Add the incoming (IMAP) server for that mailbox under Settings → Email Settings."]],
        related: ["settings-email"],
      },
      {
        id: "bulk-send", title: "Messages: Bulk Send", path: "/recruitment/conversations/bulk-send",
        purpose: "Send one email to many candidates.",
        image: picture("bulk-send", "Bulk Send"),
        steps: [{ title: "Send to a group", items: ["Name the campaign.", "Choose who receives it.", "Write the message or pick a saved one.", "Press “Preview recipients” and check the names.", "Confirm to send."], result: "The result appears in Bulk Send History." }],
        rules: ["Words like {{candidate_name}} are replaced with each person's details.", "This emails real people. Check the preview first."],
        faq: [["“Email: Not configured”", "Add the mail account under Settings → Email Settings."]],
        related: ["send-history", "email-templates"],
      },
      {
        id: "send-history", title: "Messages: Bulk Send History", path: "/recruitment/conversations/send-history",
        purpose: "Past bulk emails and how they went.",
        image: picture("send-history", "Bulk Send History"),
        statuses: [["Successful", "Everyone was sent the message."], ["Partially successful", "Some failed. Open it and retry."], ["Failed", "Nothing was sent."], ["Simulated", "Test mode: not sent."]],
        steps: [{ title: "Try the failed ones again", items: ["Open the campaign.", "Press retry. Only failed messages are sent again."] }],
        related: ["bulk-send"],
      },
      {
        id: "email-templates", title: "Messages: Email Templates & Automation", path: "/recruitment/conversations/email-templates",
        purpose: "The wording of candidate emails, and which ones are sent by themselves.",
        image: picture("email-templates", "Email templates and automation"),
        steps: [
          { title: "Change wording", items: ["Open the email's section.", "Edit the subject and message.", "Press “Save template”."] },
          { title: "Switch an automatic email on or off", items: ["Open “Automations”.", "Turn the switch for that email."] },
        ],
        buttons: [["Restore default", "Brings back the original wording."], ["Expand all sections", "Opens everything on the page."]],
        rules: ["Each automatic email is sent only once for the same application or interview."],
        related: ["sent-mail", "settings-automation"],
      },
      {
        id: "chats", title: "Messages: Chats", path: "/recruitment/conversations/chats",
        purpose: "Your conversation notes for each candidate.",
        image: picture("chats", "Chats (example data)"),
        steps: [{ title: "Read or add a note", items: ["Press a candidate's name.", "Read the history, or write a note."] }],
        related: ["candidates"],
      },
      {
        id: "alerts", title: "Hiring Alerts", path: "/recruitment/alerts",
        purpose: "New applications and replies that need you.",
        image: picture("alerts", "Hiring Alerts (example data)"),
        steps: [{ title: "Clear alerts", items: ["Press an alert to open it.", "Press “Mark Read”, or “Mark All Read”."] }],
        related: ["notifications"],
      },
    ],
  },
  {
    id: "employees", title: "Employee Management", path: "/employees", summary: "Add, find, change, archive and delete employees.",
    topics: [
      {
        id: "employee-list", title: "Employee list", path: "/employees",
        purpose: "Everyone who works, or worked, for the company.",
        image: picture("employees", "Employee Management (example data)"),
        steps: [{ title: "Find an employee", items: ["Type the name, email or ID in the search box.", "Choose a department or status if you like.", "Press the person's name to open their details."] }],
        buttons: [["Edit", "Change their record."], ["Mark inactive", "Keeps the record but no longer counts them as working."], ["Archive", "For someone who has left. Records are kept."], ["Delete", "Shows what may be removed. Nothing is removed until you confirm."], ["Export employees", "Downloads the list you see. Bank details are not included."]],
        statuses: [["Active", "Works here."], ["Not Active", "Switched off for now."], ["Archived", "Has left."]],
        faq: [["Why can't I see an employee?", "Press “Clear”. Then check the status filter: the person may be Archived or Not Active."], ["“Bank details incomplete”", "Open “Edit” and fill in the bank fields."]],
        related: ["employee-add", "employee-archive"],
      },
      {
        id: "employee-add", title: "Add a new employee", path: "/employees",
        purpose: "Create the record for someone who is joining.",
        image: picture("employee-add", "The Add employee form"),
        flow: ["Add employee", "Offer letter", "Signed copy", "Salary", "Leave link"],
        steps: [
          { title: "Add an employee", items: ["Open “Employee Management”.", "Press “Add employee”.", "Fill in name, email, department, role and status.", "If you add a joining date, say which document it comes from.", "Check the details and save."], result: "The person appears in the list. An ID is made if you left it blank." },
          { title: "Finish joining them", items: ["Make the offer letter in “Letter Templates”.", "Upload the signed copy on the employee's page.", "Enter and confirm the salary in “Salary Terms”.", "Create their leave link."] },
        ],
        faq: [["“An employee with this email already exists.”", "Search for the email. The person may be archived: restore them instead."]],
        related: ["letters", "salary-terms", "leave-links"],
      },
      {
        id: "employee-import", title: "Import and export", path: "/employees",
        purpose: "Add many employees from a spreadsheet.",
        steps: [{ title: "Import", items: ["Press “Import”.", "Download the template and fill it in.", "Upload the file.", "If asked, confirm the dates.", "Press “Check records” or “Validate and import” and read the messages.", "Fix wrong rows, then import."], result: "New employees are added. Existing ones are not overwritten." }],
        rules: ["The file can be up to 2 MB and 1,000 rows.", "If an Excel date could be day-first or month-first, you must choose the right one before importing."],
        faq: [["Why is a row rejected?", "Read the message on that row. It names the cell to correct."], ["Why am I asked about a date?", "Excel may have swapped day and month. Choose the date you meant."]],
        related: ["excel-dates"],
      },
      {
        id: "employee-profile", title: "Employee details and documents", path: "/employees",
        purpose: "One person's information, bank details, documents, leave link and work reports.",
        image: picture("employee-details", "Employee details (example data)"),
        steps: [
          { title: "See the full bank account number", items: ["Open the employee.", "Press the hidden number.", "Type your password."] },
          { title: "Upload a document", items: ["Press “Upload Document”.", "Choose a category and title.", "Attach a file up to 5 MB and save."] },
          { title: "Add an identity document", items: ["Press “Add Identity Doc”.", "Choose the type and type the number.", "Check it, then verify or reject it."], result: "Only the last 4 digits are shown afterwards." },
        ],
        faq: [["Where do I change their details?", "Use the pencil (“Edit”) in the employee list."]],
        related: ["leave-links", "work-reports"],
      },
      {
        id: "employee-archive", title: "Archive, restore and delete", path: "/employees",
        purpose: "What to do when someone leaves.",
        flow: ["Archive", "Check the end date", "Records kept", "Restore if they return"],
        steps: [
          { title: "Archive someone who left", items: ["Press “Archive” beside them.", "Type a reason if you like.", "Press “Continue”, then “Archive employee”.", "Type your password if asked."], result: "Their sign-in stops, their records are kept and an employment end date is set." },
          { title: "Bring someone back", items: ["Filter the list by “Archived”.", "Press “Restore” and confirm."] },
          { title: "Delete", items: ["Press “Delete” and read what will be removed and what is kept.", "Type the confirmation word if asked.", "Enter your password."] },
        ],
        rules: ["Payroll, attendance, leave, contracts, identity documents and work reports are always kept.", "A person with such records cannot be fully deleted: archive them."],
        faq: [["Why is an employee showing as Archived?", "Someone in HR archived them. Restore them if that was a mistake."], ["Why can't I delete the profile?", "They have records that must be kept. Choose archive instead."]],
        related: ["employment-end"],
      },
      {
        id: "employment-end", title: "Employment end date", path: "/employees",
        purpose: "The last day an archived employee worked. Attendance and Leave Days stop there.",
        image: picture("employment-end", "An archived employee's end date (example data)"),
        steps: [{ title: "Check or change the date", items: ["Filter the employee list by “Archived” and open the person.", "Look at the yellow box at the top.", "Press “Change date” or “Set date”.", "Choose the date, type a reason and press “Save date”."], result: "The change is recorded with your name." }],
        rules: ["When you archive someone, the date is their latest attendance day. With no attendance, it is the day you archive them.", "A last working day you entered earlier is kept.", "No attendance can be added after this date.", "The date cannot be in the future, before the joining date, or before an existing attendance record.", "Paid payroll never changes."],
        faq: [["Why was my date refused?", "Read the message: there is usually an attendance record after that day. Choose a later date, or delete the wrong record first."], ["Someone archived long ago has no date.", "The box suggests one. Nothing is used until you press save."]],
        related: ["employee-archive", "attendance-monthly"],
      },
    ],
  },
  {
    id: "work-reports", title: "Monthly Work Reports", path: "/work-reports", summary: "One report per employee per month.",
    topics: [
      {
        id: "work-reports", title: "Monthly Work Reports", path: "/work-reports",
        purpose: "Collect a PDF report from each employee and review it.",
        image: picture("work-reports", "Monthly Work Reports"),
        flow: ["Make upload link", "Employee uploads PDF", "You review", "Approve or ask for changes"],
        steps: [
          { title: "Ask for a report", items: ["Open the employee's details.", "Press “Upload link” and choose the month.", "Email or copy the link to them."] },
          { title: "Review", items: ["Choose the status, month and year.", "Open the report and read it.", "Approve, reject or ask for a correction."] },
        ],
        statuses: [["Waiting for review", "Uploaded, not checked."], ["Correction Requested", "Sent back."], ["Approved", "Accepted."], ["Rejected", "Not accepted."]],
        faq: [["The employee has no account. Can they upload?", "Yes, the link is enough."], ["The old link stopped working.", "A new link for the same month replaces it."]],
        related: ["employee-profile"],
      },
    ],
  },
  {
    id: "attendance", title: "Attendance & Work Hours", path: "/attendance", summary: "Clock-in times, imports and corrections.",
    topics: [
      {
        id: "attendance-daily", title: "Daily Attendance", path: "/attendance",
        purpose: "Everyone on one date.",
        image: picture("attendance-daily", "Daily Attendance (example data)"),
        steps: [
          { title: "Check a day", items: ["Choose “Daily Attendance”.", "Pick the date.", "Look at the Result and Review status columns.", "Press “View or edit” to open a person."] },
          { title: "Correct a record", items: ["Open it.", "Change the times (New York time).", "Give a reason where asked and save."], result: "The history keeps the old values." },
        ],
        statuses: [["Present", "Worked the day."], ["Half day", "You decided it was half a day."], ["Absent", "Did not work."], ["Leave", "On leave."], ["No clock out", "The clock-out is missing."], ["Needs HR review", "Something must be checked before pay."]],
        rules: ["A standard day is 8 AM to 6 PM: 9 working hours and a 1 hour break.", "Only checked working hours are paid. Sunday is not paid.", "The system never decides a half day by itself."],
        faq: [["Why is nothing listed?", "No attendance was added for that date. Check the date and filters."], ["What is a conflict?", "A day marked Absent that also has clock times. Press review and confirm what really happened."]],
        related: ["attendance-monthly", "attendance-import"],
      },
      {
        id: "attendance-monthly", title: "Monthly Attendance", path: "/attendance",
        purpose: "One employee's whole month with totals.",
        image: picture("attendance-monthly", "Monthly Attendance (example data)"),
        steps: [{ title: "See a month", items: ["Choose “Monthly Attendance”.", "Pick the employee.", "Pick the month."] }],
        shows: ["Totals, each day, missing days and paid holidays."],
        rules: ["A past working day with no record counts as an unpaid Leave Day.", "Days after an archived employee's end date are not counted.", "Fixed paid holidays: 1 January, 4 July and 25 December."],
        faq: [["Why is a day shown as a Leave Day?", "There is no attendance for that working day. Add it if the person worked."]],
        related: ["attendance-daily", "employment-end"],
      },
      {
        id: "attendance-import", title: "Import attendance", path: "/attendance",
        purpose: "Load a day or a month from Excel or CSV.",
        image: picture("attendance-import", "Importing a sheet"),
        flow: ["Download template", "Fill it", "Upload", "Check records", "Import"],
        steps: [{ title: "Import a sheet", items: ["Press “Import Attendance”.", "Download the template and keep its column names.", "Upload your file.", "Choose the time zone the times were recorded in.", "Press “Check records”. Nothing is saved yet.", "Fix rows with errors.", "Press the import button."], result: "Only ready rows are saved. Existing records are never overwritten." }],
        rules: ["Write dates as DD-MM-YY (day first) or YYYY-MM-DD.", "The Day column must match the date."],
        faq: [["Why is my import rejected?", "Read the message on the row. Usual reasons: the day name does not match, the date format is different, or the employee ID is unknown."], ["Why does it say the employee is archived?", "The row is after their employment end date."], ["12-25-26 is rejected.", "Write the day first: 25-12-26."]],
        related: ["excel-dates", "employment-end"],
      },
      {
        id: "excel-dates", title: "Confirming Excel dates", path: "/attendance",
        purpose: "Excel can swap day and month. You choose the right date before anything is saved.",
        image: picture("excel-dates", "Choosing the date you meant (example data)"),
        steps: [{ title: "Confirm dates", items: ["Upload the Excel file.", "Read the yellow box. It shows the date in the file and the other possible date.", "Press “Keep” or “Use” for each one.", "If every date is the same way, use the button for all.", "Continue with “Check records”."] }],
        rules: ["Nothing can be imported while a date is waiting.", "You are asked only when both readings are real dates, and the Day column does not already settle it.", "Old records are not changed."],
        faq: [["Why are so many dates asked?", "Any day from 1 to 12 can also be read as a month. A correct Day column removes most questions."]],
        related: ["attendance-import", "employee-import"],
      },
      {
        id: "attendance-delete", title: "Delete records and history", path: "/attendance",
        purpose: "Remove wrong records, and see who changed what.",
        steps: [{ title: "Delete", items: ["Tick records, or press “Delete Selected Date” or “Delete Entire Month”.", "Read the list of what will be deleted.", "Type a reason and tick that you are sure.", "Press the purple “Delete” button."], result: "Only attendance is deleted. Payroll is not changed." }],
        faq: [["Can I undo a delete?", "No. Import or add the correct records again."]],
        related: ["attendance-import"],
      },
    ],
  },
  {
    id: "leave", title: "Leave Management", path: "/leave", summary: "Requests, calendar, policies and leave links.",
    topics: [
      {
        id: "leave-requests", title: "Requests", path: "/leave",
        purpose: "Approve or reject leave, and add it for someone.",
        image: picture("leave", "Leave requests (example data)"),
        steps: [
          { title: "Approve or reject", items: ["Look at the dates and reason.", "Press “Approve”, check the paid and unpaid days, and confirm.", "Or press “Reject”."] },
          { title: "Add a request", items: ["Press “Add Leave Request”.", "Choose the employee, type and dates.", "Save."], result: "It waits as Pending." },
          { title: "Import requests", items: ["Press “Import Leave CSV”.", "Choose the file format, check and import."] },
        ],
        statuses: [["Pending", "Waiting for you."], ["Approved", "Used by attendance and pay."], ["Rejected", "Not allowed."]],
        faq: [["Why is an employee's leave request not appearing?", "Press “Refresh” or reload. If they used their link, check the code step was finished and the request was sent."], ["It shows a conflict.", "Another request covers the same days. Check before approving."]],
        related: ["leave-calendar", "leave-links"],
      },
      { id: "leave-calendar", title: "Team calendar", path: "/leave", purpose: "See who is away on each day.", steps: [{ title: "Open it", items: ["Press the “Team calendar” tab.", "Move to the month you need."] }], related: ["leave-requests"] },
      {
        id: "leave-policies", title: "Leave policies", path: "/leave",
        purpose: "The company's leave rules.",
        rules: ["Personal Leave is unpaid and must be approved before it starts.", "After 3 full months there are five paid holidays a year: 1 January, 4 July, 25 December and two cultural holidays approved before the day.", "There is no annual, casual or medical leave."],
        faq: [["Why is this holiday unpaid?", "The person had not completed 3 months, or a cultural holiday was not approved before the day."]],
        related: ["calculations"],
      },
      {
        id: "leave-links", title: "Leave links and the employee's page", path: "/leave",
        purpose: "Let employees ask for leave without an HR account.",
        image: picture("leave-links", "Leave links (example data)"),
        flow: ["HR sends link", "Employee opens it", "Gets a code by email", "Sends request", "HR approves"],
        steps: [
          { title: "Make a link for one person", items: ["Open “Employee Management” and open the person.", "In the “Leave link” part press “Create Leave Link”."] },
          { title: "Make links for everyone", items: ["Open “Leave Management”, then the “Leave links” tab.", "Press “Generate links for all employees”.", "The table shows who has a link."] },
          { title: "What the employee does", items: ["Opens the link in the email.", "Asks for a code and types it.", "Chooses dates and a reason and sends."] },
        ],
        buttons: [["Regenerate and Send", "Replaces an old link."], ["Revoke Link", "Stops a link working."]],
        faq: [["How can I resend a leave link?", "Open the person in Employee Management and press “Regenerate and Send” in the “Leave link” part. The old link stops."], ["No email arrived.", "Email must be set up in Settings, and the employee needs an email address."]],
        related: ["settings-email"],
      },
    ],
  },
  {
    id: "salary", title: "Salary Terms", path: "/salary", summary: "Each person's salary and day rate, confirmed by HR.",
    topics: [
      {
        id: "salary-terms", title: "Salary Terms", path: "/salary",
        purpose: "Keeps the salary and Full Day Rate, checked against signed documents.",
        image: picture("salary", "Salary Terms (example data)"),
        flow: ["Add salary", "Check document", "Confirm", "Used by payroll"],
        steps: [
          { title: "Add a salary", items: ["Choose the employee.", "Press “Add a salary”.", "Enter the start month, amount, currency and source document.", "Check it, then press “Confirm”."] },
          { title: "Set the Full Day Rate", items: ["Enter the start month, the rate for a 9 hour day and a reason.", "Save with your password."] },
        ],
        statuses: [["Waiting for HR confirmation", "Saved but not used yet."], ["Confirmed", "Used by payroll."], ["Disputed", "A document changed. Review it again."]],
        faq: [["Why does payroll say “Salary Not Confirmed”?", "Confirm the salary here."], ["Why does it ask for my password?", "Salary changes are protected."]],
        related: ["payroll", "calculations"],
      },
    ],
  },
  {
    id: "payroll", title: "Payroll & Payslips", path: "/payslip", summary: "Monthly pay, payslips and salary confirmation.",
    topics: [
      {
        id: "payroll", title: "Prepare a month's pay", path: "/payslip",
        purpose: "Check each person's month, save it, and record the payment.",
        image: picture("payroll", "Payroll & Payslips (example data)"),
        flow: ["Check attendance", "Add payroll", "Review", "Save", "Pay at the bank", "Confirm paid"],
        steps: [
          { title: "Prepare one person", items: ["Choose the month with the arrows.", "Press “Add” beside the person and type your password.", "Check the hours and classify short days.", "Add a bonus or correction with a reason if needed.", "Tick that you checked, then save."], result: "Saving does not pay anyone." },
          { title: "Record a payment", items: ["Pay through your bank first.", "Press “Confirm paid”, tick that it succeeded and confirm."], result: "The record is locked and cannot change." },
        ],
        buttons: [["Check readiness", "Lists who can be paid and what is missing."], ["View details", "The figures behind the amount."], ["View & print", "The payslip."], ["Salary confirmation", "Ask the employee to check the month."], ["Review & recalculate", "Appears when records changed after saving."]],
        statuses: [["Not saved", "Not prepared yet."], ["Unpaid", "Saved, not paid."], ["Paid", "Payment confirmed."], ["Needs attention", "Something blocks it, such as a missing rate."], ["Review required", "Records changed after saving."]],
        faq: [["Why can't I generate a payslip?", "Save the month's payroll first. A red message on the row says what blocks it."], ["“Rate Not Set”", "Add the Full Day Rate in Salary Terms."]],
        related: ["payslips", "salary-confirmation", "calculations"],
      },
      {
        id: "calculations", title: "How pay is worked out", path: "/payslip",
        purpose: "The rules payroll follows.",
        rules: ["Up to December 2026: checked working hours × (Full Day Rate ÷ 9), plus any fixed bonus.", "From January 2027: the monthly salary, based on Monday to Saturday, less unpaid time.", "An increment is already inside the salary or day rate.", "Paid payroll is never recalculated."],
        faq: [["I changed attendance. Why is pay the same?", "Saved pay does not change by itself. Press “Review & recalculate”. A paid month stays as it is."]],
        related: ["payroll", "salary-terms"],
      },
      {
        id: "payslips", title: "Payslips", path: "/payslip",
        purpose: "The employee's pay document.",
        image: picture("payslip", "A payslip (example data)", "png"),
        steps: [{ title: "Get a payslip", items: ["Save the month's payroll.", "Press “View & print”.", "Press “Download PDF”, “Print payslip” or “Share”."] }],
        buttons: [["Turn off link", "Stops a payslip link you sent before."]],
        faq: [["Printing does nothing.", "Allow pop-ups for this site."], ["The download did not appear.", "Look in the browser's downloads, or print and choose “Save as PDF”."]],
        related: ["letters"],
      },
      {
        id: "salary-confirmation", title: "Salary confirmation", path: "/payslip",
        purpose: "Let an employee check the month before you pay. This is optional.",
        image: picture("salary-confirmation-hr", "The statement HR previews (example data)", "png"),
        flow: ["Draft", "Pending Employee Confirmation", "Confirmed by Employee", "Ready for Finalization"],
        steps: [
          { title: "Send a statement", items: ["Save the month's payroll.", "Press the three dots, then “Salary confirmation”.", "Press “Generate Salary Confirmation”.", "Check it, then “Send for Employee Review”."] },
          { title: "What the employee does", items: ["Opens the link and asks for a code.", "Confirms, or reports an issue and says what is wrong."] },
          { title: "When it is disputed", items: ["Press “Start HR review”.", "Read what they said.", "Correct attendance, leave or salary and save payroll again if needed.", "Write what you checked and press “Mark resolved”.", "If figures changed, press “Make a new statement” and send it.", "After an agreement or a resolved issue, press “Mark ready for finalization”."] },
        ],
        statuses: [["Pending Employee Confirmation", "Waiting. Payment is held."], ["Confirmed by Employee", "They agree."], ["Disputed by Employee", "They reported a problem. Payment is held."], ["Under HR Review", "You are checking it."], ["Resolved", "You recorded what you checked."], ["Ready for Finalization", "You can go on to pay."]],
        rules: ["You can pay without sending a statement.", "An answer never changes attendance or pay.", "The link lasts 7 days."],
        faq: [["What should I do if it is disputed?", "Follow “When it is disputed” above."], ["It says “out of date”.", "Payroll was saved again. Make a new statement."]],
        related: ["payroll", "settings-email"],
      },
      {
        id: "readiness", title: "Readiness and unpaid export", path: "/payslip",
        purpose: "Find what is missing before pay day.",
        steps: [{ title: "Check readiness", items: ["Choose the month.", "Press “Check readiness”.", "Fix each item it lists."] }],
        rules: ["“Internal unpaid export” is a draft list for checking. It is not a bank file and pays nobody."],
        related: ["payroll"],
      },
    ],
  },
  {
    id: "letters", title: "Letter Templates", path: "/templates", summary: "Offer letters, service letters and contracts.",
    topics: [
      {
        id: "letters", title: "Make a letter", path: "/templates",
        purpose: "Create a letter as a PDF for an employee.",
        image: picture("letters", "Letter Templates (example data)"),
        steps: [{ title: "Make a letter", items: ["Find the employee in the list.", "Press “Offer letter”, “Service letter” or “Contract”.", "Fill in the sections and check the preview.", "Download or print."] }],
        buttons: [["Save details to employee profile", "Copies what you typed to their record."], ["Use a saved template", "Reuses wording you saved."]],
        faq: [["“Please fill in …”", "Complete the fields it names."]],
        related: ["company-details", "contracts"],
      },
      {
        id: "company-details", title: "Company details and appearance", path: "/templates",
        purpose: "The logo, signature and company information printed on documents.",
        steps: [{ title: "Set up once", items: ["Under “Company logo” press “Add” and choose a PNG or JPEG.", "Add the authorised signature if you want one.", "Fill in the company name, address and contacts and press “Save company details”.", "Choose colour and layout and press “Save appearance”."] }],
        rules: ["Changes affect new documents, not ones already made."],
        related: ["letters", "payslips"],
      },
      {
        id: "contracts", title: "Contracts and renewals", path: "/templates",
        purpose: "Keep contract forms and renew them.",
        steps: [{ title: "Edit or renew", items: ["Find the employee under contract forms.", "Press edit or new contract.", "Check the dates and salary and save."] }],
        rules: ["A renewal never changes the joining date.", "Changing a contract's salary needs your password and a reason."],
        related: ["salary-terms"],
      },
    ],
  },
  {
    id: "expenses", title: "Expense Tracker", path: "/expenses", summary: "A simple record of money in and out.",
    topics: [
      {
        id: "expenses", title: "Expense Tracker", path: "/expenses",
        purpose: "Record income and expenses and see the balance.",
        image: picture("expenses", "Expense Tracker (example data)"),
        steps: [
          { title: "Add an entry", items: ["Choose the date range and currency.", "Press “Add income” or “Add expense”.", "Type the name, amount and date.", "Press “Add”."], result: "The totals update at once." },
          { title: "Change or delete", items: ["Press the pencil, change it and press “Save changes”.", "Press the bin and confirm to delete."] },
        ],
        faq: [["I cannot see an entry.", "Its date is outside the chosen date range."]],
      },
    ],
  },
  {
    id: "notifications", title: "Notifications", path: "/notifications", summary: "Updates from across the system.",
    topics: [
      {
        id: "notifications", title: "Notifications", path: "/notifications",
        purpose: "Things that happened and may need you.",
        image: picture("notifications", "Notifications (example data)"),
        steps: [{ title: "Read them", items: ["Filter by source, category or read status.", "Press a notice to open it.", "Press the tick, or “Mark all read”."] }],
        faq: [["A box about today's interviews covers the screen.", "Press the close button on it. It is a daily reminder."]],
        related: ["alerts"],
      },
    ],
  },
  {
    id: "settings", title: "Settings", path: "/settings", summary: "Your preferences and how the system works.",
    topics: [
      {
        id: "settings-general", title: "General", path: "/settings/general",
        purpose: "Look, time zone, notification sound and company details.",
        image: picture("settings-general", "General settings"),
        steps: [{ title: "Set your preferences", items: ["Choose light or dark.", "Choose your time zone.", "Press “Turn on” for sound, then “Play test sound”."] }],
        related: ["profile"],
      },
      { id: "settings-security", title: "Security & Permissions", path: "/settings/security", purpose: "Change your password and read who may sign in.", image: picture("settings-security", "Security and permissions"), rules: ["Only Active HR accounts linked to a sign-in can use the system.", "Some HR accounts are limited to certain areas and see “Your account does not have access”."], faq: [["How do I give someone access?", "Use “HR access” on this page. If your account cannot add people, ask someone with full access."]], related: ["profile"] },
      { id: "settings-employees", title: "Employees", path: "/settings/employees", purpose: "Shortcuts to the directory and the lists used on employee forms.", related: ["employee-list", "settings-departments"] },
      {
        id: "settings-departments", title: "Departments", path: "/settings/departments",
        purpose: "The one list of departments used for employees and jobs.",
        image: picture("settings-departments", "Departments"),
        steps: [{ title: "Manage departments", items: ["Press “Add department”, or “Edit” or “Delete” on one.", "Show a department's jobs to move a job to another."] }],
        rules: ["Deleting asks first.", "Applications and question sheets are not changed."],
        related: ["jobs"],
      },
      { id: "settings-leave", title: "Leave", path: "/settings/leave", purpose: "Shortcuts to leave policies and requests.", related: ["leave-policies"] },
      {
        id: "settings-email", title: "Email Settings", path: "/settings/email",
        purpose: "The company email used for applications and for links sent to people.",
        steps: [{ title: "Connect a mailbox", items: ["Fill in the incoming and outgoing server details from your email provider.", "Press “Test IMAP Connection” and “Test SMTP Connection”.", "Press “Save Email Settings”."], result: "The system can receive applications and send email." }],
        rules: ["Ask your email administrator for the server details. Do not share the password."],
        faq: [["Why are no emails sent?", "No mailbox is set up, the test failed, or the system is in test mode."]],
        related: ["inbox", "sent-mail"],
      },
      { id: "settings-automation", title: "Email Automation & Templates", path: "/settings/automation", purpose: "Which candidate emails are sent by themselves, and their wording.", image: picture("email-templates", "Email templates and automation"), related: ["email-templates"] },
      {
        id: "settings-interview", title: "Interview Scheduling", path: "/settings/interview-scheduling",
        purpose: "Days, times, meeting links and holidays for booking interviews.",
        image: picture("settings-interview", "Interview scheduling settings"),
        steps: [{ title: "Set it up", items: ["Choose automatic or review mode.", "Choose days and times.", "Add a meeting link.", "Press “Save scheduling settings”."] }],
        statuses: [["Automatic mode", "Books and invites by itself."], ["Review mode", "Proposes times and waits for you."], ["Email test mode", "Records invitations but sends nothing."]],
        related: ["schedule-interview"],
      },
      { id: "settings-reminders", title: "Interview Reminders", path: "/settings/reminders", purpose: "When HR and candidates are reminded of an interview.", steps: [{ title: "Change reminders", items: ["Open “Schedule and recipients”.", "Choose the times and who gets them.", "Press “Save reminder settings”."] }], related: ["all-interviews"] },
      { id: "settings-ai", title: "AI CV Review", path: "/settings/ai", purpose: "Shows whether CV review and summaries are available.", rules: ["AI results only help. HR makes every decision.", "“Not set up” means this help is not available. Ask the system owner."], related: ["candidates"] },
    ],
  },
];

// The extra buttons, tasks, rules and questions from helpMore.js join their topics.
const withMore = (topic) => {
  const more = MORE[topic.id];
  if (!more) return topic;
  return Object.fromEntries([...Object.entries(topic), ...Object.entries(more).map(([key, list]) => [key, [...(topic[key] || []), ...list]])]);
};
export const HELP_MODULES = BASE_MODULES.map((module) => ({ ...module, topics: module.topics.map(withMore) }));

export const HELP_TOPICS = HELP_MODULES.flatMap((module) => module.topics.map((topic) => ({ ...topic, moduleId: module.id, moduleTitle: module.title })));
export const findTopic = (id) => HELP_TOPICS.find((topic) => topic.id === id) || null;

// Every word of a topic, for searching.
const textOf = (topic) => JSON.stringify(topic).toLowerCase();
export const searchTopics = (query) => {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const found = HELP_TOPICS.filter((topic) => words.every((word) => textOf(topic).includes(word)));
  // Topics whose own title matches come first.
  const inTitle = (topic) => words.every((word) => `${topic.moduleTitle} ${topic.title}`.toLowerCase().includes(word));
  return [...found.filter(inTitle), ...found.filter((topic) => !inTitle(topic))];
};

// Shown on the first page: the questions HR asks most.
export const POPULAR = [
  ["Why can't I see an employee?", "employee-list"], ["How do I add a new employee?", "employee-add"], ["Why is my attendance import rejected?", "attendance-import"],
  ["Why am I asked about an Excel date?", "excel-dates"], ["Why can't I generate a payslip?", "payroll"], ["How do I resend a leave link?", "leave-links"],
  ["What if a salary confirmation is disputed?", "salary-confirmation"], ["Why is someone showing as archived?", "employee-archive"],
];
