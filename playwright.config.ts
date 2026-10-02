import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  use: {
    baseURL: "http://127.0.0.1:19787",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "npm run build && tsx tests/e2e/start-server.ts",
    url: "http://127.0.0.1:19787/api/info",
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
