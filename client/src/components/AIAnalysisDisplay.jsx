import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle, Clock, XCircle, RefreshCw, TrendingUp, Briefcase, Award, AlertTriangle, Sparkles } from "lucide-react";
import { getCandidateAIAnalysis, getRecruitmentStatus, requestCandidateAnalysis, retryAIAnalysis } from "../api/recruitmentApi";
import { toast } from "../utils/toast";
import { displaySkillGroups, experienceLine } from "../utils/skillGroups";
import { Loading } from "./ui/Loader";
import { formatDateTime } from "../utils/userTime.js";

const NOT_CONFIGURED = "AI summaries are not available: no AI provider key is configured on the server (GEMINI_API_KEY, or GROQ_API_KEY).";

/**
 * AI Analysis Display Component
 * Shows the AI analysis saved for a candidate. Only results returned by the configured AI
 * provider are shown; when the provider is not configured or an analysis failed, the reason
 * is shown instead of any summary.
 */
const subheading = "mb-1.5 text-xs font-semibold text-slate-500";
const INFERRED_SECTIONS = { programmingLanguages: "programming language", spokenLanguages: "spoken language", technical: "technical skill", tools: "tool", soft: "soft skill", certifications: "certification" };

// A real list, so items stay separate on screen, when copied and for screen readers.
const Chips = ({ items = [], tone = "chip-slate" }) => (
  <ul className="flex flex-wrap gap-2">
    {items.map((item) => <li key={item} className={`rounded-lg px-2 py-1 text-xs font-medium ${tone}`}>{item}</li>)}
  </ul>
);

const Group = ({ title, items, tone }) => (items?.length ? (
  <div>
    <h4 className={subheading}>{title}</h4>
    <Chips items={items} tone={tone} />
  </div>
) : null);

// Where a block comes from: facts read from the CV, or the AI's own judgement.
const Origin = ({ kind }) => (kind === "cv"
  ? <span className="rounded-full px-2 py-0.5 text-[11px] font-semibold chip-blue">From the CV</span>
  : <span className="rounded-full px-2 py-0.5 text-[11px] font-semibold chip-amber">AI assessment (inferred)</span>);

const Section = ({ title, icon: Icon, origin, label, accent, children }) => (
  <section aria-label={label} className={`rounded-lg bg-white p-6 shadow ${accent ? "border-2 border-teal-200" : ""}`}>
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
      <h3 className="flex items-center gap-2 text-lg font-semibold text-slate-800">{Icon && <Icon className="h-5 w-5 text-teal-600" />}{title}</h3>
      <Origin kind={origin} />
    </div>
    {children}
  </section>
);

const MatchDetails = ({ match }) => (
  <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-2">
      <span className={`rounded-full px-3 py-1 text-sm font-bold ${match.matchScore >= 75 ? "chip-green" : match.matchScore >= 50 ? "chip-amber" : "chip-slate"}`}>{match.matchScore}% match</span>
      {match.recommendation && <span className="rounded-full px-3 py-1 text-xs font-semibold chip-slate">{match.recommendation}</span>}
    </div>
    <dl className="grid grid-cols-2 gap-3 text-sm">
      <div><dt className={subheading}>Experience match</dt><dd className="capitalize text-slate-800">{match.experienceMatch || "Not assessed"}</dd></div>
      <div><dt className={subheading}>Education match</dt><dd className="capitalize text-slate-800">{match.educationMatch || "Not assessed"}</dd></div>
    </dl>
    {match.experienceNote && <p className="alert alert-info text-xs">{match.experienceNote}</p>}
    {match.summary && (
      <div className="rounded-lg bg-slate-50 p-3">
        <h5 className={subheading}>Why this score</h5>
        <p className="text-sm leading-6 text-slate-700">{match.summary}</p>
      </div>
    )}
    <div className="grid gap-3 md:grid-cols-2">
      <Group title="Matching skills (written in the CV)" items={match.matchingSkills} tone="chip-green" />
      <Group title="Missing requirements" items={match.missingSkills} tone="chip-rose" />
      <Group title="Judged related by AI (not written in the CV)" items={match.inferredSkills} tone="chip-amber" />
    </div>
  </div>
);

