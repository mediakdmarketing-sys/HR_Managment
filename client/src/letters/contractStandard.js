// The company's employment contract, taken from its own signed-format original. {words} in braces are
// filled from the contract form. Lines: "# " section, "## " heading, "### " underlined heading,
// "- " bullet, "o " sub-bullet, "1. " / "a. " numbered, anything else a paragraph. **bold**.
//
// Where the signed offer letter says otherwise (hours, pay day, salary, probation, leave, notice) the
// offer letter's terms are used. A part with `hold` is left out until HR confirms it still applies and
// includes it. A part with `check` is printed, and HR is asked to look at it.

export const CONTRACT_PARTS = [
  {
    id: "opening",
    text: `After a clear review of your application and your interview we would like to offer you the position of **{position}** here at **{company}**, Starting from **{startDate}**, and you will be subjected to the terms outlined below in this document.
## Introduction
This agreement (the “**AGREEMENT**”) is entitled in to **{agreementDate}** by and between
**{company}** (Employer)
AND
**{fullName} ({nationalId} National ID Card Number)** (Employee),
With an address of **{address}**.
Individually referred to as “**Party**” and collectively “the **Parties**”.
## Position & Duties
The Employee shall serve as a **{position}** and employee shall follow the following duties,
**POSITION RELATED DUTIES**
{duties}`,
  },
  {
    id: "conduct",
    text: `## Professional Conduct & Work Ethics
- **You are expected to strictly follow the company hierarchy by respecting and adhering to instructions given by Team Leaders, Supervisors, and Managers. Compliance with directives must be carried out without argument, delay, or refusal, as these instructions are in place to ensure smooth operations and collective success.**
- All assigned tasks, whether related to sales, marketing, or general operational efficiency, must be executed with a sense of responsibility and urgency. Each task, regardless of size, plays a vital role in supporting the company’s goals and maintaining overall productivity.
- **Punctuality, appropriate grooming, and adherence to the company’s dress code (if applicable) are mandatory.** Your appearance and timeliness reflect your professionalism and the company's image, especially when dealing with customers or external stakeholders.
- **Personal tasks must not interfere with your duties during working hours.** Additionally, the use of company resources such as phones, internet access, or office supplies for personal reasons is strictly prohibited. These resources are provided solely for professional use and must be treated with respect and accountability.
- Finally, you are expected to **maintain a positive and respectful workplace atmosphere. Gossip, negativity, or any form of unproductive behavior that undermines team morale or disrupts the customer experience will not be tolerated.** A collaborative, respectful, and focused work environment is essential for both individual and team success. Your **professionalism, attitude, and cooperation** are key to building a strong and effective workplace culture.
## Technical & Administrative Duties
- You are expected to **operate sales tools, email platforms, and CRM software with proficiency and accuracy**. Mastery of these tools is essential to effectively manage sales activities, track customer interactions, and support the overall sales process. Your ability to use these platforms efficiently will directly contribute to achieving company targets and maintaining a streamlined workflow.
- In the event of any **system bugs, order issues, or payment errors**, you must **promptly report these issues to the technical or IT department for immediate resolution**. Timely communication of such problems ensures minimal disruption to operations and maintains the integrity of the sales process.
- You will also be responsible for supporting the collection of **customer feedback forms, satisfaction surveys, and testimonials as required**. Gathering customer insights is vital for improving our products, services, and overall customer experience.
- It is important to note that **any issues or malfunctions related to your personal devices, including computers, phones, or other tools**, must be addressed by you directly. The **IT department will not be responsible for fixing personal device issues**. You are expected to troubleshoot and resolve such problems independently to avoid unnecessary delays or disruptions to your work.
## Team & Company Alignment
- You are expected to actively participate in **team meetings, training programs, and brainstorming sessions, contributing your insights, ideas, and feedback to drive collective success**. Your involvement in these activities is essential for fostering a collaborative environment and ensuring continuous improvement within your team and the company as a whole.
- Regularly sharing insights, challenges, or opportunities with your team or superiors is crucial. Open communication allows for the identification of areas for improvement, quick resolution of issues, and the ability to capitalize on new opportunities. Keeping your team informed helps everyone stay aligned with company goals and ensures everyone is working towards the same objectives.
- You are also expected to support company events, product launches, or promotional campaigns as requested. Your participation in these initiatives enhances brand visibility and contributes to the overall success of marketing efforts, ultimately driving business growth.
- Collaboration with other departments, such as marketing, accounting, logistics, and customer service, is essential for smooth operations and effective execution of company strategies. By working together with these teams, you help ensure a seamless customer experience and contribute to the overall efficiency and success of the company.
## Compliance & Integrity
- **You are required to ensure that all actions and activities are fully compliant with company policies, privacy regulations, and the company’s code of conduct. Adhering to these standards is essential to maintaining a professional, ethical, and lawful working environment. Each decision, interaction, and transaction should reflect the company’s values and ensure the integrity of our operations. Any form of dishonesty, manipulation of data, or misrepresentation of facts is strictly prohibited.** Integrity in all dealings, whether internal or external, is a non-negotiable aspect of your role. Any attempt to distort facts or engage in unethical practices will not be tolerated and may result in immediate disciplinary action.
- Furthermore, if you **observe any form of harassment, fraud, or unethical behavior within the team or the company, you are required to report it immediately to the appropriate channels**. This ensures that the company can take swift and necessary actions to address and resolve any issues, maintaining a safe and respectful work environment for everyone. Your commitment to upholding these standards is vital in preserving the company’s reputation and fostering a positive, respectful workplace culture.
- Disrespectful or rude behavior towards **colleagues, management, or anyone within the organization** is strictly prohibited. This includes, but is not limited to, dismissive attitudes, condescending remarks, or ignoring others' contributions. Such actions create a toxic work environment and undermine the collaborative spirit necessary for the company's success.
## Respect for All Team Members – Zero Tolerance for Disrespect
- We operate as **a team**, where every individual’s role is critical to achieving our shared goals. No one person is more important than another, and it is essential that everyone’s contributions are recognized and valued. Respect, professionalism, and open communication are the pillars that support our team dynamic.
- Any behavior that undermines the respect and trust within the team will result in an official warning. If such behavior persists, further disciplinary actions, including termination, may be taken. Your ability to work harmoniously and respectfully within a team is a crucial part of your role. Should you choose to act in a manner that disrupts this harmony, your continued employment will be reconsidered. It is your responsibility to contribute positively to the workplace culture and maintain a professional, respectful environment for all.
## General Responsibilities
1. **Punctuality and Attendance:** You are expected to be present and ready to work by **8:00 AM each working day**. Punctuality is essential to maintain a productive work environment and ensure that all tasks are completed on time. Any unapproved leave or tardiness will be treated as a violation of company policies. Consistently arriving late or taking unauthorized leave can lead to disciplinary action.
2. **Unapproved Leaves:** Taking leave without prior approval is unacceptable. If you require time off, it is your responsibility to submit a formal request in advance and wait for approval from your supervisor. Unapproved or unplanned leaves disrupt workflow and negatively impact team productivity, so such actions will be reviewed and could lead to warnings or further action if repeated.
3. **Communication:** Clear and timely communication is crucial for ensuring smooth operations. You must respond to emails, phone calls, and messages from colleagues, clients, and management within the stipulated response time. Failure to do so can lead to delays and misunderstandings that affect overall team performance. Effective communication fosters collaboration and ensures that all parties are informed and aligned.
**Completion of Tasks:** It is your responsibility to ensure that all assigned tasks are completed in a timely and thorough manner. Unfinished tasks must be reported to the appropriate parties and should be prioritized for completion. Delays or incomplete work can negatively affect team progress and hinder overall company success. If additional support or resources are needed to complete a task, you should communicate this promptly.`,
  },
  {
    id: "overtime",
    check: "Says employees stay beyond working hours to finish tasks. The offer letter sets 9 productive hours and says nothing about this.",
    text: `**GENERAL DUTIES APART FROM THE POSITION**
## Task Completion & Attendance Policy
All employees are expected to complete their assigned tasks within the given deadlines and **strictly adhere to the weekly work schedule**. If any tasks remain incomplete by the end of the working day, employees are required to stay beyond regular working hours to finish them.
Effective time management and maintaining high productivity levels are critical to ensuring a smooth workflow and the overall success of the company.`,
  },
  {
    id: "disruption",
    hold: "Unpaid time after 1 hour 30 minutes of disruption, half-day leave and “No Pay” rules are not in the payroll policy.",
    text: `In the event of any work disruption due to **technical issues, power outages, or severe weather conditions**, the following rules apply:
- **Compensation for Lost Time**
o In the event of a work disruption exceeding **one hour and thirty minutes** (1 hour 30 minutes) on any given day, any additional time lost beyond this period shall be considered **unpaid**.
- **Mitigating Disruptions**
o If you face technical issues, power outages, or severe weather conditions, you are expected to take steps to resolve or reduce the disruption.
o The company will **not provide compensation** for these disruptions.
- **Requesting Leave**
o If the issue continues or significantly impacts your workday, you must request **half-day leave** and immediately inform your **manager or team leader**.
- **Failure to Notify**
o If you do not inform your supervisor in time, your absence will be recorded as “**No Pay**”.`,
  },
  {
    id: "validity",
    text: `Your cooperation and commitment to maintaining professional standards are highly appreciated.
## Validity of this Agreement
This agreement shall remain valid for a period of **Two (2) years** from the employee’s date of appointment. The agreement may only be dissolved or canceled under the following circumstances:
a. **Termination of Employment** – Termination shall be subject to the terms and conditions outlined in the **Termination Clause** of this agreement.
b. **Employee Resignation** – Resignation shall be governed by the terms specified in the **Resignation Clause** of this document.
No other conditions shall result in the dissolution of this agreement. Furthermore, even in the event of **Termination or Resignation**, this agreement shall remain in effect **until the employee has officially handed over** all company assets, including but not limited to:
- Company logins and credentials
- Computers, devices, or any equipment issued by the company
Failure to comply with these handover requirements shall be considered a **Breach of Agreement**, and necessary legal or disciplinary actions may be taken.
## Probation & Performance Review
{probation}
## Company Culture and Work Ethics
### Company Culture
The Company’s culture is rooted in respect, professionalism, and collaboration, and it must be followed by all employees, including managers. Employees are expected to adhere to these cultural values while maintaining a productive, respectful, and positive work environment.
### Clothing Attire
- The Company maintains a **casual work attire policy**. Employees are expected to dress in a manner that is comfortable, casual, and appropriate for video calls.
- Employees should wear **casual attire** that is suitable for being on camera during meetings or calls. The attire should be comfortable but should not reveal any inappropriate or private parts of the body.
- Clothing such as **t-shirts, blouses, shirts, and casual pants** is acceptable. However, clothing that may be seen as inappropriate or revealing, such as **underwear, sleepwear,** or **very short clothing**, should be avoided.
- The goal is to maintain a **comfortable** yet **professional appearance**, particularly during video meetings or team calls.`,
  },
  {
    id: "camera",
    check: "Requires the camera on throughout working hours. Confirm this still applies.",
    text: `### On-Camera Requirement
All employees are required to remain **on camera via Zoom** throughout official working hours, excluding designated break times.
Being present and visible on camera during working hours will be **considered as active working hours** and is essential for accountability, collaboration, and productivity monitoring in a remote work environment. Failure to comply with this requirement without prior approval may result in disciplinary action or impact performance evaluations.
The following guidelines must be strictly followed:
- The camera frame must clearly show the **employee’s full face** at all times.
- Employees should maintain a **professional and comfortable posture**, appropriate for attending a meeting.
- **Proper lighting** is essential so that the face is clearly visible on camera.
This policy helps ensure accountability, engagement, and smooth communication during work hours.`,
  },
  {
    id: "invigilator",
    hold: "Work Invigilator screen, audio and screenshot monitoring: confirm the tool is still used, and take legal advice on audio recording.",
    text: `### Time & Screen Monitoring
To ensure **productivity, accountability**, and **compliance** with company policies, the Employee’s work-related computer activity will be monitored using **Work Invigilator** or other approved screen-tracking software.
## Monitoring Requirements
- The Employee must ensure that **Work Invigilator is installed, active, and running during all working hours**.
- Monitoring is active during **work sessions**, excluding approved **break times**, to maintain a professional and focused work environment, similar to a physical office setting.
## Scope of Monitoring
The **Work Invigilator system** may:
- Record **screen activity** during working hours (excluding breaks).
- **Record microphone/audio during working hours at random intervals** to ensure that no personal, non-work-related, or unauthorized conversations occur during duty hours.
- Employees **must not mute or disable their microphone** during working hours, except during officially approved breaks. This requirement ensures the effectiveness and integrity of the audio monitoring process.
- Capture **random screenshots** of the Employee’s screen during work hours to verify active work and focus on assigned tasks.
These checks are implemented to support a **professional and distraction-free work environment**.
## Employee Acknowledgment
- By continuing to use this system, employees are considered to be **aware of** and **agree to** such monitoring as part of their professional responsibilities within the company.
## Prohibited Actions
- **Tampering with, disabling, or interfering** with the monitoring software in any way is **strictly prohibited** and may result in **disciplinary action**.
- All employees are required to **punch in and out daily** using the Work Invigilator app. This data will be used to mark **official attendance**. If you **forget to punch in or out**, the time will not be recorded, and the **company will not be held responsible** for any discrepancies or payroll issues.
- When taking a break, the Employee must click **“Take Break”** in the Work Invigilator app, and **“End Break”** upon returning. Monitoring is **automatically paused** during break periods.`,
  },
  {
    id: "hours",
    text: `### Working Hours, Attendance & Break Time
- The Employee is required to work from **{workHours}**, following **New York, NY, USA** working hours.
- The working day includes a **1 hour lunch break**, leaving **9 productive hours**.
- The Employee shall work **{workDays}** within the specified working hours.
- **The use of personal mobile phones during working hours is strictly prohibited, except during designated breaks or in cases of emergency, with prior approval from the supervisor or manager.**`,
  },
  {
    id: "breakRules",
    hold: "Splits the break into 30 and two 15 minutes and forbids one continuous hour. The offer letter gives a 1 hour lunch break.",
    text: `## Breaks:
- Employees are entitled to **1 hour of break time** during working hours, which must be utilized as follows:
o 30 minutes – Meal/Dinner Break
o Two 15-minute short breaks
- Break time **must not be taken as a continuous one-hour break**, as doing so may negatively impact teamwork and overall productivity. Total break time should not exceed one hour per day.
- If break time exceeds the limit due to an urgent reason, kindly cover the extra time the same day or the following day.`,
  },
  {
    id: "noPayNotes",
    hold: "Automatic half-day after 1 hour 30 minutes of breaks, and full day “No Pay” for idle time, are not in the payroll policy.",
    text: `### Important Notes:
- Taking more than **1 hour and 30 minutes** of total break time will result in **automatic marking as a half-day**.
- Accumulating **3 to 4 instances of excessive idle time** may result in a **full-day marked as No Pay**.`,
  },
  {
    id: "devices",
    check: "Mentions monitoring software on company-approved devices.",
    text: `## Device Usage Policy:
- The use of second laptops, external monitors, or any additional personal computing devices during work hours is **not permitted** unless explicitly approved **in writing** by the IT Department or Management.
- All work must be conducted on company-approved devices with monitoring software installed and operational.
This policy is in place to maintain transparency and support a productive and efficient work environment.`,
  },
  {
    id: "privacy",
    text: `### Compliance with Global Privacy & Monitoring Laws
- The Employee acknowledges and agrees to **lawful workplace monitoring**, in compliance with **U.S. labor laws**, **GDPR** (for EU employees), and other applicable data protection regulations.
- The Company ensures that monitoring is conducted strictly for **productivity tracking** and **security purposes**, without infringing on personal privacy beyond working hours.
- The Employee understands and agrees that monitoring tools may track work-related activities but will not monitor personal activities unless it is within the scope of company-approved tools and for legitimate business reasons.
Non-compliance with the above requirements may lead to **disciplinary action**, up to and including **termination of employment**. This applies to all employees, including managers, to ensure the integrity and success of the company's operations.
## Lawful Workplace Monitoring
The Employee understands and agrees that the Company may monitor certain work activities, including but not limited to screen time, email usage, and other work-related activities, during business hours. This monitoring will be conducted in accordance with applicable laws and for business purposes such as ensuring productivity, security, and compliance with company policies. The Employee agrees to cooperate with monitoring systems and tools during **working hours**.
The Company will ensure that all monitoring complies with relevant data protection laws, and that any data collected will be handled securely and in accordance with privacy regulations.
# Salary and Increments
## Salary
{salary}
All payments will be made via bank transfer on the **{paymentDay} of each month.**
## Payment Method
The salary will be paid via **Bank transfer** to the account designated by the Employee.
## Salary Reviews and Increments
The Employee's salary may be reviewed periodically by the Company, typically on yearly basis or as deemed necessary by the employer. The salary review will be based on factors such as:
a. The Employee’s performance and achievements.
b. The Company’s financial position.
c. Changes in the Employee’s role or responsibilities.
d. Alignment with the Company’s culture, which emphasizes performance, initiative, collaboration, professionalism, and a commitment to growth.
## Bonus and Incentives
The Employee may be eligible for additional **performance bonuses** or **incentives**, subject to the Company’s policies, targets, and performance evaluation criteria. These bonuses and incentives are discretionary and are not guaranteed unless otherwise stated in a separate agreement or contract.`,
  },
  {
    id: "deductions",
    check: "Allows salary deductions for lack of skills or performance. Payroll does not apply these; take legal advice.",
    text: `## Deductions
The Company reserves the right to make deductions from the Employee’s salary for taxes, benefits, and any other legally required or mutually agreed-upon deductions. Additionally, deductions may be applied in cases of consistent lack of skills, poor work ethics, failure to meet performance expectations, or non-compliance with company policies.
Any salary increments or Deductions will be decided at the sole discretion of the Company and will be communicated to the Employee in writing.`,
  },
  {
    id: "confidentiality",
    text: `# Confidentiality
## Confidential Information
The Employee acknowledges that during the course of their employment, they may have access to **confidential and proprietary information** belonging to the Company, including but not limited to:
- Business strategies, plans, and financial information
- Client and customer data
- Trade secrets and intellectual property
- Software, codes, and technical documentation
- Marketing strategies and operational procedures
- Any other information designated as confidential by the Company
## Non-Disclosure Obligation
- The Employee agrees to **keep all confidential information strictly confidential** and not disclose, share, or use such information for any purpose other than their assigned duties within the Company.
- The Employee shall not copy, distribute, or share any confidential data with **unauthorized persons, third parties, or competitors** during or after their employment.
## Protection of Company Assets
- Any documents, files, login credentials, or devices provided by the Company shall be used **solely for work purposes** and must be returned immediately upon termination or resignation.
- The Employee must take all necessary steps to **prevent unauthorized access** to Company information, including safeguarding passwords and devices.
## Survival of Confidentiality Obligations
The obligations under this Confidentiality Clause **shall remain in effect even after the termination or resignation** of the Employee.
1. The Employee acknowledges that **violating this clause may result in legal action** and financial penalties as per applicable laws.
## Confidentiality, Non-Solicitation, and Misuse of Company Information
The Employee agrees that all company information, including but not limited to confidential information, trade secrets, customer data, business strategies, pricing, marketing materials, and proprietary content (“Company Information”), is the exclusive property of the Company.
**The Employee shall not, during or after the term of employment:**
2. Use, disclose, publish, copy, or distribute any Company Information for personal benefit or for the benefit of any third party;
3. Use Company Information on any personal website, social media platform, portfolio, or any other external platform without prior written consent of the Company; Directly or indirectly solicit, divert, influence, or attempt to lead the Company’s customers, clients, or business partners to any other business, whether for personal gain or for the benefit of another entity;
4. Establish, operate, or participate in any separate business or company that uses or relies on the Company’s staff, data, confidential information, resources, or assets, whether during the course of employment or after termination, without the prior written consent of the Company.
**Any violation of this clause shall constitute a serious misconduct and punishable offense, and may result in immediate termination of employment, legal action, financial penalties, and claims for damages, injunctive relief, and any other remedies available under applicable law.**
## Breach of Confidentiality
- Any breach of confidentiality may lead to **immediate termination of employment**, legal proceedings, and financial liability for any damages caused to the Company.
# Intellectual Property
## Ownership of Work
Any work, invention, discovery, design, code, content, or intellectual property ("Work Product") created, developed, or contributed to by the Employee during their employment—whether individually or as part of a team—shall be the sole and exclusive property of the Company.
This applies to all work produced within the scope of employment, using company resources, or during company time, including but not limited to:
- Software, applications, and code
- Designs, graphics, and creative assets
- Written content, marketing materials, and strategies
- Business processes, systems, and innovations
- Any other work related to the Company’s business
## Assignment of Rights
- The Employee **irrevocably assigns all rights, titles, and interests** in any Work Product to the Company, including copyrights, patents, trademarks, trade secrets, and any other intellectual property rights.
- The Employee waives any **moral rights** or claims over such Work Product and agrees to execute any documents necessary to confirm the Company’s ownership if requested.
## Use of Company Property
The Employee may not use company intellectual property, including **trade secrets, software, documents, and business models**, for personal gain, external projects, or any purpose outside their employment duties.
- Any unauthorized use, distribution, or replication of Company intellectual property **is strictly prohibited** and may result in legal action.
## Post-Employment Restrictions
- The Employee **may not use, claim ownership of, or disclose any Work Product** developed during their employment, even after resignation or termination.
- Any work or material created while employed **must be returned** to the Company upon the end of the employment period.
## Breach of Clause
- Any violation of this clause may result in **legal action**, financial penalties, and immediate termination of employment. The Company reserves the right to seek damages for any unauthorized use or disclosure of its intellectual property.
# Employee Warnings and Disciplinary Actions
To maintain a professional and productive work environment, the Company enforces a structured disciplinary process. Employees are expected to comply with Company policies, work ethics, and performance expectations. Failure to do so may result in disciplinary action, as outlined below:
## Types of Offenses
The following behaviors may lead to disciplinary action:
**Minor Offenses**
- Failure to meet deadlines or poor performance.
- Repeated tardiness or absenteeism without prior notice.
- Failure to adhere to communication protocols (e.g., missing Zoom meetings, not responding to emails).
- Inappropriate workplace behavior, including unprofessional conduct.
- Minor breaches of confidentiality or security policies.
- Violation of workplace monitoring rules (e.g., avoiding Zoom presence)
**Serious Offenses**
- Repeated failure to improve after receiving prior warnings.
- Intentional non-compliance with Company policies.
- Insubordination or refusal to follow management instructions.
- Unauthorized sharing of confidential company information.
- Sabotaging (Server Sabotaging, Website Sabotaging, or any other sabotaging)
**Severe Offenses**
- Fraud, theft, or misrepresentation. Harassment, discrimination, or any form of workplace misconduct.
- Gross negligence or actions that result in serious financial or reputational damage to the Company.
- Unauthorized access, distribution, or misuse of Company intellectual property.
- Engaging in activities that directly compete with the Company’s business interests.
## Disciplinary Process
The Company follows a **three-stage disciplinary process**, except in cases of severe offenses, which may lead to **immediate termination**.
**First Warning (Verbal or Written)**
- Issued for minor offenses.
- Employee is given a chance to correct behavior.
- Documented in the employee’s record.
**Final Warning (Formal Written Notice)**
- Given if the Employee fails to improve after the first warning.
- Specifies consequences of continued non-compliance.
May include temporary suspension without pay. The Company reserves the right to terminate the Employee’s employment under the following conditions:
**Termination for Cause** – The Company may terminate the Employee’s employment immediately, without prior notice or compensation, for any of the following reasons:
- **Breach of contract** or violation of Company policies.
- **Misconduct, fraud, or dishonesty** that affects the Company’s reputation or operations.
- **Negligence, poor performance, or failure to meet job expectations** despite prior warnings.
- **Unauthorized disclosure of confidential information or intellectual property.**
- **Repeated non-compliance** with assigned duties, attendance policies, or workplace monitoring rules.
- **Violation of legal or regulatory requirements** applicable to the Company.
**Termination Without Cause** – If the Company terminates the Employee **without cause**, the Employee will be provided a **{noticePeriod} notice period** or compensation in lieu of notice, as per applicable laws.
**Final Clearance** – Upon termination, the Employee must:
- Return all Company property, including **devices, login credentials, and documents**.
- Ensure the completion of any **pending handovers, reports, or assigned work**.
- Sign a **Final Exit Clearance Form** confirming the return of all Company assets.
# Resignation of Employment
**Notice Period** – The Employee must provide **{noticePeriod} written resignation notice** to allow a proper handover of duties.
**Handover and Exit Requirements** – The Employee must:
- Complete all **pending tasks and assignments** before the last working day.
- Return all **Company-owned materials, including logins, software access, and devices**.
- Conduct a **proper knowledge transfer** if required. (Written)`,
  },
  {
    id: "resignationPenalty",
    check: "Deducts a full month’s salary for incomplete notice or handover. Take legal advice before using it.",
    text: `**Salary Deductions for Non-Compliance** – If the Employee fails to fulfill the resignation requirements, including:
- Not completing the full **notice period**.
- Not completing **handover procedures**.
- Failing to return **Company property**.
The Company reserves the right to **deduct the Employee’s full month’s salary** to cover any damages, disruptions, or losses incurred due to non-compliance.
**Immediate Resignation or Absconding Without Notice – If the Employee resigns or leaves the Company without serving the required {noticePeriod} notice period, they will be liable to compensate the Company with an amount equivalent to one month’s gross salary. This amount may be recovered by deduction from any dues or through legal means if necessary.**`,
  },
  {
    id: "indemnity",
    text: `**Non-Compete & Confidentiality Compliance** – Even after resignation, the Employee remains bound by the Company’s **Confidentiality and Intellectual Property clauses**, and must not disclose or use Company information for personal or external benefit.
Failure to comply with these terms may result in **legal action, financial penalties, and permanent employment restrictions** within the industry.
# Indemnity
**Employee Indemnification** The Employee agrees to indemnify and hold harmless the Company, its officers, directors, employees, and agents from and against any and all claims, liabilities, damages, losses, costs, and expenses, including legal fees, arising from:
- Any **negligence**, misconduct, or **violation of Company policies** by the Employee during their employment.
- The Employee’s **failure to comply with applicable laws**, including but not limited to **data protection, intellectual property rights, and workplace regulations**.
- Any **misrepresentation** made by the Employee in the course of their duties.
**Breach of confidentiality** or unauthorized disclosure of Company information or intellectual property.
## Company Indemnification
The Company agrees to indemnify and hold harmless the Employee against any claims, damages, or legal liabilities arising from:
- Actions taken **within the scope of the Employee’s employment** and in accordance with Company policies.
- **Wrongful termination**, violation of labor laws, or failure to adhere to the terms of this Agreement by the Company.
## Limitations
- The indemnification obligation does not apply in cases where the Employee’s actions were the result of **fraud, willful misconduct**, or **gross negligence**.
- The Company’s indemnification obligation is subject to the **applicable laws** governing the jurisdiction in which the Employee is employed.
## Legal Costs
- In the event the Employee faces legal action due to the performance of their duties, the Company will cover **reasonable legal costs** incurred by the Employee, provided such costs do not arise from actions that are a result of the Employee’s **negligence, misconduct, or breach of this Agreement**.
- Any indemnity provided by the Company will be contingent upon the Employee’s **full cooperation** in any legal matters.
# Limitation of Liability
## Company’s Limitation of Liability
The Company shall not be held liable for any **indirect, incidental, consequential, or special damages**, including but not limited to **loss of profits, business interruption, data loss, or reputational harm**, arising from the Employee’s employment or termination, except in cases of **gross negligence or willful misconduct** by the Company. The Company’s total liability for any claims arising out of this Agreement shall be limited to **one month’s salary** of the Employee at the time the claim arises, unless otherwise required by law.
## Employee’s Limitation of Liability
The Employee shall not be held personally liable for any losses incurred by the Company while performing their duties **in good faith and within the scope of their employment**, except in cases of:
- Intentional misconduct, fraud, or gross negligence.
- Unauthorized disclosure of confidential information or intellectual property.
Damage or misuse of company assets and equipment.
## Exceptions to Liability Limitation
The limitations of liability shall not apply in cases of:
- Breach of confidentiality or intellectual property clauses.
- Employee fraud, dishonesty, or intentional harm to the Company.
- Violation of legal or regulatory obligations leading to fines or penalties.
## Exclusivity of Employment
- The Employee is expected to devote their full time, attention, and efforts to the duties assigned by the Company.
- **Engaging in any other employment, freelance work, business activity, or paid project—whether during office hours, daytime, or outside of office hours—is strictly prohibited**, unless prior written permission is obtained from the Company.
- This includes, but is not limited to, remote work, part-time roles, consulting, or any other income-generating activity.
- **If the Employee is found to be involved in any such unauthorized activity at any time during their employment, it will result in immediate termination without notice.**
## Third-Party Claims
- The Company shall not be responsible for any **third-party claims** made against the Employee unless the claim arises **directly from Company directives** or **work-related activities** performed within the Employee’s duties.
- The Employee agrees to indemnify the Company against any third-party claims arising due to the Employee’s **misconduct, negligence, or violation of policies**.
# Force Majeure
Neither party shall be held liable for any failure or delay in performance due to events beyond their reasonable control, including **natural disasters, pandemics, cyberattacks, government regulations, or any other force majeure event**.
# Leave Policy
{leavePolicy}
Employees must **request approval** in advance for any additional leave days.
**Frequent or unauthorized leave**, excessive absenteeism, or misuse of leave entitlements may result in **disciplinary action**, including but not limited to:
- Verbal or written warnings
- Suspension
- Termination of employment
## Entire Agreement Clause
This Agreement constitutes the **entire agreement** between the Company and the Employee concerning the terms of employment. It **supersedes and replaces** any prior agreements, understandings, communications, or representations, whether written or oral, related to the Employee’s role, responsibilities, compensation, and any other terms of employment.
No modification, amendment, or waiver of any provision of this Agreement shall be valid unless it is in **writing and signed** by both the Company and the Employee.
If any provision of this Agreement is found to be **invalid or unenforceable** under applicable law, the remaining provisions shall remain in full force and effect.
Both parties acknowledge that they have read, understood, and agreed to the terms of this Agreement and that they **enter into it voluntarily** without any reliance on outside representations or promises not explicitly stated herein.`,
  },
];

