// Frontend origins allowed by CORS and used in links the server emails.
// APP_URL is the public address of the app; CLIENT_URL is a comma-separated list of any other
// front ends. The local development addresses are only accepted off the live server.
import { isLiveRuntime } from "../utils/runtimeEnvironment.js";

const DEVELOPMENT_ORIGINS = [
  "http://localhost:5173",
  "http://localhost:5174",
  "http://127.0.0.1:5173",
  "http://127.0.0.1:5174",
];

const clean = (value) => String(value || "").trim().replace(/\/+$/, "");

export const configuredOrigins = (env = process.env) =>
  [env.APP_URL, ...String(env.CLIENT_URL || "").split(",")]
    .map(clean)
    .filter((origin) => origin && origin !== "*");

export const originsFor = (env = process.env) => {
  const configured = configuredOrigins(env);
  const origins = isLiveRuntime(env)
    ? configured.filter((origin) => origin.startsWith("https://"))
    : [...DEVELOPMENT_ORIGINS, ...configured];
  return [...new Set(origins)];
};

// The base address for a link emailed to a user. The live server only ever uses its own
// configured https address, never anything the request says; null means none is configured.
export const appLinkBase = (requestOrigin, env = process.env) => {
  const origins = originsFor(env);
  if (!isLiveRuntime(env)) {
    const origin = clean(requestOrigin);
    if (origins.includes(origin)) return origin;
  }
  return configuredOrigins(env).find((origin) => origins.includes(origin)) || (isLiveRuntime(env) ? null : origins[0]);
};

export const allowedOrigins = originsFor();
