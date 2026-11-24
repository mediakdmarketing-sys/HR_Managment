import { defineConfig, devices } from "@playwright/test";
import baseConfig from "./playwright.config.js";

// Opt-in live end-to-end tests: Playwright files kept in client/test/ that need a real,
// signed-in backend (Firebase credentials, IMAP polling, seed data). They are never part of
// `npm test` (which uses stubbed APIs) or the unit tests. Run deliberately with:
//   npm run test:e2e:live
// They may read real data; they must not be pointed at production.
export default defineConfig({
  ...baseConfig,
  testDir: "./test",
  testMatch: /email-integration\.test\.js$/,
  projects: [{ name: "chromium-live", use: { ...devices["Desktop Chrome"] } }],
});
