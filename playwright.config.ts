import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.spec.ts",
  fullyParallel: true,
  reporter: "list",
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 18_000 },
  use: {
    baseURL: "http://127.0.0.1:4173",
    locale: "de-AT",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "Chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "WebKit iPhone", use: { ...devices["iPhone 13"] } },
  ],
  webServer: {
    command: "npm run preview -- --port 4173 --strictPort --base /impfmatrix/",
    url: "http://127.0.0.1:4173/impfmatrix/",
    reuseExistingServer: !process.env.CI,
  },
});
