// The library behind letters and contracts: several logos, signatures and department stamps with one
// default of each, named letter templates with versions, and a copy of what each issued document used.
// Nothing here is overwritten or deleted: an image is only archived (hidden from the pickers), a template
// save adds a version, and settings are copied aside before they change.
export const ASSET_KINDS = { logo: "letterLogo", signature: "letterSignature", stamp: "letterStamp" };
export const DOCUMENT_TYPES = ["offer", "service", "contract"];
const ASSETS = "letterAssets";
const TEMPLATES = "letterTemplates";
const VERSIONS = "letterTemplateVersions";
const ISSUED = "issuedLetters";
const ID = /^[A-Za-z0-9_-]{1,128}$/;

const failure = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const plain = (value) => JSON.parse(JSON.stringify(value));
const clean = (value, max, label, required = false) => {
  const text = String(value ?? "").replace(/\r\n/g, "\n").trim();
  if (required && !text) throw failure(400, `${label} is required`);
  if (text.length > max) throw failure(400, `${label} must be ${max} characters or fewer`);
  return text;
};
// The words of a letter: field names and text only.
const fieldsOf = (input) => {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw failure(400, "The letter's details are required");
  const entries = Object.entries(input);
  if (entries.length > 80) throw failure(400, "Too many letter fields");
  return Object.fromEntries(entries.map(([key, value]) => {
    if (!/^[A-Za-z][A-Za-z0-9]{0,40}$/.test(key)) throw failure(400, "Unknown letter field");
    if (typeof value === "boolean") return [key, value];
    return [key, clean(value, 20000, key)];
  }));
};
const assetChoice = (input = {}) => Object.fromEntries(Object.keys(ASSET_KINDS).map((kind) => {
  const id = String(input?.[`${kind}Id`] ?? "");
  if (id && id !== "none" && !ID.test(id)) throw failure(400, "Choose a listed image");
  return [`${kind}Id`, id];
}));

