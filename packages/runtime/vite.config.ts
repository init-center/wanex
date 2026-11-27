import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    // Runtime integration files start native System Service processes. A
    // single file lane avoids process and SQLite lock contention on Windows,
    // while POSIX hosts isolate per-test temp stores in parallel.
    fileParallelism: process.platform !== "win32",
    testTimeout: 30_000,
  },
});
