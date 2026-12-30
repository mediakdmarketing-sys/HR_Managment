import { defineConfig, devices } from "@playwright/test";

// The full-application QA audit (tests-qa): real browser, real server routes, Firebase emulators,
// fictional data. Started by `npm run test:qa` (scripts/run-qa-audit.mjs).
export default defineConfig({
  testDir: "./tests-qa",
  fullyParallel: false,
  retries: 0,
  workers: 1,
  timeout: 120000,
  // Under test-results/: Vite ignores that folder, so writing results cannot reload the app mid-test.
  outputDir: process.env.QA_OUT || "test-results/qa",
  reporter: [["list"], ["json", { outputFile: process.env.QA_JSON || "qa-results.json" }]],
  use: { baseURL: `http://localhost:${process.env.QA_APP_PORT || "5199"}`, trace: "off", screenshot: "off" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
