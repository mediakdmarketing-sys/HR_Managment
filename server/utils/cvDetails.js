// The contact details stated in a CV, to fill in the Add candidate form. Nothing is stored and
// nothing is sent to an outside service; HR checks every value before saving.
import { extractCvProfile } from "./cvProfile.js";
import { extractResumeTextSafely, screenResumeUpload } from "./recruitmentResume.js";

const PROBLEMS = {
  completed: null,
  no_text: "No text could be read from this CV (it may be a scanned image). Type the details by hand.",
  unsupported: "Text cannot be read from Word 97-2003 (.doc) files. Type the details, or choose a PDF or DOCX copy.",
  failed: "This CV could not be read. Type the details by hand, or choose another copy.",
};

export const readCvDetails = async (input) => {
  const checked = await screenResumeUpload(input || {});
  const { text, status } = await extractResumeTextSafely(checked.bytes, checked.extension);
  const { fields } = extractCvProfile(text);
  return { name: fields.fullName || "", email: fields.email || "", phone: fields.phone || "", message: PROBLEMS[status] };
};
