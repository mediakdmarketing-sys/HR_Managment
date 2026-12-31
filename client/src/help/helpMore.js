// Further buttons and tasks for the topics in helpContent.js, added to them by topic id.
export const MORE = {
  "introduction": {
    buttons: [["Set up authenticator app", "Starts two-step sign-in when your account asks for it."], ["Save password", "Saves your own password the first time you sign in."], ["Send reset link", "On “Forgot Password?”: emails a link to choose a new password."], ["Yes, log out", "Confirms that you want to sign out."]],
  },
  "profile": { buttons: [["Upload photo / Change photo", "Sets your own picture."], ["Remove photo", "Takes your picture away."]] },
  "candidates": {
    steps: [{ title: "Add many candidates at once", items: ["Press “Import candidates”.", "Choose several CV files, or one Excel or CSV list.", "Check and correct every row.", "Press the import button."], result: "The candidates are added. No email is sent to anyone." }],
    buttons: [["Analyse now / Retry Analysis","Runs the computer comparison of the CV."],["Create application for","Links the person to a job."],["Mark reviewed, keep unassigned","You checked them and there is no job yet."], ["Import candidates", "Adds many people from CV files or a spreadsheet."], ["Save profile", "Saves changes after “Edit profile”."], ["Save verified name", "Keeps the name you checked against the CV."], ["Download CV", "Saves the CV file."], ["Save HR review", "Saves your decision and notes."], ["Run AI review for this job", "A computer comparison of the CV with this job."], ["Send acknowledgement", "Emails the candidate that you received the application."], ["Restore from archive / Undo rejection", "Brings a person back into the list."], ["Record consent / Withdraw consent", "Whether the person agreed to WhatsApp messages. Record it only when they really agreed."]],
    rules: ["When a CV is attached on “Add candidate”, the form is filled from the CV. Check every value before saving."],
  },
  "applications": { buttons: [["Send Interview Email", "Writes the interview email to the people you chose."], ["Send WhatsApp", "Messages people who gave WhatsApp consent."]] },
  "assessments": {
    steps: [{ title: "Use a ready-made question sheet", items: ["Open the “Questionnaires” tab.", "Open “Ready-made questionnaires” at the bottom.", "Official sheets are added already published. Suggested sheets are added as drafts.", "Open a draft, check every question, then press “Publish”."], result: "Publishing alone sends nothing to anyone." },
      { title: "Send links with the acknowledgement", items: ["Open the “Email settings” tab.", "Tick “Include the assessment link in the acknowledgement email”.", "Press “Save settings”."], result: "New acknowledgements carry the link for the job's published sheet. This emails real people." }],
    buttons: [["Open and edit", "Change a question sheet."], ["Save draft", "Keeps your changes without publishing."], ["Publish", "Makes the sheet ready to send."], ["Unpublish", "Stops it being sent. Sheets already sent are not changed."], ["Switch on", "Brings an unpublished sheet back."], ["Delete", "Removes a sheet that was never published."], ["Assign questionnaire", "Gives one person a sheet."], ["Email the link / Send again", "Emails the private link to the candidate."], ["Copy a link", "Copies a link to send yourself."], ["Allow another attempt", "Lets them answer again."], ["Cancel assessment", "Stops the links already sent. Answers already given are kept."]],
  },
  "schedule-interview": { buttons: [["Approve interview", "In review mode: books the proposed time and sends the invitation."], ["Schedule again / Reschedule automatically", "Moves to another free time."], ["Retry invitation", "Sends a failed invitation again."], ["Cancel interview", "Frees the time. The candidate is not emailed by this."]] },
  "all-interviews": { buttons: [["Resend updated invitation","Sends the new time after a change."], ["Send invitation / Resend invitation", "Emails the interview details."], ["Mark completed", "The interview happened."], ["Mark no-show", "The candidate did not come."], ["Cancel interview", "Calls it off."]] },
  "inbox": { buttons: [["Link to job / Link to candidate", "Puts an email under the right job or person."], ["Send reply", "Sends your answer."], ["Mark unread", "Marks it to read again."], ["Move to Trash", "Removes it from the inbox. It can be restored."]] },
  "mailboxes": { buttons: [["Add account", "Adds another email address."], ["Save account", "Saves it."], ["Connect Microsoft 365", "For Microsoft addresses: sign in as that address. No password is stored."], ["Use this account", "Automatic recruitment email is sent from it."], ["Sync Now", "Looks for new email now."]] },
  "bulk-send": { buttons: [["Select all shown", "Ticks everyone in the current list."], ["Run test campaign", "Tries it without sending to candidates."], ["Continue to confirmation", "Shows who will receive it."], ["Send campaign", "Sends the email to real people."]] },
  "send-history": { buttons: [["Retry failed deliveries", "Sends again only to those that failed."]] },
  "email-templates": {
    steps: [{ title: "Questions sent with the acknowledgement", items: ["Find the department-wise questions section.", "Write the common message and each department's questions.", "Press “Preview message”, then save."], result: "A department without a finished list gets no acknowledgement until one is marked ready." }],
    buttons: [["Save question list", "Saves one department's questions."], ["Save common message", "Saves the text used for all departments."], ["Discard changes", "Forgets what you have not saved."], ["Save contact details", "Saves the contact details used in emails."]],
  },
  "chats": { buttons: [["Save internal note", "Keeps a note for HR. The candidate does not see it."]] },
  "employee-list": { buttons: [["Stop after current employee","Stops a group delete once the person in progress is done."],["Retry failed or not processed","Tries again only for those not deleted."], ["Delete selected", "Tick several people, then delete them together. You confirm with your password."], ["Clear selection", "Unticks everyone."]] },
  "employee-add": { buttons: [["Retry photo upload", "Tries the photo again if only the photo failed."]] },
  "employee-import": { buttons: [["Download Excel template", "The sheet with the right column names."], ["Preview pasted data", "Checks rows you pasted."], ["All are correct as Excel shows them", "Keeps every asked date as it is."], ["All have day and month the other way", "Swaps every asked date."]] },
  "employee-profile": {
    buttons: [["Unlock to edit", "Asks your password before changing the bank account number."], ["View Doc", "Opens an identity document."], ["Save photo / Remove photo", "Changes the employee's picture."], ["New Report / Upload link", "Adds a monthly work report, or makes a link for the employee to send one."], ["Submit for Review", "Sends a report you added to be reviewed."], ["Reopen for correction", "Lets a reviewed report be corrected."]],
  },
  "employee-archive": { buttons: [["Archive instead", "Keeps every record. It can be undone."], ["Delete selected data", "You choose exactly what to remove."], ["Delete all eligible data", "Removes photo, personnel documents and notifications, and switches off sign-in."]] },
  "attendance-daily": {
    steps: [{ title: "Add a company holiday", items: ["Open “Company holidays” below the attendance table.", "Choose the date and give it a name.", "Press “Add holiday”."], result: "The day is paid to employees who have completed 3 months, like the fixed holidays. Payrolls already paid do not change; unpaid saved ones must be saved again." }],
    buttons: [["Record decision", "Saves what really happened when a record has a conflict."], ["Apply Changes to Other Dates", "Copies your change to other days you pick."], ["Review changes", "Shows old and new values before saving."], ["Add holiday", "Adds a paid company holiday."], ["Remove", "Takes a company holiday away, after you confirm."]],
    rules: ["A day marked “WorkBuddy” came from WorkBuddy. “HR adjusted” means HRMS keeps your values, and what WorkBuddy sent stays visible when you open the day."],
  },
  "attendance-monthly": { buttons: [["Add Attendance Manually", "Adds a day that has no record."]] },
  "leave-requests": { rules: ["When an employee sends a request from their leave page, every active HR gets a notification.", "Leave marked “WorkBuddy” was approved there. “Company Vacation” counts as the paid holidays of the company policy; every other WorkBuddy leave is unpaid."] },
  "leave-links": {
    steps: [{ title: "Send links to new employees", items: ["After you add or import employees, a card appears in the corner.", "Press “Create and send” and check the names.", "Confirm. Or press “Later”."], result: "Each person who may use the leave page gets their link by email. Nothing is sent until you confirm." }],
    rules: ["A link does not expire by date. It stops when you revoke it, or when the person is inactive, archived or past their last working day."],
  },
  "salary-terms": {
    buttons: [["Confirm salary","Makes the entry count for payroll."],["Prepare a candidate salary from the document","Starts an entry from a registered document. It is not used until confirmed."],["Read this document again","Reads the offer letter once more."],["Record resolution","Saves how a difference between documents was settled."], ["Confirm again", "Re-checks a disputed salary."], ["Withdraw", "Takes back a salary entry, with a reason."], ["Register a document", "Records what a signed document states."], ["Supersede", "Marks a document as replaced by a newer one."], ["Fill salary form", "Copies values read from the offer letter. Compare them with the letter."], ["Save rate", "Saves the Full Day Rate."]],
  },
  "payroll": {
    buttons: [["Use attendance counts","Goes back to the day counts from attendance."], ["Record stage 1 / 2","When leave and attendance disagree: first say whether the attendance is genuine, then what the day finally was."], ["Use attendance hours", "Goes back to the hours from attendance."], ["Add correction", "Adds or takes away an amount, with a reason."], ["Mark Paid", "Records a payment you already made at the bank."], ["Show only these", "Lists the payrolls that need review."], ["WhatsApp", "Shares with the employee on WhatsApp."]],
    rules: ["“Check readiness” lists working days with no attendance. They count as unpaid, so check them before saving.", "“Earned so far” is the part of the salary for working days up to today. It is an estimate, not a payment."],
  },
  "salary-confirmation": { buttons: [["Cancel request", "Stops a statement you sent."]] },
  "letters": { buttons: [["Move to Contract Renewals / Move to original contracts", "Puts a contract in the right list."], ["Add image / Make default", "Adds a logo or signature and uses it from now on."], ["Open as issued", "Shows a letter as it was when made."]] },
  "contracts": { buttons: [["Use the company’s full agreement", "Fills in the standard contract wording."]] },
  "notifications": { faq: [["Where do leave requests show?", "You get a “Leave request to review” notification. Press it to open Leave Management."]] },
  "settings-security": {
    steps: [{ title: "Give someone HR access", items: ["Under “HR access” type their name and company email.", "Tick what they may do, or “Full access”.", "Press “Give access” and type your password if asked."], result: "They get an email to set their password." }],
    buttons: [["Give access", "Adds an HR user."], ["Remove", "Signs them out and stops them signing in."]],
  },
  "settings-departments": { buttons: [["Save name", "Saves a renamed department."]] },
  "settings-interview": { buttons: [["Add date", "Adds a holiday when no interview is booked."]] },
  "work-reports": { buttons: [["Upload corrected PDF","Replaces the report file."],["Edit Report","Changes a report you added."],["Delete Draft","Removes a report that was not submitted."],["Confirm Review","Saves your decision."]] },
  "settings-ai": { buttons: [["Test connection","Checks that the service answers."]] },
};
