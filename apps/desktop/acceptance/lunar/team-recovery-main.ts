import { app, BrowserWindow } from "electron";
import { join } from "node:path";
import { startAssistantWebApp } from "@wanex/assistant-host";
import { CLIENT_SCRIPT } from "@wanex/assistant-ui/generated/client-script";
import { STYLESHEET } from "@wanex/assistant-ui/generated/stylesheet";
import { DIAGRAM_SCRIPT } from "@wanex/assistant-ui/generated/diagram-script";
import { InMemoryResolvedSecret } from "@wanex/runtime/secrets";

const run = process.env.WANEX_TEAM_RECOVERY_DIR!;
app.setPath("userData", join(run, "electron"));
if (process.platform === "darwin") app.setActivationPolicy("accessory");

async function start(): Promise<void> {
  await app.whenReady();
  const host = await startAssistantWebApp({
    ...(process.env.WANEX_MEMORY_PROOF_EMBEDDINGS ? { memoryEmbedding: {
      url: process.env.WANEX_MEMORY_PROOF_EMBEDDINGS,
      model: "Qwen3-Embedding-0.6B",
      ...(process.env.WANEX_MEMORY_PROOF_RERANK ? { rerankUrl: process.env.WANEX_MEMORY_PROOF_RERANK } : {}),
    } } : {}),
    ...(process.env.WANEX_COMPOSER_SKILLS ? { userSkillsDirectory: join(run, "skills") } : {}),
    browserAssets: { clientScript: CLIENT_SCRIPT, stylesheet: STYLESHEET, diagramScript: DIAGRAM_SCRIPT },
    storage: { kind: "store-dir", storeDir: join(run, "store"), mode: "persistent" },
    serviceBin: process.env.WANEX_TEAM_RECOVERY_SERVICE!,
    workspace: {
      hostId: "team-recovery", taskDirectory: join(run, "tasks"),
      ...(process.env.WANEX_HOME_FIXTURE === "1" ? { selectDirectory: async () => join(run, "sample-folder") } : {}),
      ...(process.env.WANEX_TOOL_FIXTURES === "1"
        ? { initialRoots: [{ id: "fixtures", path: join(run, "files") }] }
        : {}),
    },
    credentialStore: {
      scheme: "keychain",
      async resolve(ref) {
        return new InMemoryResolvedSecret({ ref, provider: "fixture", value: "fixture-only" });
      },
      async put() { throw new Error("Unexpected credential write"); },
      async delete() { throw new Error("Unexpected credential removal"); },
    },
    initialState: { preferences: { language: "zh-CN", theme: "light" } },
    modelEndpoints: {
      activeEndpointId: "team-recovery",
      endpoints: [{
        id: "team-recovery",
        connection: {
          id: "team-recovery-fixture", providerId: "custom",
          baseUrl: process.env.WANEX_TEAM_RECOVERY_PROVIDER!, secretRef: "keychain://fixture",
        },
        protocol: { id: "openai-chat-completions" },
        model: {
          ...(process.env.WANEX_COMPOSER_SKILLS ? { limits: { contextWindowTokens: 200000, maxOutputTokens: 32768 } } : {}),
          id: "fixture", operations: ["conversation"], features: ["tool_calling"],
          inputModalities: ["text"], outputModalities: ["text"],
          catalog: { source: "custom", catalogId: "team-recovery-fixture", revision: "1" },
        },
      }],
    },
  });
  let closing = false;
  app.on("before-quit", (event) => {
    if (closing) return;
    event.preventDefault();
    closing = true;
    void host.close().then(() => app.quit(), (error) => {
      console.error(error);
      app.exit(1);
    });
  });
  if (process.env.WANEX_TEAM_RECOVERY_SEED === "1") {
    const members = ["lead", "reviewer"];
    for (const name of members) {
      await host.shell.assistants.save({
        id: `asst_${name}`, expectedRevision: null, archived: false,
        definition: { name, identity: name, description: "", workingRules: "Reply briefly.", access: "workspace" },
      });
    }
    await host.shell.teamConversations.createConversation({
      title: "恢复验收群组",
      mode: process.env.WANEX_TEAM_RECOVERY_MODE === "coordinated" ? "coordinated" : "discussion",
      idempotencyKey: "team-reopen-proof",
      members: members.map((name) => ({ assistantId: `asst_${name}`, expectedRevision: 1 })),
    });
  }
  const evidence = { shown: 0, focused: 0 };
  const window = new BrowserWindow({
    width: 1100, height: 800, show: false, focusable: false, skipTaskbar: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  window.on("show", () => evidence.shown++);
  window.on("focus", () => evidence.focused++);
  Object.assign(globalThis, { __teamRecoveryEvidence: evidence });
  await window.loadURL(host.url);
}

void start().catch((error) => {
  console.error(error);
  app.exit(1);
});
