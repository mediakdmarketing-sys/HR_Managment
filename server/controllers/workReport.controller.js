// Shared by the HR routes (/api/work-reports) and the upload link routes (/api/report-upload).

// Only messages the services chose are shown; anything unexpected becomes a generic one.
export const workReportFailure = (res, error, fallback = "The request could not be completed.") => {
  const known = Boolean(error?.statusCode) && (error.statusCode < 500 || ["STORAGE_FAILED", "SCAN_UNAVAILABLE"].includes(error.code));
  if (!known) console.error("Work report request failed:", error?.code || "error");
  return res.status(known ? error.statusCode : 500).json({ success: false, message: known ? error.message : fallback });
};

// The PDF is sent through the API (nothing is signed or public): attachment only, never cached.
export const sendReportFile = (res, file) => {
  const name = String(file.fileName || "work-report.pdf").replace(/[^a-zA-Z0-9._-]/g, "_");
  res.set({
    "Content-Type": "application/pdf",
    "Content-Length": String(file.bytes.length),
    "Content-Disposition": `attachment; filename="${name}"`,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  return res.status(200).end(file.bytes);
};
