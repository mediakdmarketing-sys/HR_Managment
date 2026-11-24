import { hasPermission, HR_PERMISSIONS } from "../utils/permissions.js";

const requirePermission = (permission) => {
  if (!HR_PERMISSIONS[permission]) throw new Error(`Unknown permission: ${permission}`);
  return (req, res, next) => {
    if (!hasPermission(req.user, permission)) {
      return res.status(403).json({ success: false, code: "PERMISSION_REQUIRED", message: `Your account does not have access to ${HR_PERMISSIONS[permission]}.` });
    }
    return next();
  };
};

export default requirePermission;
