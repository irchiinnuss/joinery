import { defineConfig, devices } from "@playwright/test";

// The QA/design audit suite (tests/qa): layout, workflow and consistency checks over
// every screen at 820–1920px in both themes, against the same mocked backend as the
// e2e tests (tests/e2e/mock.ts). Run from app/: `npx playwright test -c tests/qa`.
// Tests that fail on a known bug are marked test.fail() with the finding id
// (design/qa/findings.md), so the suite is green and flips when a fix lands.
export default defineConfig({
  testDir: ".",
  outputDir: "../../test-results/qafix",
  timeout: 60_000,
  expect: { timeout: 5_000 },
  fullyParallel: true,
  // Under full load a screen is sometimes measured mid-transition; one retry separates that from a real failure.
  retries: 1,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:1446",
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    colorScheme: "dark",
    timezoneId: "UTC",
    locale: "en-GB",
    trace: "off",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: "npx vite --port 1446 --strictPort",
    cwd: "../..",
    url: "http://localhost:1446/tests/harness.html",
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
