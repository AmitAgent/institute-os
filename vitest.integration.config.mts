import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Database integration tests. Need a reachable PostgreSQL (see docs/development/database.md).
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["tests/integration/**/*.test.ts"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    fileParallelism: true,
    maxWorkers: 4,
  },
});
