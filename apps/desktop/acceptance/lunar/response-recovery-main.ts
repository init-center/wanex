import { app, BrowserWindow } from "electron";
import { InMemoryResolvedSecret } from "@wanex/runtime/secrets";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { join } from "node:path";
import { startAssistantWebApp } from "@wanex/assistant-host";
import { CLIENT_SCRIPT } from "@wanex/assistant-ui/generated/client-script";
import { STYLESHEET } from "@wanex/assistant-ui/generated/stylesheet";
import { DIAGRAM_SCRIPT } from "@wanex/assistant-ui/generated/diagram-script";

const run = process.env.WANEX_RECOVERY_ACCEPTANCE!;
app.setPath("userData", join(run, "profile"));
if (process.platform === "darwin") app.setActivationPolicy("accessory");
async function start() {
  await app.whenReady();
  const requests: { scenario: string; continued: boolean; messages: unknown }[] = [];
  const provider = createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw);
    if (raw.includes("Name the user's conversation from their request.")) {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(`data: ${JSON.stringify({ choices: [{ delta: { content: '{"title":"恢复测试"}' }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
      return;
    }
    const scenario = raw.includes("继续验收") ? "continue" : "regenerate";
    const previous = requests.filter(item => item.scenario === scenario).length;
    requests.push({ scenario, continued: raw.includes("Continue the unfinished task"), messages: body.messages });
    if (previous === 0) {
      response.writeHead(400, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: { message: "Fixture request rejection", type: "invalid_request_error" } }));
    } else {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(`data: ${JSON.stringify({ choices: [{ delta: { content: "任务已完成。" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
    }
  });
  await new Promise<void>(done => provider.listen(0, "127.0.0.1", done));
  const address = provider.address();
  assert.ok(address && typeof address !== "string");
  const host = await startAssistantWebApp({
    browserAssets: { clientScript: CLIENT_SCRIPT, stylesheet: STYLESHEET, diagramScript: DIAGRAM_SCRIPT },
    storage: { kind: "store-dir", storeDir: join(run, "store"), mode: "persistent" },
    serviceBin: process.env.WANEX_RECOVERY_SERVICE!,
    credentialStore: { scheme: "keychain", async resolve(ref) { return new InMemoryResolvedSecret({ ref, provider: "fixture", value: "fixture-only" }); }, async put() { throw new Error("No keychain writes"); }, async delete() { throw new Error("No keychain writes"); } },
    initialState: { preferences: { language: "zh-CN", theme: "light" } },
    modelEndpoints: { activeEndpointId: "recovery-fixture", endpoints: [{
      id: "recovery-fixture", connection: { id: "fixture", providerId: "custom", baseUrl: `http://127.0.0.1:${address.port}`, secretRef: "keychain://fixture" }, protocol: { id: "openai-chat-completions" },
      model: { id: "fixture", operations: ["conversation"], features: [], inputModalities: ["text"], outputModalities: ["text"], catalog: { source: "custom", catalogId: "recovery-proof", revision: "1" } },
    }] },
  });
  const seed: string[] = [];
  for (const text of ["继续验收", "重新生成验收"]) {
    await host.shell.startNewConversation();
    const submitted = await host.shell.submitConversationOperation({ text });
    assert.equal(submitted.kind, "assistant.conversation-operation.found");
    const sessionId = submitted.operation.sessionId;
    for (let i = 0; i < 100; i++) {
      const result = await host.shell.readTrackedConversationOperation({ sessionId });
      if (result.kind === "assistant.conversation-operation.found" && result.operation.state === "failed") {
        assert.equal(result.operation.error?.code, "provider_request_rejected");
        assert.equal(result.operation.capabilities.continuable, true);
        assert.equal(result.operation.capabilities.regeneratable, true);
        seed.push(sessionId); break;
      }
      await new Promise(done => setTimeout(done, 50));
    }
  }
  assert.equal(seed.length, 2);
  let closed = false;
  app.on("before-quit", event => {
    if (closed) return;
    event.preventDefault(); closed = true;
    void host.close().then(() => { provider.closeAllConnections(); provider.close(); app.quit(); });
  });
  const evidence = { shown: 0, focused: 0 };
  const window = new BrowserWindow({ width: 1280, height: 900, show: false, focusable: false, skipTaskbar: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  window.on("show", () => evidence.shown++);
  window.on("focus", () => evidence.focused++);
  Object.assign(globalThis, { __recoveryAcceptance: { host, window, seed, requests, evidence } });
  await window.loadURL(host.url);
}
void start().catch(error => { console.error(error); app.exit(1); });
