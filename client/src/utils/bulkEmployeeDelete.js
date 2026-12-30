// Logic behind "delete selected employees". It adds no deletion rules of its own: every employee is
// removed through the same single-employee profile deletion as the row Delete button, so the
// server still checks HR permission, a fresh password, linked records (again, inside the
// deletion) and writes the audit entry. This file only decides what to send and records what
// happened to each employee.

export const RESULT = {
  DELETED: "deleted",
  BLOCKED: "blocked",
  FAILED: "failed",
  NOT_PROCESSED: "not_processed",
};

export const RESULT_LABEL = {
  [RESULT.DELETED]: "Deleted",
  [RESULT.BLOCKED]: "Blocked",
  [RESULT.FAILED]: "Failed",
  [RESULT.NOT_PROCESSED]: "Not processed",
};

const PREVIEW_REMOVED_WITH_PROFILE = ["PROFILE_PHOTO", "NOTIFICATIONS", "LOGIN_ACCESS"];

/**
 * Turns one employee's deletion-impact preview into "eligible" (nothing links to the profile),
 * "blocked" (linked records) or "unchecked" (the preview failed or was not understood: such an
 * employee is never deleted).
 */
export const classifyPreview = (impact, failureMessage = "") => {
  const direct = impact?.directDelete;
  if (!direct || typeof direct.allowed !== "boolean") {
    return { state: "unchecked", reason: failureMessage || "The employee's records could not be checked." };
  }
  if (!direct.allowed) {
    return {
      state: "blocked",
      reason: direct.reason || "This employee has linked records.",
      blockers: Array.isArray(direct.blockers) ? direct.blockers : [],
    };
  }
  const categories = impact.categories || {};
  const removes = ["Employee profile"];
  for (const id of PREVIEW_REMOVED_WITH_PROFILE) {
    const category = categories[id];
    if (category?.count > 0) {
      removes.push(id === "LOGIN_ACCESS" ? "Sign-in account" : `${category.name}: ${category.count}`);
    }
  }
  return { state: "eligible", removes };
};

export const summarize = (results) => {
  const totals = { total: 0, deleted: 0, blocked: 0, failed: 0, not_processed: 0 };
  for (const result of Object.values(results)) {
    totals.total += 1;
    if (result.status in totals) totals[result.status] += 1;
  }
  return totals;
};

/**
 * Deletes the given employees one after another, never in parallel: a failure for one employee
 * is recorded for that employee and the next one still runs.
 *
 * - `deleteOne(id)` performs the single-employee deletion and rejects with the server's failure.
 * - `isReauth(failure)` / `isLinked(failure)` classify a rejection.
 * - `shouldStop()` is checked before each employee (the Stop button).
 * - `onResult(id, result)` receives every status change, including { status: "deleting" }.
 *
 * When the server says the password confirmation has expired, nothing was deleted for that
 * employee; it and all remaining employees are reported as not processed and `reauthNeeded` is
 * true so the caller can ask for the password again and run the rest.
 */
export const runBulkDeletion = async ({ ids, deleteOne, isReauth, isLinked, shouldStop = () => false, describeFailure, onResult = () => {} }) => {
  const results = {};
  const record = (id, result) => {
    results[id] = result;
    onResult(id, result);
  };
  let reauthNeeded = false;
  let stopped = false;

  for (const id of [...new Set(ids)]) {
    if (!reauthNeeded && !stopped && shouldStop()) stopped = true;
    if (reauthNeeded || stopped) {
      record(id, {
        status: RESULT.NOT_PROCESSED,
        message: reauthNeeded ? "Password confirmation expired before this employee was reached. Nothing was deleted." : "Stopped before this employee was reached. Nothing was deleted.",
      });
      continue;
    }
    onResult(id, { status: "deleting" });
    try {
      const outcome = await deleteOne(id);
      const partial = outcome?.success === false || outcome?.complete === false;
      record(id, {
        status: RESULT.DELETED,
        message: partial ? "Deleted, but some clean-up did not finish. Check the employee's sign-in account, photo or notifications." : "Deleted.",
        partial,
      });
    } catch (failure) {
      if (isReauth(failure)) {
        reauthNeeded = true;
        record(id, { status: RESULT.NOT_PROCESSED, message: "Password confirmation expired. Nothing was deleted for this employee." });
      } else if (isLinked(failure)) {
        record(id, { status: RESULT.BLOCKED, message: describeFailure(failure), blockers: failure?.blockers || [] });
      } else {
        record(id, { status: RESULT.FAILED, message: describeFailure(failure) });
      }
    }
  }
  return { results, reauthNeeded, stopped };
};