const AIAnalysisDisplay = ({ candidateId }) => {
  const [state, setState] = useState({ key: null, analyses: [], error: null, aiConfigured: null });
  const [refreshCount, setRefreshCount] = useState(0);
  const [working, setWorking] = useState(null);
  const loadKey = `${candidateId}:${refreshCount}`;
  const loadAnalysis = () => setRefreshCount((count) => count + 1);

  useEffect(() => {
    if (!candidateId) return undefined;
    let current = true;
    Promise.all([getCandidateAIAnalysis(candidateId), getRecruitmentStatus().catch(() => null)])
      .then(([response, statusResponse]) => {
        const data = response.data?.data || response.data || [];
        if (current) {
          setState({
            key: loadKey,
            analyses: Array.isArray(data) ? data : [],
            error: null,
            aiConfigured: statusResponse ? Boolean(statusResponse.data?.data?.groq) : null,
            automatic: statusResponse?.data?.data?.aiAutomaticAnalysis !== false,
          });
        }
      })
      .catch((err) => {
        if (current) setState({ key: loadKey, analyses: [], error: err.response?.data?.message || "Failed to load AI analysis", aiConfigured: null });
      });
    return () => { current = false; };
  }, [candidateId, loadKey]);

  const loading = state.key !== loadKey;
  const { analyses, error, aiConfigured } = state;

  const handleRetry = async (analysisId) => {
    try {
      setWorking(analysisId);
      const response = await retryAIAnalysis(analysisId);
      const result = response.data?.data;
      if (result?.status === "Completed") toast.success("AI analysis completed", { theme: "dark" });
      else toast.error(result?.errorMessage || "The AI analysis did not complete", { theme: "dark" });
      loadAnalysis();
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to retry analysis", { theme: "dark" });
    } finally {
      setWorking(null);
    }
  };

  const handleAnalyze = async () => {
    try {
      setWorking("new");
      const response = await requestCandidateAnalysis(candidateId);
      const result = response.data?.data;
      if (result?.status === "Completed") toast.success("AI analysis completed", { theme: "dark" });
      else toast.error(result?.errorMessage || "The AI analysis did not complete", { theme: "dark" });
      loadAnalysis();
    } catch (err) {
      toast.error(err.response?.data?.message || "The AI analysis could not be started", { theme: "dark" });
    } finally {
      setWorking(null);
    }
  };

  const getStatusIcon = (status) => {
    switch (status) {
      case "Completed":
        return <CheckCircle className="w-5 h-5 text-green-500" />;
      case "Failed":
        return <XCircle className="w-5 h-5 text-red-500" />;
      case "Pending":
        return <Clock className="w-5 h-5 text-amber-500" />;
      default:
        return <AlertCircle className="w-5 h-5 text-gray-400" />;
    }
  };

  const analyzeButton = (label) => aiConfigured !== false && (
    <button
      type="button"
      onClick={handleAnalyze}
      disabled={working === "new"}
      className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-50"
    >
      <Sparkles className={`w-4 h-4 ${working === "new" ? "animate-pulse" : ""}`} />
      {working === "new" ? "Analysing…" : label}
    </button>
  );

  if (loading) {
    return (
      <div className="p-6 bg-white dark:bg-gray-800 rounded-lg shadow">
        <div className="flex items-center gap-3">
          <Loading label="Loading AI analysis..." />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6 bg-white dark:bg-gray-800 rounded-lg shadow">
        <div className="flex items-center justify-between gap-3 p-4 bg-red-50 dark:bg-red-900/20 rounded-lg">
          <div className="flex items-center gap-3">
            <XCircle className="w-5 h-5 text-red-600" />
            <span className="text-sm text-red-700 dark:text-red-300">{error}</span>
          </div>
          <button
            onClick={loadAnalysis}
            className="px-3 py-1 text-sm font-medium text-red-700 bg-white rounded-lg border border-red-300 hover:bg-red-50"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (analyses.length === 0) {
    return (
      <div className="p-6 bg-white dark:bg-gray-800 rounded-lg shadow" data-testid="ai-analysis-empty">
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 bg-amber-50 dark:bg-amber-900/20 rounded-lg">
          <div className="flex items-center gap-3">
            <AlertCircle className="w-5 h-5 text-amber-600" />
            <span className="text-sm text-amber-700 dark:text-amber-300">
              {aiConfigured === false
                ? NOT_CONFIGURED
                : "No AI analysis yet. An analysis needs a CV with readable text."}
            </span>
          </div>
          {analyzeButton("Analyse latest CV")}
        </div>
      </div>
    );
  }

  // Get the most recent analysis
  const latestAnalysis = [...analyses].sort((a, b) =>
    new Date(b.createdAt || 0) - new Date(a.createdAt || 0)
  )[0];

  const result = latestAnalysis.status === "Completed" ? latestAnalysis.result || {} : {};
  const profile = result.candidateProfile || {};
  const education = result.education || {};
  const experience = result.experience || {};
  const skills = result.skills || {};
  const jobMatches = result.jobMatches || [];
  const groups = displaySkillGroups(skills);
  const years = experienceLine(experience);

  // Separate applied job from suggested jobs
  const appliedJobMatch = jobMatches.find(m => m.isAppliedJob);
  const suggestedJobMatches = jobMatches.filter(m => !m.isAppliedJob);
  const analysedAt = latestAnalysis.analyzedAt || latestAnalysis.updatedAt || latestAnalysis.createdAt;

  return (
    <div className="space-y-6">
      {/* Analysis Status Header */}
      <div className="p-6 bg-white dark:bg-gray-800 rounded-lg shadow" data-testid="ai-analysis-header">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-3">
            {getStatusIcon(latestAnalysis.status)}
            <div>
              <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
                AI Analysis Results
              </h3>
              <p className="text-sm text-gray-500 dark:text-gray-400">
                Status: {latestAnalysis.status}
                {analysedAt && ` • ${formatDateTime(analysedAt)}`}
                {latestAnalysis.status === "Completed" && latestAnalysis.model && ` • ${latestAnalysis.model}`}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {(latestAnalysis.status === "Failed" || (latestAnalysis.status === "Pending" && aiConfigured)) && (
              <button
                onClick={() => handleRetry(latestAnalysis.id)}
                disabled={working === latestAnalysis.id || aiConfigured === false}
                className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-600 rounded-lg hover:bg-teal-700 disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${working === latestAnalysis.id ? "animate-spin" : ""}`} />
                {working === latestAnalysis.id ? "Analysing..." : latestAnalysis.status === "Pending" ? "Analyse now" : "Retry Analysis"}
              </button>
            )}
            {latestAnalysis.status === "Completed" && analyzeButton("Re-analyse latest CV")}
          </div>
        </div>

        {latestAnalysis.status === "Pending" && (
          <p className="p-4 text-sm rounded-lg bg-amber-50 text-amber-800">
            {aiConfigured === false
              ? `Waiting: ${NOT_CONFIGURED} It will run automatically once the key is configured.`
              : state.automatic === false
                ? "Not analysed yet. Automatic analysis is off on this server: choose Analyse now."
                : "Waiting for the AI provider. Pending analyses are processed automatically every few minutes."}
          </p>
        )}
        {latestAnalysis.status === "Failed" && (
          <p className="p-4 text-sm rounded-lg bg-red-50 text-red-700" role="alert">
            {latestAnalysis.errorMessage || "The AI analysis failed. No summary was saved."}
          </p>
        )}

        {result.quality?.instructionLikeText && (
          <p className="p-4 text-sm rounded-lg bg-amber-50 text-amber-800" role="alert" data-testid="cv-instruction-warning">
            This CV contains wording that looks like instructions to the AI. Check the CV yourself before relying on this score.
          </p>
        )}

        {/* Overall Summary */}
        {result.overallSummary && (
          <div className="p-4 bg-gray-50 dark:bg-gray-700/50 rounded-lg">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-semibold text-gray-900 dark:text-white">Summary</h4><Origin kind="ai" /></div>
            <p className="text-sm text-gray-700 dark:text-gray-300">{result.overallSummary}</p>
            {latestAnalysis.summaryProvider && (
              <p className="mt-2 text-xs text-gray-500 dark:text-gray-400" data-testid="summary-source">
                Summary by {latestAnalysis.summaryProvider === "groq" ? "Groq" : "Google Gemini"}
                {latestAnalysis.provider && ` · review by ${latestAnalysis.provider === "groq" ? "Groq" : "Google Gemini"}`}
                {latestAnalysis.summaryNote && ` · ${latestAnalysis.summaryNote}`}
              </p>
            )}
          </div>
        )}
      </div>

      <p role="note" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
        AI-generated decision support. It can miss or misread information in a CV. Check the CV itself; HR makes the final decision.
      </p>

      {/* Candidate Profile */}
      {(profile.name || profile.email || profile.phone || profile.location || profile.currentRole) && (
        <div className="p-6 bg-white dark:bg-gray-800 rounded-lg shadow">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h3 className="text-lg font-semibold text-gray-900 dark:text-white">Candidate Information</h3><Origin kind="cv" /></div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {profile.name && (
              <div>
                <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">Name</span>
                <p className="text-sm text-gray-900 dark:text-white">{profile.name}</p>
              </div>
            )}
            {profile.email && (
              <div>
                <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">Email</span>
                <p className="text-sm text-gray-900 dark:text-white">{profile.email}</p>
              </div>
            )}
            {profile.phone && (
              <div>
                <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">Phone</span>
                <p className="text-sm text-gray-900 dark:text-white">{profile.phone}</p>
              </div>
            )}
            {profile.location && (
              <div>
                <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">Location</span>
                <p className="text-sm text-gray-900 dark:text-white">{profile.location}</p>
              </div>
            )}
            {profile.currentRole && (
              <div>
                <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">Current Role</span>
                <p className="text-sm text-gray-900 dark:text-white">{profile.currentRole}</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Education */}
      {(education.degrees?.length > 0 || education.institutions?.length > 0 || education.fields?.length > 0) && (
        <Section title="Education & Qualifications" icon={Award} origin="cv" label="Education">
          <div className="space-y-4">
            <Group title="Degrees" items={education.degrees} />
            <Group title="Institutions" items={education.institutions} />
            <Group title="Fields of Study" items={education.fields} />
          </div>
        </Section>
      )}

      {/* Experience */}
      {(years || experience.roles?.length > 0 || experience.companies?.length > 0 || experience.summary) && (
        <Section title="Work Experience" icon={Briefcase} origin="cv" label="Work experience">
          <div className="space-y-4">
            {years && (
              <div data-testid="experience-years">
                <h4 className={subheading}>Total Experience</h4>
                <p className="text-sm font-semibold text-slate-800">{years.value}</p>
                {years.note && <p className="text-xs text-slate-500">{years.note}</p>}
              </div>
            )}
            <Group title="Roles" items={experience.roles} />
            <Group title="Companies" items={experience.companies} />
            {experience.summary && (
              <div>
                <h4 className={subheading}>AI description of the experience</h4>
                <p className="text-sm text-slate-700">{experience.summary}</p>
              </div>
            )}
          </div>
        </Section>
      )}

      {/* Skills */}
      {Object.values(groups).some((items) => items.length > 0) && (
        <Section title="Skills, Languages & Certifications" origin="cv" label="Skills">
          <div className="grid gap-4 md:grid-cols-2">
            <Group title="Programming Languages" items={groups.programming} tone="chip-green" />
            <Group title="Spoken Languages" items={groups.spoken} tone="chip-violet" />
            <Group title="Technical Skills" items={groups.technical} tone="chip-teal" />
            <Group title="Tools & Software" items={groups.tools} tone="chip-blue" />
            <Group title="Soft Skills" items={groups.soft} tone="chip-slate" />
            <Group title="Certifications" items={groups.certifications} />
          </div>
        </Section>
      )}

      {result.inferred?.length > 0 && (
        <Section title="Mentioned by the AI, not found in the CV" origin="ai" label="Not found in the CV">
          <p className="mb-2 text-xs text-slate-500">These may be paraphrases or guesses. Do not treat them as facts about the candidate.</p>
          <Chips items={result.inferred.map((entry) => `${entry.value} (${INFERRED_SECTIONS[entry.section] || entry.section})`)} tone="chip-amber" />
        </Section>
      )}

      {/* Applied Job Match */}
      {appliedJobMatch && (
        <Section title={`Applied Job: ${appliedJobMatch.jobTitle}`} icon={TrendingUp} origin="ai" label="Applied job match" accent>
          <MatchDetails match={appliedJobMatch} />
        </Section>
      )}

      {/* Suggested Alternative Jobs */}
      {suggestedJobMatches.length > 0 && (
        <Section title="Alternative Roles Suggested by AI" icon={AlertTriangle} origin="ai" label="Alternative roles">
          <p className="mb-3 text-sm text-slate-500">Other open jobs compared with this CV, best match first. The candidate did not apply for these.</p>
          <ol className="space-y-3">
            {[...suggestedJobMatches].sort((x, y) => y.matchScore - x.matchScore).map((match) => (
              <li key={match.jobTitle} className="rounded-xl border border-slate-200 p-4">
                <h4 className="mb-3 font-semibold text-slate-800">{match.jobTitle}</h4>
                <MatchDetails match={match} />
              </li>
            ))}
          </ol>
        </Section>
      )}

      {/* Strengths and Development Areas */}
      {(result.strengths?.length > 0 || result.developmentAreas?.length > 0) && (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          {result.strengths?.length > 0 && (
            <Section title="Key Strengths" origin="ai" label="Key strengths">
              <ul className="space-y-2">
                {result.strengths.map((strength) => (
                  <li key={strength} className="flex items-start gap-2">
                    <CheckCircle className="mt-0.5 h-4 w-4 flex-shrink-0 text-green-500" />
                    <span className="text-sm text-slate-700">{strength}</span>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {result.developmentAreas?.length > 0 && (
            <Section title="Development Areas" origin="ai" label="Development areas">
              <ul className="space-y-2">
                {result.developmentAreas.map((area) => (
                  <li key={area} className="flex items-start gap-2">
                    <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-500" />
                    <span className="text-sm text-slate-700">{area}</span>
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </div>
      )}
    </div>
  );
};

export default AIAnalysisDisplay;
