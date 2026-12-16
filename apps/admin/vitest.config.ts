import { defineConfig } from "vitest/config";

export default defineConfig({
  // GitHub's machines are slower than a laptop: the long page tests need more than the default 5 s.
  test: {
    testTimeout: 30_000,
    setupFiles: ["src/test/setup.ts"],
    testTimeout: 20_000,
  },
});
