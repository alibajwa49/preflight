import { defineConfig } from "@playwright/test";

/** Uses the production build, so run `npm run build` first. */
export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "**/*.e2e.ts",
  timeout: 45_000,
  // Every test starts its own servers and database, so they can run side by side.
  fullyParallel: true,
  workers: 3,
  forbidOnly: true,
  reporter: "list",
});