export const REFEREE_FIELDS = [["Name", "Name"], ["Position", "Position"], ["Company", "Company"], ["Relation", "Relationship to Employee"], ["Email", "Email"], ["Phone", "Phone"]];

const includedOf = (letter) => String(letter.includedClauses || "").split(",").filter(Boolean);

/** The parts this contract prints: everything except held parts HR has not included. */
export const contractParts = (letter) => CONTRACT_PARTS.filter((part) => !part.hold || includedOf(letter).includes(part.id));

export const toggleClause = (letter, id) => {
  const chosen = includedOf(letter);
  return (chosen.includes(id) ? chosen.filter((item) => item !== id) : [...chosen, id]).join(",");
};

/** One part's lines, filled in. A value that is missing prints as a blank line to write on. */
export const contractLines = (part, values) => part.text
  .replace(/\{(\w+)\}/g, (match, key) => (key in values ? String(values[key] || "____________") : match))
  .split("\n")
  .map((line) => line.trim())
  .filter(Boolean)
  .map((line) => {
    const heading = /^(#{1,3}) (.*)$/.exec(line);
    if (heading) return { kind: `h${heading[1].length}`, text: heading[2] };
    const bullet = /^([-o]) (.*)$/.exec(line);
    if (bullet) return { kind: bullet[1] === "-" ? "bullet" : "sub", text: bullet[2] };
    const numbered = /^(\d+\.|[a-d]\.) (.*)$/.exec(line);
    if (numbered) return { kind: "numbered", marker: numbered[1], text: numbered[2] };
    return { kind: "p", text: line };
  });

// "**bold** and plain" as pieces.
export const boldPieces = (text) => text.split("**").map((piece, index) => ({ text: piece, bold: index % 2 === 1 })).filter((piece) => piece.text);
