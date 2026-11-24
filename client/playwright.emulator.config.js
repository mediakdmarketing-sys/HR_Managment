import { defineConfig, devices } from "@playwright/test";

// Browser tests that use the real sign-in code against the local Firebase Emulator Suite.
// Started by `npm run test:e2e:emulator` (scripts/run-emulator-e2e.mjs), which also starts the
// emulators, a test server and this app on port 5199. Not part of the normal browser test run.
export default defineConfig({
  testDir: "./tests-emulator",
  fullyParallel: false,
  retries: 0,
  workers: 1,
  reporter: "list",
  use: { baseURL: "http://localhost:5199", trace: "off", screenshot: "only-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
