import express from "express";
import authMiddleware from "../middleware/authMiddleware.js";
import authorize from "../middleware/roleMiddleware.js";
import {
  createTransaction,
  deleteTransaction,
  listTransactions,
  updateTransaction,
} from "../controllers/expense.controller.js";
import requirePermission from "../middleware/permissionMiddleware.js";

const router = express.Router();
router.use(authMiddleware, authorize("HR"), requirePermission("payroll"));
router.get("/", listTransactions);
router.post("/", createTransaction);
router.patch("/:id", updateTransaction);
router.delete("/:id", deleteTransaction);
export default router;
