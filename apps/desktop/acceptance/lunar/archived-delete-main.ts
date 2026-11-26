import { app, BrowserWindow } from "electron";
import assert from "node:assert/strict";
import { join } from "node:path";
import { startAssistantWebApp } from "@wanex/assistant-host";
import { CLIENT_SCRIPT } from "@wanex/assistant-ui/generated/client-script";
import { STYLESHEET } from "@wanex/assistant-ui/generated/stylesheet";
import { DIAGRAM_SCRIPT } from "@wanex/assistant-ui/generated/diagram-script";

const run = process.env.WANEX_ARCHIVE_ACCEPTANCE!;
const storeDir = join(run, "store");
const reopen = process.env.WANEX_ARCHIVE_REOPEN === "1";
app.setPath("userData", join(run, "profile"));
if (process.platform === "darwin") app.setActivationPolicy("accessory");

async function start() {
  await app.whenReady();
  const host = await startAssistantWebApp({
    browserAssets: { clientScript: CLIENT_SCRIPT, stylesheet: STYLESHEET, diagramScript: DIAGRAM_SCRIPT },
    storage: { kind: "store-dir", storeDir, mode: "persistent" },
    serviceBin: process.env.WANEX_ARCHIVE_SERVICE!,
    credentialStore: {
      scheme: "keychain",
      async resolve() { throw new Error("Acceptance does not use credentials"); },
      async put() { throw new Error("Acceptance does not use credentials"); },
      async delete() { throw new Error("Acceptance does not use credentials"); },
    },
    initialState: { preferences: { language: "zh-CN", theme: "light" } },
    modelEndpoints: {
      activeEndpointId: "archive-fixture",
      endpoints: [{
        id: "archive-fixture", connection: { id: "fixture", providerId: "fake" }, protocol: { id: "fake" },
        model: { id: "fixture", operations: ["conversation"], features: [], inputModalities: ["text", "document"],
          outputModalities: ["text"], catalog: { source: "builtin", catalogId: "archive-proof", revision: "1" } },
      }],
    },
  });
  let closed = false;
  app.on("before-quit", event => {
    if (closed) return;
    event.preventDefault();
    closed = true;
    void host.close().then(() => app.quit(), error => { console.error(error); app.exit(1); });
  });
  const evidence = { shown: 0, focused: 0, external: [] as string[] };
  const seed = [];
  if (!reopen) {
    const exclusive = await host.shell.trustedResources.ingestResource({
      kind: "document", origin: "user_upload", content: Buffer.from("exclusive attachment"), mediaType: "text/plain",
    });
    const shared = await host.shell.trustedResources.ingestResource({
      kind: "document", origin: "user_upload", content: Buffer.from("shared attachment"), mediaType: "text/plain",
    });
    for (const [title, resources] of [["历史记录 Alpha", [exclusive, shared]], ["需恢复的 Beta", [shared]]] as const) {
      await host.shell.startNewConversation();
      for (const resource of resources) await host.shell.prepareConversationAttachment({ resourceId: resource.id });
      const submitted = await host.shell.submitConversationOperation({ text: title });
      assert.equal(submitted.kind, "assistant.conversation-operation.found");
      const id = submitted.operation.sessionId;
      let ready = false;
      for (let attempt = 0; attempt < 100; attempt++) {
        const result = await host.shell.readTrackedConversationOperation({ sessionId: id });
        if (result.kind === "assistant.conversation-operation.found" && result.operation.state === "succeeded") {
          ready = true;
          break;
        }
        await new Promise(done => setTimeout(done, 50));
      }
      assert.ok(ready, `Conversation ${id} did not settle`);
      const snapshot = await host.readSnapshot();
      const row = snapshot.web.view.recentSessions.find(item => item.sessionId === id);
      assert.ok(row);
      await host.shell.archiveSession({ sessionId: id, expectedRevision: row.revision });
      seed.push({ id, resources: resources.map(resource => ({ id: resource.id, path: resource.logicalPath })) });
    }
  }
  await host.readSnapshot();
  const window = new BrowserWindow({
    width: 1440, height: 900, show: false, focusable: false, skipTaskbar: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: false },
  });
  window.on("show", () => { evidence.shown++; });
  window.on("focus", () => { evidence.focused++; });
  const origin = new URL(host.url).origin;
  window.webContents.session.webRequest.onBeforeRequest((request, callback) => {
    const allowed = request.url.startsWith(origin + "/") || request.url.startsWith("data:");
    if (!allowed) evidence.external.push(request.url);
    callback({ cancel: !allowed });
  });
  Object.assign(globalThis, { __archiveAcceptance: { window, evidence, seed } });
  await window.loadURL(host.url);
}

void start().catch(error => { console.error(error); app.exit(1); });
