import { createServer } from "node:http";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { EnvSecretProvider, SecretResolver } from "@wanex/runtime/secrets";
import { startAssistantHostInternal, createAssistantHostHandle } from "../src/application/assistant.js";
import { handleSessionTitleRequest } from "./support/session-title.js";

it("admits shared skills into real provider/tool execution and preserves the admitted version after removal", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wanex-shared-admission-"));
  const userSkillsDirectory = join(dir, ".agents/skills");
  await mkdir(join(userSkillsDirectory, "shared-check"), { recursive: true });
  await writeFile(join(userSkillsDirectory, "shared-check/SKILL.md"), "---\nname: shared-check\ndescription: Check shared work\n---\nShared private instruction retained.\n");
  const requests: { messages: { role: string; content?: unknown }[]; tools?: { function: { name: string } }[] }[] = [];
  let release = () => {};
  const provider = createServer(async (req, res) => {
    let raw = ""; for await (const chunk of req) raw += chunk;
    const wire = JSON.parse(raw);
    if (handleSessionTitleRequest(wire, res)) return;
    requests.push(wire);
    const first = requests.length === 1;
    if (first) await new Promise<void>(done => { release = done; res.once("close", done); });
    const delta = first ? { role: "assistant", tool_calls: [{ index: 0, id: "shared-call", type: "function", function: { name: "activate_skill", arguments: '{"name":"shared-check"}' } }] } : { role: "assistant", content: "Done." };
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: first ? "tool_calls" : "stop" }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>(done => provider.listen(0, "127.0.0.1", done));
  const address = provider.address(); if (!address || typeof address === "string") throw new Error();
  const started = await startAssistantHostInternal({
    userSkillsDirectory,
    storage: { kind: "store-dir", storeDir: join(dir, "store"), mode: "persistent" },
    serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service"),
    secretResolver: new SecretResolver([new EnvSecretProvider({ WANEX_SHARED_TEST: "local-only" })]),
    modelEndpoint: { id: "shared-fixture", connection: { id: "fixture", providerId: "openai-compatible", baseUrl: `http://127.0.0.1:${address.port}/v1`, secretRef: "env://WANEX_SHARED_TEST" }, protocol: { id: "openai-chat-completions" }, model: { id: "fixture", operations: ["conversation"], inputModalities: ["text"], outputModalities: ["text"], features: ["tool_calling"], catalog: { source: "custom", catalogId: "shared-test", revision: "1" } } },
  });
  const host = createAssistantHostHandle(started);
  try {
    await host.shell.submitConversationOperation({ sessionId: "shared", text: "Use the shared skill." });
    await expect.poll(() => requests.length).toBe(1);
    expect(JSON.stringify(requests[0])).toContain("shared-check");
    expect(JSON.stringify(requests[0])).not.toContain("Shared private instruction retained.");
    const row = (await started.skillLibrary!.list()).skills[0]!;
    await started.skillLibrary!.setEnabled({ id: row.id, expectedRevision: row.revision, enabled: false });
    await rm(userSkillsDirectory, { recursive: true }); release();
    const settled = async (sessionId: string) => {
      await expect.poll(async () => (await started.runtime.storage.listSessionTurns({ sessionId, limit: 1 }))[0]?.state, { timeout: 15000 }).toBe("succeeded");
      return (await started.runtime.storage.listSessionTurns({ sessionId, limit: 1 }))[0]!;
    };
    const turn = await settled("shared");
    expect((await started.runtime.storage.listToolExecutions({ turnId: turn.id })).map(tool => tool.state)).toEqual(["succeeded"]);
    expect(JSON.stringify(requests[1])).toContain("Shared private instruction retained.");
    await mkdir(join(userSkillsDirectory, "shared-check"), { recursive: true });
    await writeFile(join(userSkillsDirectory, "shared-check/SKILL.md"), "---\nname: shared-check\ndescription: New description\n---\nChanged body\n");
    await host.shell.submitConversationOperation({ sessionId: "disabled", text: "Check available skills." });
    await settled("disabled");
    expect(JSON.stringify(requests[2])).not.toContain("shared-check");
    expect(requests[2]!.tools?.some(tool => tool.function.name === "activate_skill") ?? false).toBe(false);
  } finally { release(); await host.close(); provider.closeAllConnections(); await new Promise<void>(done => provider.close(() => done())); await rm(dir, { recursive: true, force: true }); }
});
