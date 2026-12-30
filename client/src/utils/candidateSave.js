// Saves one candidate, used by the Add candidate form and the bulk import. Saved in order:
// candidate, then application, then CV. A later step failing never loses an earlier one.
import { createRecruitmentRow, uploadCandidateCv } from "../api/recruitmentApi";
import { readFileAsBase64 } from "./cvUpload";

const reason = (error, fallback) => error?.response?.data?.message || error?.message || fallback;

export const saveCandidate = async ({ name, email, phone, jobId, file, onProgress }) => {
  const candidate = (await createRecruitmentRow("recruitmentCandidates", {
    name: name.trim(), email: email.trim(), phone: phone.trim(), status: "New", source: "Manual",
  })).data.data;
  const notes = [];
  let applicationId = null;
  if (jobId) {
    try {
      applicationId = (await createRecruitmentRow("recruitmentApplications", { candidateId: candidate.id, jobId, status: "Pending", source: "Manual" })).data.data.id;
    } catch (error) {
      notes.push(`the application was not created (${reason(error, "error")}); assign the job from the candidate's page`);
    }
  }
  if (file) {
    try {
      onProgress?.(0);
      const base64 = await readFileAsBase64(file);
      const result = (await uploadCandidateCv({ fileName: file.name, contentType: file.type || "application/octet-stream", base64, candidateId: candidate.id, applicationId }, onProgress)).data.data;
      if (result.extractionMessage) notes.push(result.extractionMessage);
    } catch (error) {
      notes.push(`the CV was not uploaded (${reason(error, "upload failed")}); add it from the candidate's page`);
    }
  }
  return { candidate, applicationId, notes };
};
