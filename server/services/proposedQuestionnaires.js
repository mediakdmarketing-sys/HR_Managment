// Draft screening questionnaires for the job positions that the four official questionnaires
// (Developer, SEO Executive, Video Editor, CSR) do not cover. One questionnaire per position,
// written from that job's own posting (its responsibilities, tools and requirements), so no two
// are the same. They are PROPOSALS: nothing is written until HR presses "Add as drafts", they are
// added as DRAFTS (never published or sent), and HR edits every question in the editor first.
//
// They carry no marks and no pass mark: HR reads the answers; nothing is decided automatically.
// "review" lists what HR should confirm. Where a posting does not say enough, the draft says which
// assumption it rests on instead of inventing responsibilities.

const ask = (type, text, extra = {}) => ({ type, text, required: true, ...extra });
const short = (text) => ask("short", text);
const long = (text, extra) => ask("long", text, extra);
const yes = (text) => ask("yesno", text);
const links = (text, required = false) => ask("url", text, { required });
const when = (text) => ask("date", text);

const SCHEDULE = "The posted schedule is remote, 5:30 PM to 2:30 AM Sri Lanka time (SLT), Monday to Saturday. Are you comfortable working this schedule from home?";
const AVAILABLE = "If selected, when would you be available to start?";

export const PROPOSED_QUESTIONNAIRES = [
  {
    key: "digital-marketing-manager",
    title: "Digital Marketing Manager / Team Lead",
    department: "SEO",
    review: [
      "Department: the department list has no Marketing department. SEO is proposed because the role leads SEO, ads, social and content; Social Media is the other candidate. Please choose.",
    ],
    questions: [
      short("How many years of digital marketing experience do you have, and how many of those years did you lead a team?"),
      yes("Have you led a remote digital marketing team for at least one year? If yes, give the team size and the roles you managed in the details."),
      long("Which channels have you personally planned and run (Local SEO, Google Ads, Meta Ads, social media, content)? For each one, say what you owned and the result you achieved."),
      yes("Have you managed a campaign budget yourself on Google Ads or Meta Ads? If yes, state the typical monthly budget in the details."),
      long("Describe how you set growth targets and a monthly budget for a multi-channel campaign, and which figures you track to judge return on investment."),
      yes("Are you proficient in Google Analytics 4 and Google Tag Manager (events, conversions, tags)?"),
      yes("Have you tracked leads or built reports in GoHighLevel (GHL) or another CRM, including conversion tracking?"),
      long("Scenario: for a local service business, leads from paid ads fall by 30% in one month while spend stays the same. Walk us through how you would find the cause and what you would do first."),
      long("Tell us how you coach and review the work of marketing specialists (SEO, social, content). Give one example of improving someone's results."),
      links("Please share case studies, reports or campaigns you have led, if you can."),
      yes(SCHEDULE),
      when(AVAILABLE),
    ],
  },
  {
    key: "associate-software-engineer",
    title: "Associate Software Engineer",
    department: "Web Development",
    review: [
      "The posting gives no work schedule, so no schedule question is included. Add one if the shift is fixed.",
    ],
    questions: [
      short("How much professional or internship experience do you have in software development? Fresh graduates may answer \"none\" and describe their projects below."),
      short("What is your highest qualification, and in which field?"),
      long("Which of Java, JavaScript, Python, PHP and C# have you used, and which are you strongest in? Describe something you built with it."),
      yes("Can you explain object-oriented programming (classes, inheritance, encapsulation, polymorphism), and have you used it in code you wrote?"),
      yes("Have you written SQL queries (joins, filtering, grouping) against a relational database?"),
      yes("Do you have working knowledge of HTML, CSS and JavaScript for building web pages?"),
      yes("Do you use Git (commits, branches, pull requests) for your work?"),
      long("Describe a bug that took you a long time to find. How did you find it and fix it?"),
      long("Describe a project (academic, internship or personal) that you built or contributed to: your part in it and the technologies used."),
      long("If you were assigned a technology you have never used, how would you get productive with it? Give an example from your own experience."),
      links("Please share your GitHub profile or links to your projects, if you have them."),
      when(AVAILABLE),
    ],
  },
  {
    key: "ui-ux-web-designer",
    title: "UI/UX & Web Designer",
    department: "Web Development",
    review: [
      "Department: the role works with WordPress and GoHighLevel developers. Web Development is proposed; confirm it is not a different team.",
    ],
    questions: [
      short("How many years of experience do you have in UI/UX and web design?"),
      long("Which of Figma, Adobe XD, Photoshop and Illustrator do you use, and what do you use each one for?"),
      yes("Have you built wireframes and a design system or component library in Figma? If yes, describe one in the details."),
      yes("Have you designed websites or landing pages for service businesses (for example home services)? If yes, name the kind of business in the details."),
      long("How do you design a landing page so that more visitors become leads? Mention the layout, copy and trust elements you use."),
      yes("Do you design mobile-first, and test the layout on real phone sizes?"),
      long("How do you hand a finished design over to WordPress or GoHighLevel developers? What do you deliver, and how do you check that it was built as designed?"),
      yes("Do you have experience with Elementor or the GoHighLevel page builder? (This is an advantage, not a requirement.)"),
      links("Please share your design portfolio, with websites and landing pages you designed.", true),
      long("Tell us about a time a client or developer asked for a change you disagreed with. What did you do?"),
      yes(SCHEDULE),
      when(AVAILABLE),
    ],
  },
  {
    key: "hr-executive",
    title: "HR Executive",
    department: "Admin",
    review: [
      "Department: Admin is proposed (the HR team sits there in the employee list). Confirm.",
      "Assumption: one question asks about Sri Lankan statutory requirements (EPF and ETF) because the posting says the team is in Sri Lanka and mentions compliance. Remove it if it does not apply.",
    ],
    questions: [
      short("How many years of experience do you have in HR operations, recruitment or HRIS administration?"),
      yes("Do you hold a degree in Human Resources Management or a recognised professional HR qualification? If yes, name it in the details."),
      long("Describe the end-to-end recruitment you have run: sourcing, screening, interviews and offers. Roughly how many people did you hire?"),
      long("Which HRMS or HRIS platforms have you used, and what did you do in them?"),
      yes("Have you coordinated monthly attendance and payroll inputs (attendance, leave, deductions) with a payroll team? If yes, describe your part in the details."),
      yes("Are you comfortable building HR reports in Excel or Google Sheets (formulas, pivot tables)?"),
      long("How do you keep employee records and HR documents accurate and confidential? Give an example."),
      long("Scenario: a remote employee has missed several shifts without notice. What steps do you take, and in what order?"),
      yes("Are you familiar with the Sri Lankan employment requirements that apply to HR work (for example EPF and ETF)?"),
      yes("Have you coordinated a remote team that works in another time zone?"),
      yes(SCHEDULE),
      when(AVAILABLE),
    ],
  },
  {
    key: "full-stack-web-developer",
    title: "Full-Stack Web Developer",
    department: "Web Development",
    review: [],
    questions: [
      short("How many years of experience do you have in full-stack web development?"),
      long("Describe the most complex web application or internal portal you built: your role, the stack, and what it automated."),
      yes("Are you proficient in PHP and MySQL for production work?"),
      yes("Have you developed custom WordPress plugins? If yes, name one and say what it does in the details."),
      yes("Have you built or consumed REST APIs in your projects?"),
      yes("Have you built webhook integrations with GoHighLevel, Zapier or similar tools?"),
      long("A website form must create a contact in a CRM and start an automation. Describe the data flow, how you would handle errors, and what happens when the CRM is down."),
      long("How would you find and fix a slow database query or a slow page? Name the tools and steps you use."),
      yes("Have you deployed applications to a server yourself (hosting setup, deployment, rollback)? If yes, name the tools in the details."),
      long("Scenario: a live form stops sending leads to the CRM. How do you find the cause?"),
      links("Please share your GitHub profile or links to projects you built."),
      yes(SCHEDULE),
      when(AVAILABLE),
    ],
  },
  {
    key: "frontend-web-developer",
    title: "Frontend Web Developer",
    department: "Web Development",
    review: [],
    questions: [
      short("How many years of experience do you have in frontend web development?"),
      yes("Are you strong in HTML5, CSS3 and modern JavaScript (ES6+)?"),
      long("Which CSS framework have you used, Tailwind CSS or Bootstrap, and what did you build with it?"),
      yes("Have you customised WordPress themes or Elementor widgets with your own CSS and JavaScript?"),
      long("Describe how you would build a custom quote calculator on a service website: the inputs, the logic, validation, and how the result is shown."),
      long("How do you make sure a page works in all major browsers and is accessible? Name the checks or tools you use."),
      yes("Have you improved Core Web Vitals (LCP, CLS, INP) on a real site? If yes, state the before and after in the details."),
      long("A page loads slowly on mobile. What do you check, in order?"),
      links("Please share a portfolio or live links that show clean, responsive interfaces you built.", true),
      yes(SCHEDULE),
      when(AVAILABLE),
    ],
  },
  {
    key: "wordpress-web-developer",
    title: "WordPress Web Developer",
    department: "Web Development",
    review: [],
    questions: [
      short("How many years of experience do you have building websites with WordPress and Elementor?"),
      yes("Do you build pages in Elementor regularly (sections, templates, global styles, responsive settings)?"),
      long("Describe how you turn a Figma design into a WordPress page, and how you check it on mobile before it goes live."),
      yes("Have you embedded forms or chat widgets from GoHighLevel or a similar tool into a WordPress site?"),
      long("How do you update plugins on a live website without breaking it?"),
      long("How do you check and improve the speed of a WordPress site? Mention images, caching and the tools you use."),
      yes("Can you set up basic on-page SEO in WordPress (titles, meta descriptions, headings, image alt text, sitemap)?"),
      yes("Are you comfortable with HTML5, CSS3 and basic JavaScript for fixing layout problems?"),
      long("You must update the service-area text on 30 pages. How do you do it quickly and avoid mistakes?"),
      links("Please share links to WordPress websites you built or worked on, if you can."),
      yes(SCHEDULE),
      when(AVAILABLE),
    ],
  },
  {
    key: "wordpress-web-developer-lead",
    title: "WordPress Web Developer - Lead",
    department: "Web Development",
    review: [
      "This role and \"Web Development -Team Leader\" are both lead roles for WordPress. Their questionnaires differ (this one is hands-on build and optimisation, the other is team management). Confirm both jobs are needed.",
    ],
    questions: [
      short("How many years of professional WordPress development experience do you have, and how many of those years did you lead other developers?"),
      yes("Have you led or mentored other WordPress developers? If yes, give the team size in the details."),
      long("Describe a custom WordPress theme or plugin you built: what it did, how it was structured, and how you tested it."),
      long("Describe how you migrate a WordPress site to a new host with minimum downtime. Include your backup, testing and rollback steps."),
      long("Which security and backup measures do you set up on every WordPress site, and how do you check that they work?"),
      yes("Are you proficient in PHP and MySQL, and in custom themes built without page builders?"),
      long("How do you convert a Figma design into a pixel-accurate, mobile-first page, and what is on your quality checklist before release?"),
      long("Describe how you speed-optimise a WordPress site and which technical SEO checks you do. Give a before-and-after result if you have one."),
      yes("Have you built WooCommerce stores? (This is an advantage, not a requirement.)"),
      long("How do you review the work of a less experienced developer, and what do you do when the same mistakes repeat?"),
      long("Designers and marketers ask for conflicting priorities on the same day. How do you decide and communicate?"),
      links("Please share websites you built or led."),
      yes(SCHEDULE),
      when(AVAILABLE),
    ],
  },
  {
    key: "developer-automation-specialist",
    title: "Developer & Automation Specialist",
    department: "GHL CRM",
    review: [
      "The title says \"Developer & Automation Specialist\", but the posting describes a GoHighLevel (GHL) developer. The questions follow the posting. Confirm the title or the description.",
    ],
    questions: [
      short("How many years of hands-on experience do you have with GoHighLevel (GHL)?"),
      yes("Have you managed GHL sub-accounts for clients or brands? If yes, state how many in the details."),
      long("Describe a complex workflow automation you built in GHL: the trigger, conditions, actions and the result for the business."),
      yes("Have you built funnels, forms and booking calendars in GHL with custom HTML, CSS or JavaScript?"),
      long("How do you set up an SMS and email follow-up sequence for new leads, and what do you include to follow messaging rules (opt-out, sending hours)?"),
      yes("Have you completed A2P 10DLC registration (brand and campaign) in GHL? If yes, describe the outcome in the details."),
      yes("Have you set up LC Phone or Twilio call tracking?"),
      yes("Have you integrated an AI chatbot with GHL?"),
      long("Describe how you connected GHL with a WordPress site, Zapier or Make, or Google Business Profile, and how you found the cause when it stopped working."),
      long("An A2P campaign registration is rejected. What do you check and change before you resubmit?"),
      links("Please share sample funnels, forms or other work you built in GHL, if you can."),
      yes("The posted schedule is remote on the US shift (5:30 PM SLT start). Are you comfortable working it from home?"),
      when(AVAILABLE),
    ],
  },
  {
    key: "social-media-coordinator",
    title: "Social Media Coordinator",
    department: "Social Media",
    review: [],
    questions: [
      short("How many years have you managed social media accounts for a business?"),
      long("Which of Facebook, Instagram, LinkedIn and TikTok have you managed, and what results did you reach (followers, reach, engagement)?"),
      long("How would you plan a monthly content calendar for a US home-services brand (landscaping, tree care, home improvement)?"),
      yes("Have you used Meta Business Suite to schedule posts and read insights?"),
      yes("Have you scheduled posts with GoHighLevel Social Planner or a similar tool (Buffer, Hootsuite)?"),
      yes("Can you make simple post graphics in Canva?"),
      long("Write a caption of two or three sentences for a spring tree-trimming offer, as you would post it on Facebook."),
      long("A customer leaves an angry public comment about a late service visit. Write the reply you would post and explain your approach."),
      long("Which numbers do you check every month, and what would you do if reach and engagement fell for two months in a row?"),
      yes("Are you familiar with current reel and short-form video trends? If yes, name one you would use for a service brand in the details."),
      links("Please share the social media accounts you managed or samples of your posts."),
      yes(SCHEDULE),
      when(AVAILABLE),
    ],
  },
  {
    key: "customer-service-sales-team-lead",
    title: "Customer Service & Sales Team Lead",
    department: "CSR",
    review: [
      "Two questions accept a voice note (the introduction and the escalation scenario), so HR can hear the candidate's spoken English. Remove \"Also accepts a voice note\" in the editor if not wanted.",
    ],
    instructions: "Two questions can also be answered by a voice note of 1 to 2 minutes, if that is more convenient. Please speak clearly.",
    questions: [
      short("How many years of experience do you have in international BPO or call-centre operations?"),
      short("How many of those years were in a supervisory role, and how many agents did you supervise?"),
      long("Please introduce yourself and describe your leadership style, in writing or in a 1 to 2 minute voice note.", { audio: true }),
      long("How do you monitor call quality on a remote team (scorecards, call sampling, feedback), and how often?"),
      long("An agent's sales conversion is well below the team's. What do you do, step by step?"),
      long("Scenario: an angry US customer demands a manager after a missed appointment. How do you handle the call and follow up? You may answer by voice note.", { audio: true }),
      long("Which KPIs do you track for a call team (answer rate, handling time, conversion, bookings), and how do you set a daily booking target?"),
      yes("Have you updated CRM pipelines and tracked conversion rates yourself? If yes, name the CRM in the details."),
      long("How do you keep a remote night-shift team motivated, and how do you handle repeated lateness or absence?"),
      yes("Are you comfortable supervising on the posted schedule: remote, 5:30 PM to 2:30 AM SLT, Monday to Saturday?"),
      when(AVAILABLE),
    ],
  },
  {
    key: "senior-software-engineer",
    title: "Senior Software Engineer",
    department: "Web Development",
    review: [
      "The posting gives no work schedule, so no schedule question is included.",
    ],
    questions: [
      short("How many years of experience do you have building production web applications?"),
      short("Which languages and frameworks do you use most (for example JavaScript or TypeScript, and the frontend or backend frameworks)?"),
      long("Describe a system you designed or led: its scale, the architecture, and one trade-off you made and why."),
      yes("Do you design relational database schemas and write complex queries? If yes, describe one design decision in the details."),
      long("How do you design a REST API (resources, versioning, errors, authentication)? Give an example of one you built."),
      long("Describe a performance bottleneck you found in production: how you measured it, what you changed and the result."),
      yes("Do you write automated tests as part of your normal work?"),
      long("What is your approach to testing (unit, integration, end to end), and what do you do when a test is flaky?"),
      long("Describe how you deploy an application and roll it back when something goes wrong."),
      long("What do you look for when you review a junior developer's code, and how do you give feedback?"),
      yes("Do you work with a branching and pull-request workflow in Git?"),
      links("Please share your GitHub profile or links to work you can show."),
      short("What is your notice period, or how soon can you join?"),
    ],
  },
  {
    key: "data-entry-reporting-executive",
    title: "Data Entry & Reporting Executive",
    department: "Admin",
    review: [
      "Department: no Data or Reporting department exists. Admin is proposed. Confirm.",
    ],
    questions: [
      short("What is your highest qualification (for example GCE A/L stream and results, or a degree)?"),
      short("How many years of experience do you have in data entry or reporting?"),
      yes("Are you comfortable using Microsoft Excel formulas and pivot tables every day?"),
      long("Which Excel or Google Sheets formulas and features do you use most (for example lookups, SUMIFS, data validation), and for what?"),
      long("How do you check the accuracy of a large data set before you hand it over?"),
      long("Scenario: two lead lists contain duplicates and phone numbers written in different formats. How would you clean and merge them?"),
      short("What is your typing speed (words per minute) and your usual accuracy?"),
      yes("Have you worked in a CRM or a tracking system? If yes, name it in the details."),
      long("What would you include in a daily and a weekly performance spreadsheet for a sales team, and how do you spot an error in it?"),
      yes("Are you comfortable working this schedule from home: remote, 5:30 PM to 2:30 AM SLT, Monday to Saturday?"),
      when(AVAILABLE),
    ],
  },
  {
    key: "web-development-team-leader",
    title: "Web Development -Team Leader",
    department: "Web Development",
    review: [
      "This role and \"WordPress Web Developer - Lead\" are both lead roles for WordPress. This questionnaire is about managing the team, the other about hands-on building. Confirm both jobs are needed.",
    ],
    questions: [
      short("How many years of hands-on WordPress development experience do you have, and how many of those years were in a team-lead role?"),
      long("How many developers have you led, and how do you assign tasks and follow progress day to day?"),
      long("Describe your code and design review process: what you check, and how you give feedback."),
      long("Describe how you manage a complex website migration: staging, testing, DNS change and rollback."),
      long("What daily backup and security hardening routines do you oversee across many websites, and how do you check them?"),
      yes("Have you managed multi-site hosting environments and staging workflows? If yes, name the hosting setup in the details."),
      yes("Do you design custom WordPress theme and plugin architecture (not only page builders)?"),
      yes("Do you check Core Web Vitals and technical SEO before a site is released?"),
      yes("Have you worked with GoHighLevel form and script integrations on WordPress sites?"),
      long("How do you plan a sprint for a remote team on the US shift, and what do you do when work is late?"),
      long("Describe how you handled a team member who was underperforming or two members in conflict."),
      links("Please share sites or projects your team delivered, if you can."),
      yes(SCHEDULE),
      when(AVAILABLE),
    ],
  },
  {
    key: "junior-software-developer",
    title: "Junior Software Developer",
    department: "Web Development",
    needsHr: true,
    review: [
      "NEEDS HR CLARIFICATION: the live job's description and requirements say only \"HRMS Testing data\". Nothing about this role is stated.",
      "Assumption: this draft treats it as an entry-level software developer role (basic programming, web fundamentals, SQL, Git). Confirm the real responsibilities, or remove this job.",
    ],
    questions: [
      short("How much experience do you have in software development (work, internship or study projects)?"),
      long("Which programming languages have you used, and what have you built with them?"),
      yes("Do you know HTML, CSS and JavaScript well enough to build a simple web page?"),
      yes("Have you used a database and written basic SQL queries?"),
      yes("Do you use Git for your code?"),
      long("Describe a project you are proud of: what it does, your part and what you learned."),
      long("Tell us about a problem in your code that you could not solve at first. How did you work it out?"),
      links("Please share your GitHub profile or links to your projects, if you have them."),
      when(AVAILABLE),
    ],
  },
];

