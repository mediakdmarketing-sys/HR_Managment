/**
 * Department management, mounted by index.js at /api/departments.
 *
 * Every request needs a signed-in HR user (as for the rest of the HR API). Anyone signed in can read
 * the list, because job and employee forms need it. Creating, renaming, deleting and moving jobs
 * needs the "settings" permission, so an HR account limited to other work cannot change departments.
 */
import express from "express";
import authenticate from "../middleware/authMiddleware.js";
import requirePermission from "../middleware/permissionMiddleware.js";
import { hasPermission } from "../utils/permissions.js";
import { firestore } from "../config/firebase.js";
import { createDepartmentService } from "../services/departmentService.js";
import { redactJsonResponses } from "../utils/mailSecurity.js";

const router = express.Router();
router.use(authenticate);
router.use(redactJsonResponses);

const manage = requirePermission("settings");
const service = createDepartmentService({ database: firestore });

const STATUS = { INVALID_PAYLOAD: 400, NOT_FOUND: 404, DUPLICATE_RECORD: 409, DEPARTMENT_IN_USE: 409 };
const handle = (work, created = false) => async (req, res) => {
  try {
    res.status(created ? 201 : 200).json({ success: true, data: await work(req) });
  } catch (error) {
    const status = STATUS[error.code];
    if (!status) console.error(`[Departments] ${error.code || error.message}`);
    res.status(status || 500).json({
      success: false,
      code: status ? error.code : undefined,
      message: status ? error.message : "The department request failed.",
      ...(error.details ? { details: error.details } : {}),
    });
  }
};

// `canManage` lets the screen hide the buttons an account may not use (the server still refuses them).
router.get("/", handle(async (req) => ({ ...(await service.overview()), canManage: hasPermission(req.user, "settings") })));
router.post("/", manage, handle((req) => service.create(req.body, req.user), true));
router.put("/jobs/:jobId", manage, handle((req) => service.moveJob(req.params.jobId, req.body?.departmentId, req.user)));
router.put("/:id", manage, handle((req) => service.rename(req.params.id, req.body, req.user)));
router.post("/:id/reassign-jobs", manage, handle((req) => service.reassignJobs(req.params.id, req.body, req.user)));
router.delete("/:id", manage, handle((req) => service.remove(req.params.id, req.user)));

export default router;
