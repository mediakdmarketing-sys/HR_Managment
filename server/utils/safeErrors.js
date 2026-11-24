// Unexpected failures (HTTP 500) never carry technical text to the browser: database errors, stack
// traces and server details stay in the server log. Deliberate explanations use other statuses.
export const SERVER_ERROR = "Something went wrong on our side. Please try again.";

const log = (req, detail) => console.error(`[Error] ${req.method} ${req.baseUrl || ""}${req.path || ""}: ${detail}`);

export const safeServerErrors = (req, res, next) => {
  const json = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode !== 500 || !body || typeof body !== "object") return json(body);
    const detail = body.message || body.error;
    if (detail && detail !== SERVER_ERROR) log(req, detail);
    return json({ success: false, message: SERVER_ERROR, ...(typeof body.code === "string" ? { code: body.code } : {}) });
  };
  next();
};

/** Last in the chain: errors nothing else handled (bad JSON, an upload that is too large, bugs). */
// eslint-disable-next-line no-unused-vars -- Express recognises an error handler by its four arguments.
export const handleUnexpectedError = (error, req, res, _next) => {
  const status = Number(error.status || error.statusCode) || 500;
  log(req, error.message);
  const message = status === 413 ? "That file or request is too large."
    : status >= 400 && status < 500 ? "The request could not be read. Please check the information and try again."
      : SERVER_ERROR;
  if (res.headersSent) return res.end();
  return res.status(status).json({ success: false, message });
};
