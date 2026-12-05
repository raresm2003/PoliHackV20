import { defineConfig, devices } from "@playwright/test";

const PORT = 3000;
const BASE_URL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  // One dev server, one demo: keep runs serial and predictable.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // The first request compiles the page in dev mode.
  timeout: 60_000,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: BASE_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: {
    // --port makes a busy port fail loudly instead of Next moving to 3001.
    command: `pnpm --filter web dev --port ${PORT}`,
    url: BASE_URL,
    env: { NEXT_PUBLIC_USE_MOCK: "true" },
    // Locally, reuse a running `pnpm dev`; it must be in mock mode too.
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
