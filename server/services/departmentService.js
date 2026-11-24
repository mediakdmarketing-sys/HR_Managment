// Department management.
//
// The departments HR can choose from are stored in the `departments` collection (server only: the
// Firestore rules refuse every direct client access). Jobs, employees, questionnaires and the
// acknowledgement question sets keep the department as plain text, as they always did, so a
// rename here carries the new name to all of them in one operation and never leaves a record
// pointing at a name that no longer exists.
//
// Until HR changes anything, nothing is stored and the starting list in utils/departments.js is used.
// The first change writes that list to the database and then applies the change.
import { randomBytes } from "node:crypto";
import { departmentDocId, positionDocId } from "./acknowledgementQuestions.js";
import { questionnaireTargetId } from "./assessmentService.js";
import {
  canonicalDepartment, cleanDepartmentName, DEPARTMENTS, departmentKey, departmentList, departmentNameProblem,
} from "../utils/departments.js";

const COLLECTION = "departments";
const AUDIT = "departmentAuditLog";
const BATCH = 400;

const fail = (code, message, extra = {}) => Object.assign(new Error(message), { code, ...extra });
const invalid = (message) => fail("INVALID_PAYLOAD", message);
const notFound = (message) => fail("NOT_FOUND", message);
const sameName = (left, right) => cleanDepartmentName(left).toLowerCase() === cleanDepartmentName(right).toLowerCase();
const who = (user) => user?.name || user?.email || user?.uid || "HR";
const seedId = (name) => cleanDepartmentName(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const byOrder = (a, b) => (Number(a.order) || 0) - (Number(b.order) || 0) || String(a.name).localeCompare(String(b.name));

/** The names HR has listed, in their order: the stored list, or the starting list before any change. */
export const readDepartmentNames = async (database) => {
  const snapshot = await database.collection(COLLECTION).get();
  if (snapshot.empty) return [...DEPARTMENTS];
  return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })).sort(byOrder).map((row) => row.name);
};

/**
 * What a job's department may become. A blank value means "leave as it is". A listed name is stored
 * with its listed spelling. A department the job already has is kept even if it is not listed
 * (older data), and anything else is refused.
 */
export const resolveJobDepartment = async (database, value, current = "") => {
  const wanted = cleanDepartmentName(value);
  if (!wanted) return undefined;
  const names = await readDepartmentNames(database);
  const accepted = canonicalDepartment(wanted, [], names);
  if (accepted) return accepted;
  if (departmentKey(wanted) === departmentKey(current) && cleanDepartmentName(current)) return cleanDepartmentName(current);
  throw invalid(`Choose a department from the list: ${departmentList(names)}.`);
};

