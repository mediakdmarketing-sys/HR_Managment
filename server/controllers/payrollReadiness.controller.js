// The read-only readiness answer for one payroll month (3A.4).
export const createReadinessHandler = (service) => async (req, res) => {
  try {
    return res.json({ success: true, data: await service.readiness(String(req.query.period || "")) });
  } catch (error) {
    const status = Number.isInteger(error.statusCode) ? error.statusCode : 500;
    if (status === 500) console.error("Payroll readiness failed:", error.message);
    return res.status(status).json({ success: false, message: status === 500 ? "Could not check payroll readiness." : error.message });
  }
};
