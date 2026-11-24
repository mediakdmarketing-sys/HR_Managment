// The images, saved templates and issued letters behind the editor. A document that was saved or issued
// keeps the company details, look and images it was made with, until HR chooses today's instead.
import { useEffect, useState } from "react";
import { getIssuedLetters, getLetterAssets, getLetterImages, getLetterTemplates } from "../api/templateApi";
import { DEFAULT_COMPANY } from "./companyDefaults";

const list = (response) => (Array.isArray(response?.data?.data) ? response.data.data : []);
const NOTHING = { logoId: "", signatureId: "", stampId: "" };
const idsOf = (snapshot) => ({ logoId: snapshot?.logoId || "none", signatureId: snapshot?.signatureId || "none", stampId: snapshot?.stampId || "none" });

export function useLetterLibrary({ settings, snapshot: savedSnapshot, employeeId, type }) {
  const [assets, setAssets] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [issued, setIssued] = useState([]);
  const [snapshot, setSnapshot] = useState(savedSnapshot || null);
  const [chosen, setChosen] = useState(savedSnapshot ? idsOf(savedSnapshot) : NOTHING);
  const [older, setOlder] = useState([]); // archived images an old document used

  useEffect(() => {
    let active = true;
    const keep = (set) => (response) => { if (active) set(list(response)); };
    getLetterAssets().then(keep(setAssets)).catch(() => {});
    getLetterTemplates().then(keep(setTemplates)).catch(() => {});
    if (type !== "contract") getIssuedLetters(employeeId).then(keep(setIssued)).catch(() => {});
    return () => { active = false; };
  }, [employeeId, type]);

  const known = [...assets, ...older];
  const missing = Object.values(chosen).filter((id) => id && id !== "none" && !known.some((asset) => asset.id === id)).join(",");
  useEffect(() => {
    if (!missing) return undefined;
    let active = true;
    getLetterImages(missing.split(",")).then((response) => { if (active) setOlder((current) => [...current, ...list(response)]); }).catch(() => {});
    return () => { active = false; };
  }, [missing]);

  const image = (kind) => {
    const id = chosen[`${kind}Id`];
    if (id === "none") return null;
    return id ? known.find((asset) => asset.id === id) || null : settings[kind] || null;
  };

  const look = {
    company: snapshot ? { ...DEFAULT_COMPANY, ...snapshot.company } : settings.company,
    appearance: snapshot ? { ...settings.appearance, ...snapshot.appearance } : settings.appearance,
    logo: image("logo"),
    signature: image("signature"),
    stamp: image("stamp"),
  };

  return {
    assets, templates, setTemplates, issued, setIssued, chosen, look,
    fromSaved: Boolean(snapshot),
    choose: (kind, id) => setChosen((current) => ({ ...current, [`${kind}Id`]: id })),
    useSnapshot: (next) => { setSnapshot(next); setChosen(next ? idsOf(next) : NOTHING); },
  };
}
