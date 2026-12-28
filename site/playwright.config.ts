import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  use: {
    baseURL: "http://localhost:4181/getar/",
    // Machines without a graphics card draw WebGL in software.
    launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
  },
  webServer: { command: "npm run preview -- --port 4181 --strictPort", url: "http://localhost:4181/getar/", reuseExistingServer: !process.env.CI },
});
