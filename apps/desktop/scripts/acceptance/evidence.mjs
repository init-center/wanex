import { readFile } from "node:fs/promises";
import { join } from "node:path";

export function assertDesktopIsolationEvidence(evidence, options) {
  if (!evidence || evidence.suite !== options.suite || evidence.mode !== (options.interactive ? "interactive" : "background") ||
      evidence.systemEffects !== "controlled" ||
      !Array.isArray(evidence.violations) || evidence.violations.length || evidence.pendingDialogs !== 0 ||
      !Number.isSafeInteger(evidence.windowsCreated) || evidence.windowsCreated < 1 ||
      evidence.clipboard !== (options.suite === "native" ? "native" : "blocked") ||
      (!options.interactive && (evidence.windowsShown !== 0 || evidence.windowsFocused !== 0))) {
    throw new Error("Desktop acceptance isolation evidence is missing or invalid");
  }
}

export async function assertDesktopAcceptanceShutdown(userDataPath, pid, options) {
  const evidence = JSON.parse(await readFile(join(userDataPath, `acceptance-${pid}.json`), "utf8"));
  assertDesktopIsolationEvidence(evidence, options);
  return evidence;
}
