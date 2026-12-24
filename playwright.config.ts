import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests/browser",
  timeout: 30000,
  use: {
    baseURL: "http://127.0.0.1:1420",
    viewport: { width: 1440, height: 900 },
    browserName: "chromium",
    channel: "chrome",
    // Spreads then change at once; peek.spec.ts checks the movement.
    contextOptions: { reducedMotion: "reduce" },
  },
  webServer: {
    command: "npm run dev",
    url: "http://127.0.0.1:1420",
    reuseExistingServer: true,
    timeout: 30000,
  },
  reporter: "list",
});
