import { defineConfig, devices } from "@playwright/test";

// End-to-end tests of the app's frontend against a mocked Tauri backend whose
// answers are real CLI output (tests/fixtures). Chromium only, as the app's
// webviews (WebKit/WebView2) are close enough for behaviour; screenshots are
// compared per platform.
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 30_000,
  expect: { timeout: 5_000, toHaveScreenshot: { maxDiffPixelRatio: 0.002, animations: "disabled" } },
  fullyParallel: true,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:1421",
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    colorScheme: "dark",
    timezoneId: "UTC",
    locale: "en-GB",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    // Without live updates: edits made while tests run never reach a page under test.
    command: "npx vite --port 1421 --strictPort --mode e2e",
    url: "http://localhost:1421/tests/harness.html",
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
