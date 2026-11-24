// Minimal in-memory stand-in for the parts of the Firestore Admin API used by
// createRecruitmentFirestoreService. Nothing here touches the network.
import { randomUUID } from "node:crypto";

const clone = (value) => structuredClone(value);
const isPlainObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

// Firestore set(..., { merge: true }) deep-merges nested maps.
const deepMerge = (target, source) => {
  const output = { ...target };
  for (const [key, value] of Object.entries(source)) {
    output[key] = isPlainObject(value) && isPlainObject(output[key])
      ? deepMerge(output[key], value)
      : clone(value);
  }
  return output;
};

// Options:
//   latencyMs - delay every read, to widen check-then-write windows the way network round
//               trips to real Firestore do (used by concurrency tests).
// Transactions are serialised, matching Firestore server-side transactions, which lock the
// documents they read so a conflicting transaction waits and then sees the committed write.
export const createFakeFirestore = (seed = {}, { latencyMs = 0 } = {}) => {
  const pause = () => (latencyMs ? new Promise((resolve) => setTimeout(resolve, latencyMs)) : null);
  let transactionQueue = Promise.resolve();
  const collections = new Map();
  const store = (name) => {
    if (!collections.has(name)) collections.set(name, new Map());
    return collections.get(name);
  };
  for (const [name, docs] of Object.entries(seed)) {
    for (const [id, data] of Object.entries(docs)) store(name).set(id, clone(data));
  }

  const snapshotOf = (id, data) => ({
    id,
    exists: data !== undefined,
    data: () => (data === undefined ? undefined : clone(data)),
  });

  const docRef = (collectionName, id = randomUUID().replace(/-/g, "")) => ({
    id,
    async get() { await pause(); return snapshotOf(id, store(collectionName).get(id)); },
    async set(data, options = {}) {
      const existing = store(collectionName).get(id);
      store(collectionName).set(id, options.merge && existing ? deepMerge(existing, data) : clone(data));
    },
    // Like Firestore, create refuses to replace an existing document.
    create(data) {
      if (store(collectionName).has(id)) throw Object.assign(new Error("already exists"), { code: 6 });
      store(collectionName).set(id, clone(data));
    },
    async delete() { store(collectionName).delete(id); },
    async update(patch) {
      const existing = store(collectionName).get(id);
      if (!existing) throw Object.assign(new Error("not found"), { code: 5 });
      store(collectionName).set(id, { ...existing, ...clone(patch) });
    },
  });

  const query = (collectionName, filters = [], limit = Infinity) => ({
    where(field, operator, value) {
      if (operator !== "==") throw new Error(`Fake Firestore supports only ==, got ${operator}`);
      return query(collectionName, [...filters, [field, value]], limit);
    },
    limit(count) { return query(collectionName, filters, count); },
    doc(id) { return docRef(collectionName, id); },
    async add(data) {
      const ref = docRef(collectionName, `auto-${store(collectionName).size + 1}`);
      ref.create(data);
      return ref;
    },
    async get() {
      await pause();
      const docs = [...store(collectionName).entries()]
        .filter(([, data]) => filters.every(([field, value]) => data[field] === value))
        .slice(0, limit)
        .map(([id, data]) => ({ ...snapshotOf(id, data), ref: docRef(collectionName, id) }));
      return { empty: docs.length === 0, docs, size: docs.length };
    },
  });

  return {
    collection: (name) => query(name),
    // Like Firestore's write batch: nothing is written until commit.
    batch() {
      const pending = [];
      const batch = {
        set: (ref, data, options) => { pending.push(() => ref.set(data, options)); return batch; },
        update: (ref, patch) => { pending.push(() => ref.update(patch)); return batch; },
        delete: (ref) => { pending.push(() => ref.delete()); return batch; },
        async commit() { for (const apply of pending) await apply(); },
      };
      return batch;
    },
    runTransaction(work) {
      const run = transactionQueue.then(() => {
        const transaction = {
          get: (ref) => ref.get(),
          set: (ref, data, options) => { ref.set(data, options); return transaction; },
          create: (ref, data) => { ref.create(data); return transaction; },
          update: (ref, data) => { ref.update(data); return transaction; },
          delete: (ref) => { ref.delete(); return transaction; },
        };
        return work(transaction);
      });
      transactionQueue = run.catch(() => {});
      return run;
    },
    // Test helper: raw stored data, bypassing any API-layer redaction.
    dump: (name) => Object.fromEntries([...store(name).entries()].map(([id, data]) => [id, clone(data)])),
    // Test helper: write a raw document, bypassing validation (e.g. legacy data shapes).
    put: (name, id, data) => { store(name).set(id, clone(data)); },
  };
};