export const createDepartmentService = ({ database, now = () => new Date().toISOString() }) => {
  const departments = () => database.collection(COLLECTION);
  const jobsCollection = () => database.collection("recruitmentJobs");
  const read = async (collection) => (await collection.get()).docs.map((doc) => ({ id: doc.id, ...doc.data() }));

  const starting = () => DEPARTMENTS.map((name, index) => ({ id: seedId(name), name, order: index + 1, seeded: true }));

  /** Stored departments, or the starting list (not yet stored). */
  const stored = async () => {
    const rows = await read(departments());
    return rows.length ? rows.sort(byOrder) : starting();
  };

  const audit = (entry) => database.collection(AUDIT).add({ ...entry, at: now() });

  // Writes the starting list inside a transaction, when nothing is stored yet, and returns the rows.
  const rowsForWrite = async (transaction) => {
    const snapshot = await transaction.get(departments());
    if (!snapshot.empty) return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })).sort(byOrder);
    const timestamp = now();
    const rows = starting().map((row) => ({ ...row, createdAt: timestamp, updatedAt: timestamp, createdBy: "Starting list" }));
    for (const { id, ...data } of rows) transaction.set(departments().doc(id), data);
    return rows;
  };

  const requireName = (value) => {
    const problem = departmentNameProblem(value);
    if (problem) throw invalid(problem);
    return cleanDepartmentName(value);
  };

  const requireRow = async (id) => {
    const row = (await stored()).find((item) => item.id === String(id));
    if (!row) throw notFound("That department was not found.");
    return row;
  };

  // ---- where a department is used ----
  const usage = async () => {
    const [jobs, employees, questionnaires, settings] = await Promise.all([
      read(jobsCollection()),
      read(database.collection("employees")),
      read(database.collection("recruitmentQuestionnaires")),
      read(database.collection("recruitmentSettings")),
    ]);
    const sets = settings.filter((row) => /^ack_questions_(dept|pos)_/.test(row.id));
    return { jobs, employees, questionnaires, sets };
  };
  const inDepartment = (rows, name, field = "department") => rows.filter((row) => sameName(row[field], name));
  const jobSummary = (job) => ({ id: job.id, title: job.title || "", status: job.status || "Open", department: job.department || "" });

  // ---- reading ----
  const overview = async () => {
    const [rows, used] = await Promise.all([stored(), usage()]);
    const listed = rows.map((row) => {
      const jobs = inDepartment(used.jobs, row.name).map(jobSummary).sort((a, b) => a.title.localeCompare(b.title));
      return {
        id: row.id, name: row.name,
        jobCount: jobs.length,
        openJobCount: jobs.filter((job) => job.status !== "Closed").length,
        employeeCount: inDepartment(used.employees, row.name).length,
        questionnaireCount: inDepartment(used.questionnaires, row.name).length,
        jobs,
        createdAt: row.createdAt || null,
        updatedAt: row.updatedAt || null,
        updatedBy: row.updatedBy || row.createdBy || null,
      };
    });
    // Departments that jobs or employees already have but that are not on the list (older data).
    const unlistedNames = new Map();
    for (const record of [...used.jobs, ...used.employees]) {
      const name = cleanDepartmentName(record.department);
      if (name && !rows.some((row) => sameName(row.name, name)) && !unlistedNames.has(name.toLowerCase())) unlistedNames.set(name.toLowerCase(), name);
    }
    return {
      departments: listed,
      unlisted: [...unlistedNames.values()].map((name) => ({
        name, jobCount: inDepartment(used.jobs, name).length, employeeCount: inDepartment(used.employees, name).length,
      })),
      unassignedJobs: used.jobs.filter((job) => !cleanDepartmentName(job.department)).map(jobSummary).sort((a, b) => a.title.localeCompare(b.title)),
      jobs: used.jobs.map(jobSummary).sort((a, b) => a.title.localeCompare(b.title)),
      totalJobs: used.jobs.length,
      saved: (await read(departments())).length > 0,
    };
  };

  const names = async () => (await stored()).map((row) => row.name);

  // ---- creating ----
  const create = async (payload, user) => {
    const name = requireName(payload?.name);
    const timestamp = now();
    let created;
    await database.runTransaction(async (transaction) => {
      const rows = await rowsForWrite(transaction);
      const clash = rows.find((row) => departmentKey(row.name) === departmentKey(name));
      if (clash) throw fail("DUPLICATE_RECORD", `A department called "${clash.name}" already exists.`);
      const id = `dept_${randomBytes(8).toString("hex")}`;
      const order = rows.reduce((max, row) => Math.max(max, Number(row.order) || 0), 0) + 1;
      created = { id, name, order, createdAt: timestamp, updatedAt: timestamp, createdBy: who(user), updatedBy: who(user) };
      const data = { name, order, createdAt: timestamp, updatedAt: timestamp, createdBy: who(user), updatedBy: who(user) };
      transaction.set(departments().doc(id), data);
    });
    await audit({ action: "created", departmentId: created.id, to: name, by: who(user) });
    return { department: created, message: `Department "${name}" was created. It is now available when you create or edit a job.` };
  };

  // ---- renaming ----
  // Every record that holds the old name moves to the new one: jobs, employees, questionnaires and
  // acknowledgement question sets. Candidate applications and assessments already taken are not touched.
  const writeInBatches = async (operations) => {
    for (let start = 0; start < operations.length; start += BATCH) {
      const batch = database.batch();
      for (const apply of operations.slice(start, start + BATCH)) apply(batch);
      await batch.commit();
    }
  };

  const planRename = async (from, to) => {
    const used = await usage();
    const operations = [];
    const counts = { jobs: 0, employees: 0, questionnaires: 0, questionSets: 0 };
    for (const job of inDepartment(used.jobs, from)) {
      counts.jobs += 1;
      operations.push((batch) => batch.update(jobsCollection().doc(job.id), { department: to }));
    }
    for (const employee of inDepartment(used.employees, from)) {
      counts.employees += 1;
      operations.push((batch) => batch.update(database.collection("employees").doc(employee.id), { department: to }));
    }
    const reservations = database.collection("recruitmentUniqueKeys");
    for (const row of inDepartment(used.questionnaires, from)) {
      counts.questionnaires += 1;
      operations.push((batch) => batch.update(database.collection("recruitmentQuestionnaires").doc(row.id), { department: to }));
      if (row.publishedVersion && !row.archived) {
        // The published questionnaire's claim on "this department and position" follows the new name.
        const oldId = questionnaireTargetId(row.department, row.position);
        const newId = questionnaireTargetId(to, row.position);
        const taken = await reservations.doc(newId).get();
        if (taken.exists && taken.data().recordId !== row.id) {
          throw fail("DUPLICATE_RECORD", `Another published questionnaire already covers ${row.position || "the whole department"} under the name "${to}". Archive it first.`);
        }
        operations.push((batch) => {
          batch.delete(reservations.doc(oldId));
          batch.set(reservations.doc(newId), { collection: "recruitmentQuestionnaires", recordId: row.id, createdAt: now() });
        });
      }
    }
    const settings = database.collection("recruitmentSettings");
    for (const set of inDepartment(used.sets, from)) {
      counts.questionSets += 1;
      const newId = set.position ? positionDocId(to, set.position) : departmentDocId(to);
      if (newId !== set.id && (await settings.doc(newId).get()).exists) {
        throw fail("DUPLICATE_RECORD", `Acknowledgement questions already exist for "${to}". Remove them first, then rename.`);
      }
      const { id, ...data } = set;
      operations.push((batch) => {
        batch.set(settings.doc(newId), { ...data, key: newId, department: to });
        if (newId !== id) batch.delete(settings.doc(id));
      });
    }
    return { operations, counts };
  };

  const rename = async (id, payload, user) => {
    const name = requireName(payload?.name);
    const row = await requireRow(id);
    const others = (await stored()).filter((item) => item.id !== row.id);
    const clash = others.find((item) => departmentKey(item.name) === departmentKey(name));
    if (clash) throw fail("DUPLICATE_RECORD", `A department called "${clash.name}" already exists.`);
    if (row.name === name) return { department: row, changed: false, counts: { jobs: 0, employees: 0, questionnaires: 0, questionSets: 0 }, message: `The department is already called "${name}". Nothing was changed.` };

    const { operations, counts } = await planRename(row.name, name);
    await writeInBatches(operations);
    const timestamp = now();
    let saved;
    await database.runTransaction(async (transaction) => {
      const rows = await rowsForWrite(transaction);
      const current = rows.find((item) => item.id === row.id);
      if (!current) throw notFound("That department was not found.");
      if (rows.some((item) => item.id !== row.id && departmentKey(item.name) === departmentKey(name))) {
        throw fail("DUPLICATE_RECORD", `A department called "${name}" already exists.`);
      }
      const data = { ...current }; delete data.id;
      saved = { ...current, name, updatedAt: timestamp, updatedBy: who(user) };
      transaction.set(departments().doc(row.id), { ...data, name, updatedAt: timestamp, updatedBy: who(user) });
    });
    await audit({ action: "renamed", departmentId: row.id, from: row.name, to: name, counts, by: who(user) });
    const moved = [counts.jobs && `${counts.jobs} job${counts.jobs === 1 ? "" : "s"}`, counts.employees && `${counts.employees} employee${counts.employees === 1 ? "" : "s"}`].filter(Boolean);
    return {
      department: saved, changed: true, counts,
      message: `"${row.name}" is now "${name}".${moved.length ? ` Updated ${moved.join(" and ")}.` : ""}`,
    };
  };

  // ---- deleting ----
  const remove = async (id, user) => {
    const row = await requireRow(id);
    const used = await usage();
    const jobs = inDepartment(used.jobs, row.name).map(jobSummary).sort((a, b) => a.title.localeCompare(b.title));
    const employees = inDepartment(used.employees, row.name).length;
    const questionnaires = inDepartment(used.questionnaires, row.name).length + inDepartment(used.sets, row.name).length;
    if (jobs.length || employees || questionnaires) {
      const parts = [
        jobs.length && `${jobs.length} job${jobs.length === 1 ? " is" : "s are"} assigned to it (${jobs.slice(0, 5).map((job) => job.title).join(", ")}${jobs.length > 5 ? ", …" : ""})`,
        employees && `${employees} employee${employees === 1 ? " is" : "s are"} in it`,
        questionnaires && `${questionnaires} questionnaire or question set${questionnaires === 1 ? " uses" : "s use"} it`,
      ].filter(Boolean);
      throw fail("DEPARTMENT_IN_USE", `"${row.name}" cannot be deleted: ${parts.join("; ")}. Move ${jobs.length ? "the jobs" : "them"} to another department first.`, {
        details: { jobs, employeeCount: employees, questionnaireCount: questionnaires },
      });
    }
    await database.runTransaction(async (transaction) => {
      await rowsForWrite(transaction);
      transaction.delete(departments().doc(row.id));
    });
    await audit({ action: "deleted", departmentId: row.id, from: row.name, by: who(user) });
    return { deleted: true, message: `Department "${row.name}" was deleted.` };
  };

  // ---- job assignments ----
  const target = async (departmentId) => {
    const row = (await stored()).find((item) => item.id === String(departmentId ?? ""));
    if (!row) throw invalid("Choose a department from the list.");
    return row;
  };

  const moveJob = async (jobId, departmentId, user) => {
    const to = await target(departmentId);
    const ref = jobsCollection().doc(String(jobId));
    const snapshot = await ref.get();
    if (!snapshot.exists) throw notFound("That job was not found.");
    const job = snapshot.data();
    if (sameName(job.department, to.name) && job.department === to.name) {
      return { job: jobSummary({ id: ref.id, ...job }), changed: false, message: `"${job.title}" is already in ${to.name}.` };
    }
    await ref.update({ department: to.name, updatedAt: now() });
    await audit({ action: "job-moved", jobId: ref.id, jobTitle: job.title || "", from: job.department || null, to: to.name, by: who(user) });
    return {
      job: jobSummary({ id: ref.id, ...job, department: to.name }), changed: true,
      message: `"${job.title}" now belongs to ${to.name}${job.department ? ` (was ${job.department})` : ""}.`,
    };
  };

  const reassignJobs = async (fromId, payload, user) => {
    const from = await requireRow(fromId);
    const to = await target(payload?.toDepartmentId);
    if (to.id === from.id) throw invalid("Choose a different department to move the jobs to.");
    const jobs = inDepartment(await read(jobsCollection()), from.name);
    const timestamp = now();
    await writeInBatches(jobs.map((job) => (batch) => batch.update(jobsCollection().doc(job.id), { department: to.name, updatedAt: timestamp })));
    if (jobs.length) await audit({ action: "jobs-reassigned", from: from.name, to: to.name, jobIds: jobs.map((job) => job.id), by: who(user) });
    return {
      moved: jobs.length,
      message: jobs.length ? `${jobs.length} job${jobs.length === 1 ? "" : "s"} moved from ${from.name} to ${to.name}.` : `${from.name} has no jobs to move.`,
    };
  };

  return { overview, names, create, rename, remove, moveJob, reassignJobs };
};
