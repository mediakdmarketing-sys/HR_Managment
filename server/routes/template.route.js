import express from "express";
import authMiddleware from "../middleware/authMiddleware.js";
import authorize from "../middleware/roleMiddleware.js";
import {
  addAsset,
  archiveAsset,
  issueLetter,
  listAssets,
  listImages,
  listIssued,
  listTemplates,
  saveTemplate,
  setDefaultAsset,
  getLetterhead,
  getSettings,
  listDutyTemplates,
  removeImage,
  saveAppearance,
  saveCompany,
  saveDutyTemplate,
  saveImage,
} from "../controllers/template.controller.js";
import { createContractController } from "../controllers/contract.controller.js";
import { createContractService } from "../services/contractService.js";
import { firestore } from "../config/firebase.js";
import { library } from "../services/templateService.js";
import requirePermission from "../middleware/permissionMiddleware.js";

const router = express.Router();
// Resolved on first use, so the server can start before Firebase is configured.
const contracts = createContractController(createContractService({
  database: { collection: (name) => firestore.collection(name), runTransaction: (work) => firestore.runTransaction(work) },
  // A saved contract keeps the company details, look and images it was made with.
  snapshot: (assets, user) => library.snapshot(assets, user),
}));
router.use(authMiddleware);
router.get("/letterhead", getLetterhead);
router.use(authorize("HR"));
router.get("/settings", getSettings);
const managesSettings = requirePermission("settings");
router.get("/duty-templates", listDutyTemplates);
router.put("/duty-templates", managesSettings, saveDutyTemplate);
router.get("/assets", listAssets);
router.post("/assets", managesSettings, addAsset);
router.put("/assets/:id/default", managesSettings, setDefaultAsset);
router.put("/assets/:id/archive", managesSettings, archiveAsset);
router.get("/images", listImages);
router.get("/letter-templates", listTemplates);
router.put("/letter-templates", managesSettings, saveTemplate);
router.get("/issued", listIssued);
router.post("/issued", issueLetter);
router.put("/logo", managesSettings, saveImage("logo"));
router.put("/signature", managesSettings, saveImage("signature"));
router.delete("/signature", managesSettings, removeImage("signature"));
router.put("/company", managesSettings, saveCompany);
router.put("/appearance", managesSettings, saveAppearance);
router.get("/contracts", contracts.list);
router.post("/contracts", contracts.create);
router.put("/contracts/:id", contracts.update);
router.post("/contracts/:id/renewal", contracts.setRenewal);
export default router;
