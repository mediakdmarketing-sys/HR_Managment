import { firestore } from "../config/firebase.js";
import { defaultCompany } from "../utils/companyDefaults.js";
import { ASSET_KINDS, createLetterLibrary } from "./letterLibraryService.js";

const settings = firestore.collection("settings");
export const library = createLetterLibrary({
  database: { collection: (name) => firestore.collection(name), runTransaction: (work) => firestore.runTransaction(work) },
});
const APPEARANCE_DEFAULTS = {
  themeColor: "#3b7a2f",
  preset: "classic",
  headerStyle: "rule",
  footerStyle: "rule",
};

export { defaultCompany };

export const getLetterSettings = async () => {
  const [logo, signature, stamp, company, appearance] = await Promise.all([
    settings.doc(ASSET_KINDS.logo).get(),
    settings.doc(ASSET_KINDS.signature).get(),
    settings.doc(ASSET_KINDS.stamp).get(),
    settings.doc("letterCompany").get(),
    settings.doc("documentAppearance").get(),
  ]);
  return {
    logo: logo.exists ? logo.data() : null,
    signature: signature.exists ? signature.data() : null,
    stamp: stamp.exists ? stamp.data() : null,
    company: { ...defaultCompany, ...(company.exists ? company.data() : {}) },
    appearance: { ...APPEARANCE_DEFAULTS, ...(appearance.exists ? appearance.data() : {}) },
  };
};

// A new image becomes the default; the one before stays in the library.
export const saveImage = async (kind, { fileName, mime, data }, user) => {
  await library.addAsset(kind, { fileName, mime, data }, user, { makeDefault: true });
  return (await settings.doc(ASSET_KINDS[kind]).get()).data();
};

export const removeImage = async (kind, user) => {
  await library.removeDefault(kind, user);
};

export const saveCompany = async (company, user) => {
  await library.backup("letterCompany", user);
  const allowed = Object.keys(defaultCompany);
  const updates = Object.fromEntries(
    allowed.map((field) => [field, String(company[field] ?? "").trim()]),
  );
  await settings.doc("letterCompany").set(updates);
  return updates;
};

const dutyTemplates = () => firestore.collection("letterDutyTemplates");
const refuse = (message) => Object.assign(new Error(message), { statusCode: 400 });

export const listDutyTemplates = async () => {
  const snapshot = await dutyTemplates().get();
  return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })).sort((first, second) => first.name.localeCompare(second.name));
};

// One set of duties per position: saving the same position again replaces its text.
export const saveDutyTemplate = async ({ name, duties } = {}, user = {}) => {
  const position = String(name ?? "").trim().replace(/\s+/g, " ");
  const text = String(duties ?? "").trim();
  if (!position || position.length > 100) throw refuse("Enter a position of up to 100 characters.");
  if (!text || text.length > 3000) throw refuse("Enter duties of up to 3,000 characters.");
  const id = position.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "position";
  await dutyTemplates().doc(id).set({ name: position, duties: text, updatedBy: user.name || user.email || "", updatedAt: new Date().toISOString() });
  return listDutyTemplates();
};

export const saveAppearance = async (appearance, user) => {
  const themeColor = String(appearance.themeColor || "").trim();
  const preset = String(appearance.preset || "").trim();
  const headerStyle = String(appearance.headerStyle || "").trim();
  const footerStyle = String(appearance.footerStyle || "").trim();
  if (!/^#[0-9a-f]{6}$/i.test(themeColor)) {
    const error = new Error("Theme color must be a six-digit hex color.");
    error.statusCode = 400;
    throw error;
  }
  if (!["classic", "modern", "minimal"].includes(preset)) {
    const error = new Error("Choose a supported document appearance preset.");
    error.statusCode = 400;
    throw error;
  }
  if (!["rule", "plain", "accent"].includes(headerStyle) || !["rule", "plain"].includes(footerStyle)) {
    const error = new Error("Choose a supported header and footer style.");
    error.statusCode = 400;
    throw error;
  }
  const value = { themeColor, preset, headerStyle, footerStyle };
  await library.backup("documentAppearance", user);
  await settings.doc("documentAppearance").set({
    ...value,
    updatedAt: new Date().toISOString(),
  });
  return value;
};
