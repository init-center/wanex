import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { createStorageTestStore, type StorageTestStore } from "@wanex/storage/testing";
import { WanexAgentRunner } from "../src/execution/core/runner.js";
import { AgentRunnerExecutionContext } from "../src/execution/core/runner-context.js";
import { FakeProviderAdapter } from "../src/provider/index.js";
import { canonicalJson } from "../src/provider/replay.js";
import { createStartedTurn } from "./durable-turn-test-fixture.js";
import { AllowAllToolsPolicy, ToolRegistry, createToolRuntimeBinding, jsonToolResultContent } from "../src/tools/index.js";

let storage: StorageTestStore, directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "wanex-response-checkpoint-"));
  storage = createStorageTestStore({ kind: "local-system-service", mode: "persistent", storeDir: directory,
    serviceBin: join(import.meta.dirname, `../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`) });
});
afterEach(async () => { vi.restoreAllMocks(); await storage.dispose(); await rm(directory, { recursive: true, force: true }); });
const digest = (value: unknown) => createHash("sha256").update(canonicalJson(value)).digest("hex");

it("journals a text-model response, rejects forged image authority and publishes once without another call", async () => {
  const f = await createStartedTurn(storage, { suffix: "text_checkpoint" });
  const provider = new FakeProviderAdapter({ responseText: "Original answer" });
  const stream = vi.spyOn(provider, "stream");
  const image = await storage.ingestResource({ content: new Uint8Array([1]), kind: "image", origin: "model_output", mediaType: "image/png" });
  vi.spyOn(f.session, "checkpointProviderInvocation").mockImplementation(async request => {
    const forged = { ...request.response, parts: [...request.response.parts, { type: "resource" as const, id: "forged-image", resourceId: image.id,
      sha256: image.sha256, sizeBytes: image.sizeBytes, kind: "image" as const, mediaType: "image/png" }] };
    await expect(storage.checkpointProviderInvocation({ ...request, response: forged, responseDigest: digest(forged) })).rejects.toThrow(/image output/);
    return await storage.checkpointProviderInvocation(request);
  });
  const context = new AgentRunnerExecutionContext({ session: f.session, provider });
  const saved = await context.runProviderCompletion(() => context.buildReplayMessages(f.execution.sessionId), undefined, f.execution, 1, async () => {});
  const [record] = await storage.listProviderInvocations({ turnId: f.execution.turnId });
  expect(record).toMatchObject({ state: "output_ready", responseDigest: digest(saved.response) });
  const result = await new WanexAgentRunner({ session: f.session, provider }).executeTurn({ execution: f.execution, heartbeat: async () => {} });
  expect(result.outcome).toBe("succeeded");
  expect(stream).toHaveBeenCalledTimes(1);
  expect((await f.session.listMessages({ sessionId: f.execution.sessionId })).filter(message => message.role === "assistant")).toHaveLength(1);
  expect(await storage.listResourceProvenance({ causeKind: "provider_output" })).toEqual([]);
});

it.each(["cancel", "interrupt"] as const)("does not publish a ready text response after %s", async kind => {
  const f = await createStartedTurn(storage, { suffix: `text_${kind}` });
  const provider = new FakeProviderAdapter({ responseText: "Ready answer" });
  const stream = vi.spyOn(provider, "stream");
  const context = new AgentRunnerExecutionContext({ session: f.session, provider });
  await context.runProviderCompletion(() => context.buildReplayMessages(f.execution.sessionId), undefined, f.execution, 1, async () => {});
  if (kind === "cancel") await f.session.requestTurnCancel({ ...f.execution, reason: "user" });
  else await f.session.interruptTurn({ ...f.execution, reason: "user" });
  const result = await new WanexAgentRunner({ session: f.session, provider }).executeTurn({ execution: f.execution, heartbeat: async () => {} });
  expect(result.outcome).toBe(kind === "cancel" ? "cancelled" : "interrupted");
  expect(stream).toHaveBeenCalledTimes(1);
  expect((await f.session.listMessages({ sessionId: f.execution.sessionId })).filter(message => message.role === "assistant")).toEqual([]);
});

it("checkpoints and publishes a large multilingual tool response through persistent storage exactly once", async () => {
  const f = await createStartedTurn(storage, { suffix: "large_unicode_checkpoint" });
  const text = "广西城市天气 🌧️ café العربية\n".repeat(3_000);
  let calls = 0, invocations = 0;
  const tools = new ToolRegistry();
  tools.register({ name: "echo_document", description: "Return supplied fixture content", inputSchema: { type: "object" },
    risk: "read_only", idempotent: true, concurrency: "parallel_safe", resultMode: "immediate",
    runtimeBinding: createToolRuntimeBinding({ implementationId: "wanex.test.unicode-echo", implementationRevision: "1" }),
    async invoke(invocation) {
      invocations++;
      expect(invocation.input).toEqual({ text });
      return { outcome: "succeeded", toolCallId: invocation.toolCallId, content: jsonToolResultContent({ text }) };
    },
  });
  const provider = new FakeProviderAdapter({ responseText: "文档已整理 🌙" });
  const original = provider.stream.bind(provider);
  vi.spyOn(provider, "stream").mockImplementation(async function* (request) {
    if (++calls > 1) { yield* original(request); return; }
    yield { type: "reasoning_delta", partId: "thought", delta: text };
    yield { type: "tool_call_start", index: 0, toolCallId: "unicode-echo" };
    yield { type: "tool_call_delta", toolCallId: "unicode-echo", toolNameDelta: "echo_document", inputJsonDelta: JSON.stringify({ text }) };
    yield { type: "tool_call_end", toolCallId: "unicode-echo" };
    yield { type: "finish", reason: "tool_calls" };
  });
  const result = await new WanexAgentRunner({ session: f.session, provider, tools, toolPermissionPolicy: new AllowAllToolsPolicy() })
    .executeTurn({ execution: f.execution, heartbeat: async () => {} });
  expect(result.outcome).toBe("succeeded");
  expect(calls).toBe(2);
  expect(invocations).toBe(1);
  const records = await storage.listProviderInvocations({ turnId: f.execution.turnId });
  expect(records.map(record => record.state)).toEqual(["succeeded", "succeeded"]);
  for (const record of records) expect(record.responseDigest).toBe(digest(record.responseCheckpoint));
  expect(records[0]?.responseCheckpoint?.parts.find(part => part.id === "thought")).toMatchObject({ type: "reasoning", id: "thought", text });
  expect((await storage.listToolExecutions({ turnId: f.execution.turnId })).map(record => record.state)).toEqual(["succeeded"]);
  expect((await f.session.listMessages({ sessionId: f.execution.sessionId })).filter(message => message.role === "assistant")).toHaveLength(2);
});
