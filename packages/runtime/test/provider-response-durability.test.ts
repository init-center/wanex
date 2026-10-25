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
    const empty = { ...request.response, parts: [] };
    await expect(storage.checkpointProviderInvocation({ ...request, response: empty, responseDigest: digest(empty) })).rejects.toThrow(/bounds/);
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
