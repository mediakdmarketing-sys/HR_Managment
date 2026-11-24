// Several logos, signatures and department stamps, one default of each. Adding never replaces an image;
// archiving hides it from the pickers while documents that used it keep it.
import { useCallback, useEffect, useState } from "react";
import { addLetterAsset, archiveLetterAsset, getLetterAssets, setDefaultLetterAsset } from "../api/templateApi";
import { toast } from "../utils/toast";
import { formatDate } from "../utils/userTime.js";
import LoadError from "./ui/LoadError";
import { Loading } from "./ui/Loader";

const KINDS = [["logo", "Logo"], ["signature", "Signature"], ["stamp", "Department stamp"]];
const input = "mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-normal text-slate-700";
const EMPTY = { kind: "logo", name: "", owner: "", file: null };
const toBase64 = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
  reader.onerror = () => reject(new Error("The file could not be read."));
  reader.readAsDataURL(file);
});

function LetterImageLibrary({ onDefaultChanged, revision }) {
  const [assets, setAssets] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [list, setList] = useState({ loaded: false, error: "" });
  const [attempt, setAttempt] = useState(0);
  const show = useCallback((response) => {
    setAssets(Array.isArray(response.data?.data) ? response.data.data : []);
    setList({ loaded: true, error: "" });
  }, []);

  useEffect(() => {
    getLetterAssets().then(show).catch((error) => setList({ loaded: true, error: error.response?.data?.message || "The images could not be loaded." }));
  }, [show, revision, attempt]);

  const run = async (work, done, changesDefault) => {
    setBusy(true);
    try {
      show(await work());
      toast.success(done);
      if (changesDefault) await onDefaultChanged?.();
    } catch (error) {
      toast.error(error.response?.data?.message || error.message || "That did not work.");
    } finally {
      setBusy(false);
    }
  };

  const add = (event) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const { file } = form;
    if (!["image/png", "image/jpeg"].includes(file.type) || file.size > 500 * 1024) return toast.error("Choose a PNG or JPEG of 500 KB or less.");
    return run(async () => {
      const response = await addLetterAsset({ kind: form.kind, name: form.name.trim(), owner: form.owner.trim(), fileName: file.name, mime: file.type, data: await toBase64(file) });
      setForm(EMPTY);
      formElement.reset();
      return response;
    }, "Image added", true);
  };

  return (
    <section className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200/70" aria-label="Image library" data-testid="image-library">
      <h2 className="text-lg font-bold text-slate-800">Logos, signatures and stamps</h2>
      <p className="text-sm text-slate-500">Each letter can use any of these; the default is used when none is chosen.</p>
      <ul className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {assets.map((asset) => (
          <li key={asset.id} className="rounded-xl border border-slate-200 p-3" data-testid="library-image">
            <img src={`data:${asset.mime};base64,${asset.data}`} alt={asset.name} className="h-20 w-full rounded-lg bg-slate-50 object-contain" />
            <p className="mt-2 truncate text-sm font-semibold text-slate-800">{asset.name}{asset.isDefault && <span className="ml-2 rounded-full bg-teal-100 px-2 py-0.5 text-xs text-teal-800">Default</span>}</p>
            <p className="text-xs text-slate-500">
              {KINDS.find(([kind]) => kind === asset.kind)?.[1]}{asset.owner ? ` · ${asset.owner}` : ""} · added {formatDate(asset.createdAt, undefined, "en-GB")}
            </p>
            {!asset.isDefault && (
              <div className="mt-2 flex gap-2">
                <button type="button" className="action-btn" disabled={busy} onClick={() => run(() => setDefaultLetterAsset(asset.id), "Default changed", true)}>Make default</button>
                <button type="button" className="action-btn" disabled={busy} onClick={() => run(() => archiveLetterAsset(asset.id), "Image archived")}>Archive</button>
              </div>
            )}
          </li>
        ))}
        {!list.loaded && <li className="col-span-full w-full"><Loading label="Loading images…" /></li>}
        {list.loaded && !list.error && !assets.length && <li className="text-sm text-slate-500">No images yet.</li>}
      </ul>
      {list.error && <LoadError className="mt-3" message={list.error} onRetry={() => { setList({ loaded: false, error: "" }); setAttempt((count) => count + 1); }} />}
      <form onSubmit={add} className="mt-4 grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-[1fr_1.4fr_1.4fr_1.6fr_auto]">
        <label className="block text-sm font-semibold text-slate-700">
          Kind
          <select className={input} value={form.kind} onChange={(event) => setForm({ ...form, kind: event.target.value })}>
            {KINDS.map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
          </select>
        </label>
        <label className="block text-sm font-semibold text-slate-700">
          Image name
          <input className={input} value={form.name} maxLength={80} required onChange={(event) => setForm({ ...form, name: event.target.value })} />
        </label>
        <label className="block text-sm font-semibold text-slate-700">
          Person or department (optional)
          <input className={input} value={form.owner} maxLength={120} onChange={(event) => setForm({ ...form, owner: event.target.value })} />
        </label>
        <label className="block text-sm font-semibold text-slate-700">
          PNG or JPEG, up to 500 KB
          <input className={input} type="file" accept="image/png,image/jpeg" required onChange={(event) => setForm({ ...form, file: event.target.files?.[0] || null })} />
        </label>
        <button type="submit" className="action-btn" disabled={busy || !form.name.trim() || !form.file}>Add image</button>
      </form>
    </section>
  );
}

export default LetterImageLibrary;
