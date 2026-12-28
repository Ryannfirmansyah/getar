import { defineConfig } from "vitest/config";

export default defineConfig({
  // GitHub Pages serves the site from a folder with the name of the repository.
  base: "/getar/",
  test: { include: ["test/**/*.test.ts"] },
});
