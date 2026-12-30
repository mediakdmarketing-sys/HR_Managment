// Quality rules applied to AI CV analyses. Every CV here is fictional.
import assert from "node:assert/strict";
import test from "node:test";
import { completeSkills, experienceYears, findInCv, groupSkills, listedSkills, refineAnalysis, statedYears, withoutUnsupportedYears } from "../utils/cvResultQuality.js";

test("skills the CV lists are not lost when the model leaves them out, and nothing else is added", () => {
  const cv = "Name: Nila\nSkills: JavaScript, Node.js, Express, PostgreSQL, AWS (EC2, S3), Teamwork and more, Docker.\nLanguages: English, Tamil";
  assert.deepEqual(listedSkills(cv), ["JavaScript", "Node.js", "Express", "PostgreSQL", "AWS (EC2, S3)", "Teamwork and more", "Docker"]);
  const done = completeSkills(groupSkills({ technical: ["REST APIs", "NodeJS"], tools: ["Docker"] }), cv);
  assert.deepEqual(done.programmingLanguages, ["JavaScript"]);
  assert.deepEqual(done.technical, ["REST APIs", "NodeJS", "Express", "PostgreSQL", "AWS (EC2, S3)", "Teamwork and more"]);
  assert.deepEqual(done.tools, ["Docker"]);
  assert.deepEqual(done.spokenLanguages, [], "only the skills line is read");
  assert.deepEqual(completeSkills(groupSkills({ technical: ["React"] }), "I enjoy building with React.").technical, ["React"]);
});

const NOW = new Date("2026-12-03T00:00:00Z");

test("spoken languages never count as programming languages or technical skills", () => {
  const groups = groupSkills({
    languages: ["Sinhala", "Tamil (native)", "Python", "English - fluent"],
    programmingLanguages: ["Hindi", "JavaScript", "React"],
    technical: ["Malayalam", "SQL", "REST APIs", "Teamwork"],
    tools: ["Git"],
    soft: ["Communication"],
  });
  assert.deepEqual(groups.spokenLanguages, ["Hindi", "Sinhala", "Tamil (native)", "English - fluent", "Malayalam"]);
  assert.deepEqual(groups.programmingLanguages, ["JavaScript", "Python", "SQL"]);
  assert.deepEqual(groups.technical, ["React", "REST APIs"]);
  assert.deepEqual(groups.soft, ["Teamwork", "Communication"]);
  for (const name of ["Sinhala", "Tamil", "Hindi", "Malayalam", "English"]) {
    const only = groupSkills({ programmingLanguages: [name], technical: [name], languages: [name] });
    assert.deepEqual([only.programmingLanguages, only.technical, only.spokenLanguages], [[], [], [name]]);
  }
});

const CV = `FICTIONAL CV
Mira Example
Fields: Computer Science and Software Engineering
Worked at Blue Lamp Studios and Example Widgets Ltd.
Skills: Node.js, C#, SQL, Public Speaking
Languages: Tamil, English
Developer, Blue Lamp Studios, Jan 2023 to Jun 2024.
Intern, Example Widgets Ltd, 2022.`;

test("words the model ran together get the CV's spacing back; unknown items are marked as inferred", () => {
  assert.equal(findInCv("ComputerScienceandSoftwareEngineering", CV), "Computer Science and Software Engineering");
  assert.equal(findInCv("NodeJS", CV), "Node.js");
  assert.equal(findInCv("C", CV), null, "C is not found inside C# or other words");
  assert.equal(findInCv("Java", "JavaScript only"), null);
  const result = refineAnalysis({
    education: { degrees: [], institutions: [], fields: ["ComputerScienceandSoftwareEngineering", "Astrophysics"] },
    experience: { totalYears: 7, companies: ["BlueLampStudios", "ExampleWidgetsLtd"], roles: ["Developer; Intern"], summary: "Developer with 7 years of experience. Worked on web tools." },
    skills: { technical: ["NodeJS", "Kubernetes"], programmingLanguages: ["C#", "Tamil"] },
    jobMatches: [{ jobTitle: "Dev", matchScore: 70, isAppliedJob: true, matchingSkills: ["Node.js", "PublicSpeaking", "Cloud architecture"], missingSkills: ["AWS", "SQL"], summary: "Has over five years in web work. Knows Node.js." }],
    overallSummary: "A developer with 7+ years of experience. Skilled in Node.js.",
    strengths: ["7 years of experience", "Node.js"],
    developmentAreas: ["Cloud"],
  }, CV, { now: NOW });

  assert.deepEqual(result.education.fields, ["Computer Science and Software Engineering"]);
  assert.deepEqual(result.experience.companies, ["Blue Lamp Studios", "Example Widgets Ltd"]);
  assert.deepEqual(result.experience.roles, ["Developer", "Intern"]);
  assert.deepEqual(result.skills.technical, ["NodeJS"]);
  // SQL and Public Speaking are on the CV skills line although the model left them out of its lists.
  assert.deepEqual(result.skills.programmingLanguages, ["C#", "SQL"]);
  assert.deepEqual(result.skills.soft, ["Public Speaking"]);
  assert.deepEqual(result.skills.spokenLanguages, ["Tamil"]);
  assert.deepEqual(result.inferred.map((entry) => entry.value).sort(), ["Astrophysics", "Kubernetes"]);
  const [match] = result.jobMatches;
  assert.deepEqual(match.matchingSkills, ["Node.js", "Public Speaking"]);
  assert.deepEqual(match.inferredSkills, ["Cloud architecture"]);
  assert.deepEqual(match.missingSkills, ["AWS"], "a requirement the CV contains is not missing");
  assert.equal(match.matchScore, 70, "scores are not rewritten");
  // Incomplete dates (the internship has only a year): no years, and the claims are removed.
  assert.deepEqual([result.experience.totalYears, result.experience.yearsBasis], [null, "not_determinable"]);
  assert.equal(result.overallSummary, "Skilled in Node.js.");
  assert.equal(result.experience.summary, "Worked on web tools.");
  assert.equal(match.summary, "Knows Node.js.");
  assert.deepEqual(result.strengths, ["Node.js"]);
  assert.ok(result.quality.removedClaims >= 4);
});

