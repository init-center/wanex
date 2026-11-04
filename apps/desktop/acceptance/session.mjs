import { _electron as electron } from "@playwright/test";
import { acceptanceEnvironment } from "../scripts/acceptance/plan.mjs";

/** One entry for installed automation; no production profile or ambient proof flags. */
export async function launchInstalledDesktop({ executablePath, userDataDir, profileId, env = process.env }) {
  const suite = env.WANEX_DESKTOP_ACCEPTANCE_SUITE ?? "integration";
  const interactive = env.WANEX_DESKTOP_ACCEPTANCE_MODE === "interactive";
  const base = Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith("WANEX_DESKTOP_PROOF_") &&
    !key.startsWith("WANEX_DESKTOP_E2E_") && key !== "ELECTRON_RUN_AS_NODE" && key !== "WANEX_SYSTEM_SERVICE_BINARY"));
  return electron.launch({ executablePath, chromiumSandbox: true, timeout: 10000,
    env: { ...acceptanceEnvironment(base, { userDataPath: userDataDir, suite, interactive }),
      WANEX_DESKTOP_PROOF_USER_DATA: userDataDir, WANEX_DESKTOP_PROFILE_ID: profileId } });
}

export async function prepareAcceptancePage(page) {
  if (process.env.WANEX_DESKTOP_ACCEPTANCE_SUITE && process.env.WANEX_DESKTOP_ACCEPTANCE_SUITE !== "integration") return;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.addInitScript(installVirtualClipboard);
  await page.evaluate(installVirtualClipboard);
}

// The real browser clipboard permission is denied by the background main process.
// This replacement tests UI copy behavior only; native coverage runs separately.
function installVirtualClipboard() {
  if (window.__wanexAcceptanceClipboard) return;
  const writes = [];
  Object.defineProperty(window, "__wanexAcceptanceClipboard", { value: writes });
  for (const type of ["copy", "cut"]) document.addEventListener(type, event => event.preventDefault(), true);
  Object.defineProperty(navigator, "clipboard", { value: Object.freeze({
    writeText: async text => { if (typeof text !== "string") throw new TypeError("Clipboard text required"); writes.push(text); },
    readText: async () => { throw new DOMException("Clipboard reads are denied", "NotAllowedError"); },
  }) });
}

export async function assertAcceptanceIsolation(application) {
  const result = await application.evaluate(({ app }) => app.__wanexAcceptance.snapshot());
  if (result.violations.length || result.pendingDialogs || (result.mode === "background" && (result.windowsShown || result.windowsFocused))) {
    throw new Error(`Desktop acceptance isolation failed: ${JSON.stringify(result)}`);
  }
  return result;
}
