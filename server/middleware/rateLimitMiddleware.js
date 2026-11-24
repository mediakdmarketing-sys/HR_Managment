/**
 * Simple in-memory rate limiting middleware for expensive operations
 * Protects AI screening and email endpoints from abuse
 */

const requestCounts = new Map();
const WINDOW_MS = 60000; // 1 minute window
const CLEANUP_INTERVAL = 300000; // Clean up every 5 minutes

// Cleanup old entries periodically (skip in test environment)
if (process.env.NODE_ENV !== "test") {
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, data] of requestCounts.entries()) {
      if (now - data.resetTime > WINDOW_MS * 2) {
        requestCounts.delete(key);
      }
    }
  }, CLEANUP_INTERVAL);
  if (cleanupTimer && cleanupTimer.unref) cleanupTimer.unref();
}

/**
 * Create a rate limit middleware
 * @param {number} maxRequests - Maximum requests per window
 * @param {string} message - Error message when limit exceeded
 */
// One address may be shared by a whole office, so its allowance is a multiple of one user's.
const ADDRESS_FACTOR = 3;
let limiterCount = 0;

const hit = (key, now) => {
  let entry = requestCounts.get(key);
  if (!entry || now - entry.resetTime > WINDOW_MS) {
    entry = { count: 0, resetTime: now };
    requestCounts.set(key, entry);
  }
  entry.count += 1;
  return entry;
};

export const createRateLimit = (maxRequests, message) => {
  const limiter = ++limiterCount;
  return (req, res, next) => {
    // The route pattern ("/ai/retry/:aiResultId"), not the address typed: otherwise every
    // record id would get a fresh allowance.
    const route = `${limiter}:${req.baseUrl || ""}${req.route?.path || req.path}`;
    const now = Date.now();

    const userData = hit(`${req.user?.uid ? `user:${req.user.uid}` : `ip:${req.ip}`}:${route}`, now);
    const addressData = req.user?.uid ? hit(`address:${req.ip}:${route}`, now) : null;

    if (userData.count > maxRequests || (addressData && addressData.count > maxRequests * ADDRESS_FACTOR)) {
      return res.status(429).json({
        success: false,
        code: "RATE_LIMIT_EXCEEDED",
        message: message || "Too many requests. Please try again later.",
        retryAfter: Math.ceil((WINDOW_MS - (now - userData.resetTime)) / 1000),
      });
    }
    
    // Add rate limit headers
    res.setHeader("X-RateLimit-Limit", maxRequests);
    res.setHeader("X-RateLimit-Remaining", Math.max(0, maxRequests - userData.count));
    res.setHeader("X-RateLimit-Reset", new Date(userData.resetTime + WINDOW_MS).toISOString());
    
    next();
  };
};

// Preset rate limiters for common use cases
export const aiScreeningRateLimit = createRateLimit(
  10,
  "AI screening rate limit exceeded. Maximum 10 requests per minute."
);

export const emailRateLimit = createRateLimit(
  20,
  "Email rate limit exceeded. Maximum 20 emails per minute."
);

// Connection checks sign in to an outside server; syncs read a mailbox.
export const connectionTestRateLimit = createRateLimit(10, "Too many connection checks. Please wait a minute and try again.");
export const syncRateLimit = createRateLimit(30, "Too many sync requests. Please wait a minute and try again.");
export const loginRateLimit = createRateLimit(60, "Too many sign-in requests. Please wait a minute and try again.");
