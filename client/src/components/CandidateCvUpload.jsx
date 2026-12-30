import { useId, useState } from "react";
import { Upload } from "lucide-react";
import { uploadCandidateCv } from "../api/recruitmentApi";
import { CV_ACCEPT, cvFileProblem, readFileAsBase64 } from "../utils/cvUpload";
import Button from "./ui/Button";

const errorOf = (error, fallback) => error?.response?.data?.message || error?.message || fallback;

/**
 * Adds a CV to an existing candidate (optionally for one of their applications). A new CV
 * becomes the candidate's current CV; earlier CVs are kept. Calls onUploaded(result).
 */
const CandidateCvUpload = ({ candidateId, applicationId = null, label = "Add or replace CV", onUploaded }) => {
  const inputId = useId();
  const [file, setFile] = useState(null);
  const [progress, setProgress] = useState(null);
  const [message, setMessage] = useState({ tone: "", text: "" });

  const choose = (event) => {
    const chosen = event.target.files?.[0] || null;
    const problem = chosen ? cvFileProblem(chosen) : null;
    setFile(problem ? null : chosen);
    setMessage(problem ? { tone: "error", text: problem } : { tone: "", text: "" });
  };

  const upload = async () => {
    if (!file) return;
    setProgress(0);
    setMessage({ tone: "", text: "" });
    try {
      const base64 = await readFileAsBase64(file);
      const response = await uploadCandidateCv({ fileName: file.name, contentType: file.type || "application/octet-stream", base64, candidateId, applicationId }, setProgress);
      const result = response.data.data;
      setMessage({
        tone: result.extractionMessage ? "warning" : "success",
        text: result.reused ? "This CV is already stored for this candidate." : result.extractionMessage || "CV uploaded.",
      });
      setFile(null);
      onUploaded?.(result);
    } catch (error) {
      setMessage({ tone: "error", text: `The CV was not uploaded: ${errorOf(error, "upload failed")}` });
    } finally {
      setProgress(null);
    }
  };

  const tone = { error: "text-red-700", warning: "text-amber-800", success: "text-emerald-700" }[message.tone] || "text-slate-500";
  return (
    <div className="space-y-2" data-testid="cv-upload">
      <label htmlFor={inputId} className="block text-xs font-semibold text-slate-500">{label} (PDF, DOC or DOCX, up to 5 MB)</label>
      <div className="flex flex-wrap items-center gap-2">
        <input id={inputId} type="file" accept={CV_ACCEPT} onChange={choose} disabled={progress !== null} className="min-w-0 max-w-full text-sm text-slate-700 file:mr-2 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm file:font-semibold" />
        <Button size="sm" icon={Upload} onClick={upload} disabled={!file || progress !== null} loading={progress !== null}>Upload</Button>
      </div>
      {progress !== null && (
        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-label="CV upload progress" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full bg-teal-600 transition-all" style={{ width: `${progress}%` }} />
        </div>
      )}
      {message.text && <p role={message.tone === "error" ? "alert" : "status"} className={`text-xs ${tone}`}>{message.text}</p>}
    </div>
  );
};

export default CandidateCvUpload;
