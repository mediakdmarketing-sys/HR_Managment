// HTTP handling for contract forms. Only messages meant for HR are returned; anything else is
// reported as a general failure and logged without the contract's contents.
import { hasRecentPasswordProof } from "../utils/passwordProof.js";

const proof = (req) => ({ passwordRecent: hasRecentPasswordProof(req.user) });

export const createContractController = (service) => {
  const handle = (work, status = 200) => async (req, res) => {
    try {
      return res.status(status).json({ success: true, data: await work(req) });
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message, ...(error.code ? { code: error.code } : {}) });
      console.error(`[Contracts] Request failed: ${error.code || error.name || "error"}`);
      return res.status(500).json({ success: false, message: "The contract could not be processed." });
    }
  };
  return {
    list: handle(() => service.list()),
    create: handle((req) => service.create(req.body || {}, req.user, proof(req)), 201),
    update: handle((req) => service.update(req.params.id, req.body || {}, req.user, proof(req))),
    setRenewal: handle((req) => service.setRenewal(req.params.id, req.body || {}, req.user)),
  };
};