test("years are used only when stated, or calculated from complete dates", () => {
  assert.equal(statedYears("5 years of experience in support"), 5);
  assert.equal(statedYears("3 years building web apps"), 3);
  assert.equal(statedYears("Completed a 3 year degree in IT"), null);
  assert.equal(statedYears("Developer 2020 - 2024"), null);
  const text = "Dev Jan 2022 to Jan 2023. Lead Jul 2022 to Jan 2024.";
  const calculated = experienceYears([{ start: "Jan 2022", end: "Jan 2023" }, { start: "Jul 2022", end: "Jan 2024" }], text, NOW);
  assert.deepEqual([calculated.totalYears, calculated.yearsBasis], [2, "calculated"], "overlap counted once");
  for (const positions of [[], [{ start: "2022", end: "2025" }], [{ start: "Jan 2022", end: "" }], [{ start: "Jan 2019", end: "Jan 2024" }]]) {
    assert.equal(experienceYears(positions, "Dev 2022 - 2025, from Jan 2022", NOW).totalYears, null);
  }
});

test("only unsupported year claims are removed", () => {
  const cv = "Completed a 3 year degree. Developer.";
  assert.equal(withoutUnsupportedYears("Holds a 3-year degree. Has ten years in industry.", cv, null).text, "Holds a 3-year degree.");
  assert.equal(withoutUnsupportedYears("Five years of experience.", "x", 5).removed, 0);
});

test("sentences about the job's requirement or about uncertainty are kept; claims are not", () => {
  const cv = "Developer, 2023 - 2025.";
  const keep = [
    "The role requires 3+ years, which cannot be confirmed from the CV.",
    "The CV does not show the 3 years asked for.",
    "It is unclear whether the candidate has 3 years of experience.",
  ];
  for (const sentence of keep) assert.equal(withoutUnsupportedYears(sentence, cv, null).text, sentence);
  for (const sentence of ["Has 3 years of experience.", "Meets the required 3 years.", "Brings over two years of development work."]) {
    assert.equal(withoutUnsupportedYears(sentence, cv, null).text, "", sentence);
  }
});

test("a years requirement is judged against the years established from the CV", () => {
  const analysis = (extra) => ({ education: {}, experience: { positions: extra }, skills: {}, overallSummary: "x", jobMatches: [{ jobTitle: "Dev", matchScore: 50, missingSkills: ["3+ years", "AWS"] }] });
  const complete = refineAnalysis(analysis([{ start: "Jan 2021", end: "Jul 2024" }]), "Dev Jan 2021 to Jul 2024.", { now: NOW }).jobMatches[0];
  assert.deepEqual(complete.missingSkills, ["AWS"]);
  assert.match(complete.experienceNote, /3.5 years meets "3\+ years"/);
  const short = refineAnalysis(analysis([{ start: "Jan 2023", end: "Jan 2024" }]), "Dev Jan 2023 to Jan 2024.", { now: NOW }).jobMatches[0];
  assert.deepEqual(short.missingSkills, ["3+ years (the CV shows 1 in total)", "AWS"]);
  const unknown = refineAnalysis(analysis([{ start: "2021", end: "2024" }]), "Dev 2021 - 2024.", { now: NOW }).jobMatches[0];
  assert.deepEqual(unknown.missingSkills, ["3+ years (cannot be confirmed from the CV)", "AWS"]);
});
