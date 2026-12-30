import express from "express";
import authMiddleware from "../middleware/authMiddleware.js";
import authorize from "../middleware/roleMiddleware.js";
import {
  changeLeaveStatus,
  createLeave,
  downloadLeaveAttachment,
  importLeaveCsv,
  listLeaveEmployees,
  listLeavePolicies,
  listLeaves,
  previewLeaveAllocation,
} from "../controllers/leave.controller.js";
import { createAllLinks, createLink, linkList, linkStatus, regenerateLink, revokeLink } from "../controllers/leavePortal.controller.js";

const router = express.Router();
router.use(authMiddleware);
router.get("/portal-links", authorize("HR"), linkList);
router.post("/portal-links/bulk", authorize("HR"), createAllLinks);
router.get("/portal-links/:employeeId", authorize("HR"), linkStatus);
router.post("/portal-links/:employeeId", authorize("HR"), createLink);
router.post("/portal-links/:employeeId/regenerate", authorize("HR"), regenerateLink);
router.post("/portal-links/:employeeId/revoke", authorize("HR"), revokeLink);
router.get("/policies", authorize("HR"), listLeavePolicies);
router.get("/employees", authorize("HR"), listLeaveEmployees);
router.post("/import", authorize("HR"), importLeaveCsv);
router.get("/:id/allocation", previewLeaveAllocation);
router.get("/", listLeaves);
router.post("/", authorize("HR"), createLeave);
router.get("/:id/attachment", downloadLeaveAttachment);
router.patch("/:id/status", changeLeaveStatus);
export default router;
