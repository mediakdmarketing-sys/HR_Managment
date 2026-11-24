// Choosing an employee photo with a preview. `EmployeePhotoField` holds a photo for a record that
// is not saved yet; `EmployeePhotoEditor` changes or removes the photo of an existing employee.
import { useId, useRef, useState } from "react";
import { Camera, Save, Trash2, Upload } from "lucide-react";
import { removeEmployeePhoto, saveEmployeePhoto } from "../api/userApi";
import { setEmployeePhoto, useEmployeePhoto } from "../utils/employeePhotos";
import { MAX_PHOTO_FILE_MB, PHOTO_ACCEPT, photoErrorMessage, photoFileProblem, resizePhoto } from "../utils/profilePhoto";
import { confirmAction } from "../utils/confirm";
import { toast } from "../utils/toast";
import Avatar from "./Avatar";
import Button from "./ui/Button";

const SIZE = "h-20 w-20 rounded-full text-2xl";
const HINT = `JPG, PNG or WebP, up to ${MAX_PHOTO_FILE_MB} MB. It is cropped to a square.`;

// A file input behind a real button. `data-no-guard`: choosing a photo for an existing record is
// saved on its own, so it does not count as unsaved form input in a dialog.
const Chooser = ({ id, label, onFile, disabled, guarded }) => {
  const input = useRef(null);
  return (
    <>
      <input
        ref={input} id={id} type="file" accept={PHOTO_ACCEPT} className="sr-only" tabIndex={-1} aria-label={label}
        data-no-guard={guarded ? undefined : "true"} disabled={disabled}
        onChange={(event) => { const [file] = event.target.files; event.target.value = ""; if (file) onFile(file); }}
      />
      <Button size="sm" variant="secondary" icon={label.startsWith("Change") ? Camera : Upload} disabled={disabled} onClick={() => input.current?.click()}>{label}</Button>
    </>
  );
};

// Reads the chosen file into the small square that will be saved.
const useChosenPhoto = (apply) => {
  const [error, setError] = useState("");
  const choose = async (file) => {
    const problem = photoFileProblem(file);
    if (problem) return setError(problem);
    try {
      const resized = await resizePhoto(file);
      setError("");
      apply(resized);
    } catch (readError) {
      setError(readError.message);
    }
  };
  return { error, setError, choose };
};

export function EmployeePhotoField({ photo, onChange, name, disabled = false }) {
  const id = useId();
  const { error, setError, choose } = useChosenPhoto(onChange);
  return (
    <fieldset className="flex flex-wrap items-center gap-4" data-testid="photo-field">
      <legend className="mb-2 text-sm font-semibold text-slate-700">Profile photo (optional)</legend>
      <Avatar name={name} photo={photo} decorative={!photo} className={SIZE} />
      <div>
        <div className="flex flex-wrap gap-2">
          <Chooser id={id} guarded disabled={disabled} label={photo ? "Change photo" : "Choose photo"} onFile={choose} />
          {photo && <Button size="sm" variant="danger" icon={Trash2} disabled={disabled} onClick={() => { onChange(null); setError(""); }}>Remove photo</Button>}
        </div>
        <p className="mt-1 text-xs text-slate-500">{HINT}</p>
        {error && <p role="alert" className="mt-1 text-xs font-medium text-red-600">{error}</p>}
      </div>
    </fieldset>
  );
}

export function EmployeePhotoEditor({ employeeId, name }) {
  const id = useId();
  const current = useEmployeePhoto(employeeId);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState("");
  const { error, setError, choose } = useChosenPhoto(setPreview);

  // The shown photo changes only after the server has saved it; a failure keeps the old one.
  const save = async () => {
    setBusy("save");
    setError("");
    try {
      await saveEmployeePhoto(employeeId, preview);
      setEmployeePhoto(employeeId, preview);
      setPreview(null);
      toast.success("Profile photo saved.");
    } catch (saveError) {
      setError(photoErrorMessage(saveError));
    } finally { setBusy(""); }
  };
  const remove = async () => {
    if (!(await confirmAction("The record and the employee's documents are not affected.", { title: "Remove this profile photo?", confirmLabel: "Remove photo", tone: "danger" }))) return;
    setBusy("remove");
    setError("");
    try {
      await removeEmployeePhoto(employeeId);
      setEmployeePhoto(employeeId, null);
      toast.success("Profile photo removed.");
    } catch (removeError) {
      setError(photoErrorMessage(removeError));
    } finally { setBusy(""); }
  };

  return (
    <div className="flex flex-wrap items-center gap-4" data-testid="photo-editor">
      <Avatar name={name} photo={preview || current} className={SIZE} />
      <div className="min-w-0">
        <div className="flex flex-wrap gap-2">
          <Chooser id={id} disabled={Boolean(busy)} label={current || preview ? "Change photo" : "Upload photo"} onFile={choose} />
          {preview ? (
            <>
              <Button size="sm" icon={Save} onClick={save} loading={busy === "save"}>Save photo</Button>
              <Button size="sm" variant="ghost" disabled={Boolean(busy)} onClick={() => { setPreview(null); setError(""); }}>Cancel</Button>
            </>
          ) : current && <Button size="sm" variant="danger" icon={Trash2} onClick={remove} loading={busy === "remove"}>Remove photo</Button>}
        </div>
        <p className="mt-1 text-xs text-slate-500" role={preview ? "status" : undefined}>{preview ? "Preview: not saved yet." : HINT}</p>
        {error && <p role="alert" className="mt-1 text-xs font-medium text-red-600">{error}</p>}
      </div>
    </div>
  );
}
