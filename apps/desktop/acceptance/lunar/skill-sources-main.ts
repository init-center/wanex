import { app, BrowserWindow } from "electron";
import { join } from "node:path";
import { homedir } from "node:os";
import { startAssistantWebApp } from "@wanex/assistant-host";
import { CLIENT_SCRIPT } from "@wanex/assistant-ui/generated/client-script";
import { STYLESHEET } from "@wanex/assistant-ui/generated/stylesheet";
import { DIAGRAM_SCRIPT } from "@wanex/assistant-ui/generated/diagram-script";

const run = process.env.WANEX_SKILL_ACCEPTANCE!;
app.setPath("userData", join(run, "profile"));
if (process.platform === "darwin") app.setActivationPolicy("accessory");

async function start() {
  await app.whenReady();
  const host = await startAssistantWebApp({
    browserAssets: { clientScript: CLIENT_SCRIPT, stylesheet: STYLESHEET, diagramScript: DIAGRAM_SCRIPT },
    storage: { kind: "store-dir", storeDir: join(run, "store"), mode: "persistent" },
    userSkillsDirectory: join(homedir(), ".agents", "skills"),
    serviceBin: process.env.WANEX_SKILL_SERVICE!,
    credentialStore: {
      scheme: "keychain",
      async resolve() { throw new Error("Acceptance does not use credentials"); },
      async put() { throw new Error("Acceptance does not use credentials"); },
      async delete() { throw new Error("Acceptance does not use credentials"); },
    },
    initialState: { preferences: { language: "zh-CN", theme: "light" } },
    modelEndpoints: { activeEndpointId: "skill-fixture", endpoints: [{
      id: "skill-fixture", connection: { id: "fixture", providerId: "fake" }, protocol: { id: "fake" },
      model: { id: "fixture", operations: ["conversation"], features: [], inputModalities: ["text"], outputModalities: ["text"], catalog: { source: "custom", catalogId: "skill-proof", revision: "1" } },
    }] },
  });
  let closing = false;
  app.on("before-quit", event => {
    if (closing) return;
    event.preventDefault(); closing = true;
    void host.close().then(() => app.quit()).catch(error => { console.error(error); app.exit(1); });
  });
  const evidence = { shown: 0, focused: 0, external: [] as string[] };
  const window = new BrowserWindow({ width: 1280, height: 900, show: false, focusable: false, skipTaskbar: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  window.on("show", () => evidence.shown++);
  window.on("focus", () => evidence.focused++);
  const origin = new URL(host.url).origin;
  window.webContents.session.webRequest.onBeforeRequest((request, callback) => {
    const allowed = request.url.startsWith(origin + "/") || request.url.startsWith("data:");
    if (!allowed) evidence.external.push(request.url);
    callback({ cancel: !allowed });
  });
  Object.assign(globalThis, { __skillAcceptance: { host, window, evidence } });
  await window.loadURL(host.url);
}
void start().catch(error => { console.error(error); app.exit(1); });
