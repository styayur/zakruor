import { defineConfig, devices } from "@playwright/test";

// Override with ZAKRUOR_BASE_URL to test a deployed site, e.g.
//   ZAKRUOR_BASE_URL=https://styayur.github.io/zakruor/ npm run e2e
// When set, no local server is started and no URL is assumed.
const externalBaseUrl = process.env.ZAKRUOR_BASE_URL?.trim();
const localBaseUrl = "http://127.0.0.1:4173/";

export default defineConfig({
  testDir: "e2e",
  timeout: 30_000,
  expect: { timeout: 7_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: externalBaseUrl || localBaseUrl,
    acceptDownloads: true,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: externalBaseUrl
    ? undefined
    : {
        command: "npx vite preview --config apps/web/vite.config.ts --host 127.0.0.1 --port 4173 --strictPort",
        url: localBaseUrl,
        reuseExistingServer: true,
        timeout: 60_000,
      },
});
