// Sets the approved department on each of the 18 jobs (services/jobDepartmentPlan.js).
// Nothing is written unless --apply is given, and a real (live) Firebase project is refused
// unless --allow-live-firebase is also given. Run it only after the owner has approved it for live.
//   node scripts/applyJobDepartments.mjs                 (dry run: shows what would change)
//   node scripts/applyJobDepartments.mjs --apply         (writes; emulators only unless --allow-live-firebase)
// It changes only each job's `department` (and `updatedAt`). It never changes titles, status,
// candidates, applications or questionnaires, and it never deletes or closes a job.
import "dotenv/config";
import { pathToFileURL } from "node:url";
import { createDepartmentService } from "../services/departmentService.js";
import { matchJobsToPlan } from "../services/jobDepartmentPlan.js";

export const applyJobDepartments = async ({ database, apply = false, user = { name: "Department assignment script" } }) => {
  const service = createDepartmentService({ database });
  const overview = await service.overview();
  const listed = new Map(overview.departments.map((department) => [department.name.toLowerCase(), department]));
  const jobs = (await database.collection("recruitmentJobs").get()).docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  const { matched, missing, extra } = matchJobsToPlan(jobs);
  const absent = [...new Set(matched.map((item) => item.department))].filter((name) => !listed.has(name.toLowerCase()));
  const changes = matched.map(({ job, department }) => ({ id: job.id, title: job.title, from: job.department || null, to: department, change: (job.department || "") !== department }));
  const result = { apply, departmentsToAdd: absent, jobs: changes, missing, notInPlan: extra.map((job) => job.title), written: 0 };
  if (!apply) return result;
  if (missing.length) throw new Error(`These jobs are not in the database, so nothing was written: ${missing.join("; ")}`);
  for (const name of absent) await service.create({ name }, user);
  const fresh = new Map((await service.overview()).departments.map((department) => [department.name.toLowerCase(), department]));
  for (const change of changes.filter((item) => item.change)) {
    await service.moveJob(change.id, fresh.get(change.to.toLowerCase()).id, user);
    result.written += 1;
  }
  return result;
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { assertFirebaseTargetAllowed } = await import("../utils/runtimeEnvironment.js");
  const apply = process.argv.includes("--apply");
  if (apply) assertFirebaseTargetAllowed();
  const { firestore } = await import("../config/firebase.js");
  const result = await applyJobDepartments({ database: firestore, apply });
  console.log(JSON.stringify(result, null, 2));
  process.exit(0);
}
