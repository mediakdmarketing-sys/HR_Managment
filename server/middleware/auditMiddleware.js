// One record in `adminAuditLog` for every change a signed-in user makes (approvals, rejections,
// deletions, settings, exports): who, which action, which records and the outcome. Request
// bodies are never stored — only the names of the fields sent and a short decision value.
import { writeAuditEntry } from "../services/auditService.js";

const CHANGES = new Set(["POST", "PUT", "PATCH", "DELETE"]);
// Reads that take data out of the system.
const AUDITED_READS = /export/i;
// Frequent housekeeping that changes no HR record.
const IGNORED = /(\/read|\/mark-all-read|\/read-all|\/preview|\/sync)$/i;
const DECISION_FIELDS = ["status", "decision", "verificationStatus", "action"];

export const auditEntryFor = (req, statusCode) => {
  const route = `${req.baseUrl || ""}${req.route?.path && req.route.path !== "/" ? req.route.path : ""}`;
  const decision = {};
  for (const field of DECISION_FIELDS) {
    const value = req.body?.[field];
    if (typeof value === "string" && value.length <= 40) decision[field] = value;
  }
  return {
    action: `${req.method} ${route}`,
    performedBy: req.user?.name || req.user?.email || "Unknown",
    actorUid: req.user?.uid || req.user?.id || null,
    target: { ...req.params },
    decision,
    fields: req.body && typeof req.body === "object" ? Object.keys(req.body).slice(0, 40) : [],
    statusCode,
    ip: req.ip || null,
  };
};

const shouldRecord = (req, statusCode) => {
  if (!req.user || statusCode >= 400) return false;
  const path = `${req.baseUrl || ""}${req.path || ""}`;
  if (IGNORED.test(path)) return false;
  return CHANGES.has(req.method) || (req.method === "GET" && AUDITED_READS.test(path));
};

// The record is written before the reply is sent: a hosted function may be paused as soon as it
// has replied.
export const auditChanges = ({ write = writeAuditEntry } = {}) => (req, res, next) => {
  const json = res.json.bind(res);
  const send = res.send.bind(res);
  let recorded = false;
  const record = (reply, body) => {
    if (recorded || !shouldRecord(req, res.statusCode)) { recorded = true; return reply(body); }
    recorded = true;
    const entry = auditEntryFor(req, res.statusCode);
    Promise.resolve(write("adminAuditLog", entry)).catch(() => {}).then(() => reply(body));
    return res;
  };
  res.json = (body) => record(json, body);
  res.send = (body) => record(send, body);
  next();
};