export const createLetterLibrary = ({ database, now = () => new Date().toISOString() }) => {
  const collection = (name) => database.collection(name);
  const settings = (name) => collection("settings").doc(name);
  const actor = (user) => user?.name || user?.email || "HR";
  const read = async (reference) => { const snapshot = await reference.get(); return snapshot.exists ? snapshot.data() : null; };
  const write = (reference, value) => database.runTransaction(async (transaction) => { transaction.set(reference, plain(value)); });
  const all = async (name) => (await collection(name).get()).docs.map((doc) => ({ ...doc.data(), id: doc.id }));

  /** A copy of a settings document, kept before it changes. */
  const backup = async (name, user) => {
    const value = await read(settings(name));
    if (value) await write(collection("settingsBackups").doc(), { document: name, value, at: now(), by: actor(user) });
  };

  const newAsset = async (kind, image, user) => {
    const reference = collection(ASSETS).doc();
    await write(reference, {
      kind, name: image.name || image.fileName, owner: image.owner || "", fileName: image.fileName, mime: image.mime, data: image.data,
      createdAt: image.updatedAt || now(), createdBy: image.updatedBy || actor(user), archived: false,
    });
    return reference.id;
  };

  // An image saved before the library existed is listed in it, unchanged.
  const adoptCurrent = async () => {
    for (const [kind, name] of Object.entries(ASSET_KINDS)) {
      const current = await read(settings(name));
      if (current?.data && !current.assetId) await write(settings(name), { ...current, assetId: await newAsset(kind, current, { name: current.updatedBy }) });
    }
  };

  const defaults = async () => Object.fromEntries(await Promise.all(Object.entries(ASSET_KINDS).map(async ([kind, name]) => [kind, (await read(settings(name)))?.assetId || ""])));

  const listAssets = async () => {
    await adoptCurrent();
    const chosen = await defaults();
    return (await all(ASSETS))
      .filter((asset) => !asset.archived)
      .map((asset) => ({ ...asset, isDefault: chosen[asset.kind] === asset.id }))
      .sort((a, b) => a.kind.localeCompare(b.kind) || String(a.createdAt).localeCompare(String(b.createdAt)));
  };

  const assetOf = async (id) => {
    const asset = ID.test(String(id || "")) ? await read(collection(ASSETS).doc(id)) : null;
    if (!asset) throw failure(404, "The image was not found");
    return { ...asset, id };
  };

  const setDefault = async (id, user) => {
    await adoptCurrent();
    const asset = await assetOf(id);
    if (asset.archived) throw failure(409, "An archived image cannot be the default");
    const name = ASSET_KINDS[asset.kind];
    await backup(name, user);
    await write(settings(name), { fileName: asset.fileName, mime: asset.mime, data: asset.data, assetId: id, updatedBy: actor(user), updatedAt: now() });
  };

  /** `image` has already been checked. It becomes the default when asked, or when there is none. */
  const addAsset = async (kind, image, user, { makeDefault = false } = {}) => {
    if (!ASSET_KINDS[kind]) throw failure(400, "Choose logo, signature or stamp");
    await adoptCurrent();
    const id = await newAsset(kind, { ...image, name: clean(image.name, 80, "Name"), owner: clean(image.owner, 120, "Person or department"), updatedAt: now(), updatedBy: actor(user) }, user);
    if (makeDefault || !(await defaults())[kind]) await setDefault(id, user);
    return id;
  };

  const archive = async (id, user) => {
    const asset = await assetOf(id);
    if ((await defaults())[asset.kind] === id) throw failure(409, "Choose another default before archiving this image");
    const { id: key, ...stored } = asset;
    await write(collection(ASSETS).doc(key), { ...stored, archived: true, archivedAt: now(), archivedBy: actor(user) });
  };

  /** Stops using a default image. It stays in the library. */
  const removeDefault = async (kind, user) => {
    await adoptCurrent();
    await backup(ASSET_KINDS[kind], user);
    await settings(ASSET_KINDS[kind]).delete();
  };

  const listTemplates = async () => (await all(TEMPLATES)).sort((a, b) => a.name.localeCompare(b.name));

  // Saving under the same name makes a new version; earlier versions are kept.
  const saveTemplate = async ({ type, name, fields, appearance, assets } = {}, user) => {
    if (!DOCUMENT_TYPES.includes(type)) throw failure(400, "Choose the kind of document");
    const title = clean(name, 80, "Template name", true);
    const id = `${type}-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "template"}`;
    const content = { type, name: title, fields: fieldsOf(fields), appearance: fieldsOf(appearance || {}), assets: assetChoice(assets) };
    const reference = collection(TEMPLATES).doc(id);
    return database.runTransaction(async (transaction) => {
      const current = (await transaction.get(reference)).data() || null;
      const next = plain({ ...content, version: (current?.version || 0) + 1, updatedAt: now(), updatedBy: actor(user) });
      if (current) transaction.set(collection(VERSIONS).doc(`${id}_v${current.version}`), current);
      transaction.set(reference, next);
      return { id, ...next };
    });
  };

  /** The company details, look and images a document is made with, as they are now. */
  const snapshot = async (assets, user) => {
    await adoptCurrent();
    const chosen = assetChoice(assets);
    const current = await defaults();
    return plain({
      company: (await read(settings("letterCompany"))) || {},
      appearance: (await read(settings("documentAppearance"))) || {},
      ...Object.fromEntries(Object.keys(ASSET_KINDS).map((kind) => [`${kind}Id`, chosen[`${kind}Id`] === "none" ? "" : chosen[`${kind}Id`] || current[kind]])),
      at: now(), by: actor(user),
    });
  };

  const issue = async ({ employeeId, type, fields, assets } = {}, user) => {
    if (!ID.test(String(employeeId || ""))) throw failure(400, "Choose the employee");
    if (!DOCUMENT_TYPES.includes(type)) throw failure(400, "Choose the kind of document");
    const reference = collection(ISSUED).doc();
    const record = { employeeId, type, fields: fieldsOf(fields), snapshot: await snapshot(assets, user), issuedAt: now(), issuedBy: actor(user) };
    await write(reference, record);
    return { id: reference.id, ...record };
  };

  const listIssued = async (employeeId) => {
    if (!ID.test(String(employeeId || ""))) throw failure(400, "Choose the employee");
    return (await collection(ISSUED).where("employeeId", "==", employeeId).get()).docs
      .map((doc) => ({ ...doc.data(), id: doc.id }))
      .sort((a, b) => String(b.issuedAt).localeCompare(String(a.issuedAt)));
  };

  /** Archived images included: an old document must still print with what it used. */
  const imagesByIds = async (ids) => Promise.all(ids.filter((id) => ID.test(id)).slice(0, 6).map(assetOf));

  return { backup, listAssets, addAsset, setDefault, archive, removeDefault, listTemplates, saveTemplate, snapshot, issue, listIssued, imagesByIds };
};
