import { join, isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import type { DesktopDevelopment } from "./development.js";

// This module is admitted only into the development artifact. Vite stays an
// external workspace tool instead of entering the application's dependency graph.
export function createDesktopDevelopment(workspaceRoot: string, options: { readonly userDataPath?: string; readonly port?: string } = {}): DesktopDevelopment {
  const userDataPath = options.userDataPath ?? join(workspaceRoot, "target/development/desktop/profile");
  const port = Number(options.port ?? 5174);
  if (!isAbsolute(userDataPath)) throw new Error("Desktop development user data must be an absolute path");
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Desktop development port is invalid");
  return {
    userDataPath,
    profileId: "development",
    async startRenderer(backendUrl) {
      const moduleUrl = pathToFileURL(join(workspaceRoot, "scripts/toolchain/renderer-dev.mjs")).href;
      const { startRendererDevelopment } = await import(moduleUrl);
      return await startRendererDevelopment({ root: join(workspaceRoot, "apps/desktop"), backendUrl, port, entry: "/src/renderer/entry.tsx" });
    },
  };
}
