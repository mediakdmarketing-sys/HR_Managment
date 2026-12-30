// Edit a candidate in a popup: from the candidate list and from the profile page. Saving uses the
// same candidate update as before; the name is required and the email must look like one.
import { useState } from "react";
import { toast } from "../utils/toast";
import Button from "./ui/Button";
import Modal from "./ui/Modal";
import { PROFILE_GROUPS, profileDraftOf, profileErrors } from "../utils/candidateProfile";
import { candidateDisplayName } from "../utils/candidateName";

const input = "w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-100";

export default function CandidateEditModal({ candidate, onSave, onClose }) {
  const [draft, setDraft] = useState(() => profileDraftOf(candidate));
  const [errors, setErrors] = useState({});
  const [failure, setFailure] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    if (saving) return;
    const found = profileErrors(draft);
    setErrors(found);
    setFailure("");
    if (Object.keys(found).length) return;
    setSaving(true);
    try {
      await onSave(draft);
      toast.success("Candidate saved");
      onClose();
    } catch (error) {
      setFailure(error.response?.data?.message || error.message || "The candidate could not be saved.");
      setSaving(false);
    }
  };

  return (
    <Modal
      title={`Edit ${candidateDisplayName(candidate)}`}
      description="Update contact and professional details."
      size="lg"
      busy={saving}
      onClose={onClose}
      footer={<>
        <Button variant="secondary" data-dismiss onClick={onClose} disabled={saving}>Cancel</Button>
        <Button type="submit" form="candidate-edit" loading={saving}>Save profile</Button>
      </>}
    >
      <form id="candidate-edit" onSubmit={submit} noValidate className="space-y-5">
        {failure && <p role="alert" className="alert alert-error">{failure}</p>}
        {PROFILE_GROUPS.map((group) => (
          <fieldset key={group.title}>
            <legend className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-500">{group.title}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {group.fields.map(([key, label]) => (
                <label key={key} className="block">
                  <span className="mb-1 block text-xs font-semibold text-slate-600">{label}{key === "name" && " *"}</span>
                  <input
                    type={key === "email" ? "email" : "text"}
                    value={draft[key] || ""}
                    onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
                    aria-invalid={Boolean(errors[key]) || undefined}
                    className={`${input} ${errors[key] ? "border-red-300" : ""}`}
                  />
                  {errors[key] && <span role="alert" className="mt-1 block text-xs text-red-700">{errors[key]}</span>}
                </label>
              ))}
            </div>
          </fieldset>
        ))}
      </form>
    </Modal>
  );
}