const clean = (value) => String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
export const proposedByKey = (key) => PROPOSED_QUESTIONNAIRES.find((item) => item.key === key) || null;
export const proposedName = (item) => `${item.title} screening questionnaire`;

/** For the screen: each proposal, the live job it belongs to, whether it is already added, and what HR must confirm. */
export const describeProposed = (existing, jobs) => PROPOSED_QUESTIONNAIRES.map((item) => {
  const job = jobs.find((candidate) => clean(candidate.title) === clean(item.title));
  const found = existing.find((row) => row.name === proposedName(item));
  return {
    key: item.key,
    name: proposedName(item),
    jobTitle: item.title,
    questionCount: item.questions.length,
    voiceNoteQuestions: item.questions.filter((question) => question.audio).length,
    needsHr: item.needsHr === true,
    review: item.review,
    jobFound: Boolean(job),
    installed: found ? { id: found.id, state: found.state, department: found.department, position: found.position } : null,
    suggested: { department: job?.department || item.department, position: job?.title || item.title, fromJob: Boolean(job) },
  };
});

const payloadOf = (item, { department, position }) => ({
  name: proposedName(item),
  department,
  position,
  instructions: item.instructions || "",
  timeLimitMinutes: null,
  maxAttempts: 1,
  passRule: { type: "none", value: null },
  questions: item.questions.map((question) => ({ ...question, marks: 0 })),
});

/**
 * Adds the chosen proposals as DRAFTS only: nothing is published, so nothing can be assigned or
 * sent until HR has edited and published each one. One that already exists is left alone.
 * Resolves to [{ key, status: "Added as a draft" | "Already added" | "Not added", id?, reason? }].
 */
export const installProposed = async (store, items, user) => {
  const results = [];
  const existing = await store.listQuestionnaires();
  for (const chosen of Array.isArray(items) ? items : []) {
    const item = proposedByKey(chosen?.key);
    if (!item) { results.push({ key: String(chosen?.key || ""), status: "Not added", reason: "That is not one of the proposed questionnaires" }); continue; }
    if (existing.some((row) => row.name === proposedName(item))) { results.push({ key: item.key, status: "Already added" }); continue; }
    try {
      const saved = await store.saveQuestionnaire(null, payloadOf(item, { department: chosen.department, position: chosen.position }), user);
      results.push({ key: item.key, status: "Added as a draft", id: saved.id });
    } catch (error) {
      results.push({ key: item.key, status: "Not added", reason: error.message });
    }
  }
  return results;
};
