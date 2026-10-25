import { defineConfig } from "vite-plus";
import workspaceTests from "./vite.config.js";

export default defineConfig({
  test: {
    ...workspaceTests.test,
    include: ["acceptance/**/*.test.{ts,mjs}"],
  },
});
