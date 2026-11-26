import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { createStorageTestStore, createTestTurnExecutionBinding } from "@wanex/storage/testing";
import { WanexSessionCore } from "@wanex/runtime/sessions";
import { modelEndpointConfigKey, modelEndpointToJson } from "@wanex/runtime/provider";
import { InMemoryResolvedSecret } from "@wanex/runtime/secrets";
import type { ModelEndpoint } from "@wanex/protocol";
import { createContextCompaction } from "../src/context-compaction.js";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});
async function fixture(count = 5, outputLimit = 512, reasoning = false) {
  const requests: Record<string, unknown>[] = [];
  const finishes: string[] = [];
  let held: Promise<void> | undefined;
  let release = () => {};
  let finish = "stop",
    summary = "Older decisions and completed work, summarized.";
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    requests.push(JSON.parse(Buffer.concat(chunks).toString()));
    if (held) await held;
    if (res.destroyed) return;
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(
      `data: ${JSON.stringify({ choices: [{ delta: { content: summary }, finish_reason: finishes.shift() ?? finish }] })}\n\ndata: [DONE]\n\n`,
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(async () => {
    release();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const dir = await mkdtemp(join(tmpdir(), "wanex-manual-context-"));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  const storage = createStorageTestStore({
    kind: "local-system-service",
    mode: "persistent",
    storeDir: dir,
    serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service"),
  });
  cleanups.push(() => storage.dispose());
  const endpoint: ModelEndpoint = {
    id: "manual-model",
    ...(reasoning ? { reasoningOptionId: "high" } : {}),
    protocol: { id: "openai-chat-completions" },
    connection: {
      id: "test",
      providerId: "custom",
      baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
      secretRef: "test:key",
    },
    model: {
      id: "manual-test",
      ...(reasoning ? { reasoning: {kind: "openai-effort" as const, options: [{id:"none",value:"none"},{id:"low",value:"low"},{id:"high",value:"high"}]} } : {}),
      operations: ["conversation"],
      inputModalities: ["text"],
      outputModalities: ["text"],
      features: reasoning ? ["reasoning"] : [],
      limits: { contextWindowTokens: 100000, maxOutputTokens: outputLimit },
      catalog: { source: "custom", catalogId: "manual-test", revision: "1" },
    },
  };
  await storage.putConfig(modelEndpointConfigKey(endpoint.id), modelEndpointToJson(endpoint));
  const session = new WanexSessionCore({ storage });
  await session.create({ id: "manual-session", kind: "agent" });
  async function append(index: number, settle = true) {
    const admitted = await session.submitTurn({
      id: `input-${index}`,
      turnId: `turn-${index}`,
      jobId: `job-${index}`,
      sessionId: "manual-session",
      principalId: "user",
      idempotencyKey: `input-${index}`,
      content: [{ type: "text", id: `q-${index}`, text: `question ${index}` }],
      executionBinding: createTestTurnExecutionBinding(endpoint),
    });
    if (!settle) return;
    const job = (await session.claimJob({
      workerId: "seed",
      leaseMs: 60000,
      kinds: ["session.turn"],
    }))!;
    const identity = {
      sessionId: "manual-session",
      turnId: admitted.turn.id,
      inputId: admitted.admission.inputId,
      jobId: job.id,
      workerId: "seed",
      leaseToken: job.leaseToken!,
    };
    const started = await session.startTurnAttempt(identity);
    const invocation = await session.beginProviderInvocation({
      ...identity,
      attemptId: started.attempt.id,
      inputResources: [],
      step: 1,
      invocationNumber: 1,
      requestDigest: `request-${index}`,
    });
    await session.settleTurn({
      ...identity,
      attemptId: started.attempt.id,
      outcome: "succeeded",
      providerInvocationId: invocation.id,
      assistantMessage: [
        {
          type: "text",
          id: `answer-${index}`,
          text: `${index <= 3 ? "older-history ".repeat(1300) : "recent response"}`,
        },
      ],
    });
  }
  for (let index = 1; index <= count; index++) await append(index);
  const options = {
    storage,
    secretResolver: {
      resolve: async () =>
        new InMemoryResolvedSecret({ ref: "test:key", provider: "test", value: "controlled-test" }),
    },
  };
  let port = createContextCompaction(options);
  cleanups.push(() => port.close());
  return {
    storage,
    endpoint,
    requests,
    append,
    get port() {
      return port;
    },
    hold() { held = new Promise<void>(resolve => { release = resolve; }); },
    release() { release(); held = undefined; },
    setFinishes: (values: string[]) => finishes.push(...values),
    setFinish(value: string) {
      finish = value;
    },
    setSummary(value: string) {
      summary = value;
    },
    async restart() {
      await port.close();
      port = createContextCompaction(options);
    },
  };
}
const read = { sessionId: "manual-session" };

it("compresses below the automatic waterline, serializes/deduplicates requests, retains history and persists the result", async () => {
  const f = await fixture();
  const invalidated = vi.fn();
  f.port.subscribe?.(invalidated);
  const canonical = await f.storage.listSessionMessages(read);
  const ready = await f.port.read(read);
  expect(ready.canCompact).toBe(true);
  const input = { ...read, sourceDigest: ready.sourceDigest!, requestId: "clicked-once" };
  const results = await Promise.all([
    f.port.compact(input),
    f.port.compact(input),
    f.port.compact({ ...input, requestId: "second-client" }),
  ]);
  expect(new Set(results.map((result) => result.operationId)).size).toBe(1);
  await expect
    .poll(async () => (await f.port.read(read)).state, { timeout: 10000 })
    .toBe("succeeded");
  await expect.poll(() => invalidated.mock.calls.length).toBe(1);
  expect(f.requests).toHaveLength(1);
  expect(f.requests[0]?.tools).toBeUndefined();
  const job = (await f.storage.listJobs({ kind: "memory.compaction" }))[0]!;
  expect(job).toMatchObject({ concurrencyKey: "session:manual-session", maxAttempts: 1 });
  const epoch = (await f.storage.getActiveContextEpoch(read))!;
  expect(epoch).toMatchObject({ state: "active", generationState: "succeeded" });
  expect(epoch.tokenSavings).toBeGreaterThan(1024);
  expect(epoch.cutSequence).toBe(canonical[5]!.sequence);
  expect(await f.storage.listSessionMessages(read)).toEqual(canonical);
  await f.port.compact(input);
  await f.restart();
  expect((await f.port.read(read)).state).toBe("succeeded");
  expect(f.requests).toHaveLength(1);
});

it("rejects stale previews, short history and active turns before any summary request", async () => {
  const f = await fixture(2);
  expect(await f.port.read(read)).toMatchObject({
    canCompact: false,
    reason: "no_compactable_turns",
  });
  for (let i = 3; i <= 5; i++) await f.append(i);
  const preview = await f.port.read(read);
  expect(preview.canCompact).toBe(true);
  await f.append(6);
  expect(
    await f.port.compact({ ...read, sourceDigest: preview.sourceDigest!, requestId: "stale" }),
  ).toMatchObject({ canCompact: false, reason: "source_changed" });
  await f.append(7, false);
  expect(await f.port.read(read)).toMatchObject({ canCompact: false, reason: "busy" });
  expect(f.requests).toHaveLength(0);
  expect(await f.storage.listJobs({ kind: "memory.compaction" })).toHaveLength(0);
});

it("keeps the previous context when summary generation fails and permits an explicit fresh retry", async () => {
  const f = await fixture();
  f.setFinish("length");
  const preview = await f.port.read(read);
  await f.port.compact({ ...read, sourceDigest: preview.sourceDigest!, requestId: "first" });
  await expect.poll(async () => (await f.port.read(read)).state, { timeout: 10000 }).toBe("failed");
  expect(await f.storage.getActiveContextEpoch(read)).toBeNull();
  expect((await f.port.read(read)).failure).toBe("summary_truncated");
  expect(f.requests).toHaveLength(1);
  f.setFinish("stop");
  const retry = await f.port.read(read);
  await f.port.compact({ ...read, sourceDigest: retry.sourceDigest!, requestId: "explicit-retry" });
  await expect
    .poll(async () => (await f.port.read(read)).state, { timeout: 10000 })
    .toBe("succeeded");
  expect(f.requests).toHaveLength(2);
});

it("recovers a committed request after enqueue interruption, while status reads remain read-only", async () => {
  const f = await fixture();
  const preview = await f.port.read(read);
  const enqueue = vi
    .spyOn(f.storage, "enqueueJob")
    .mockRejectedValueOnce(new Error("Controlled enqueue interruption"));
  await expect(
    f.port.compact({
      ...read,
      sourceDigest: preview.sourceDigest!,
      requestId: "committed-before-crash",
    }),
  ).rejects.toThrow();
  expect((await f.port.read(read)).state).toBe("failed");
  expect(await f.storage.listJobs({ kind: "memory.compaction" })).toHaveLength(0);
  expect(f.requests).toHaveLength(0);
  enqueue.mockRestore();
  await f.restart();
  await expect
    .poll(async () => (await f.port.read(read)).state, { timeout: 10000 })
    .toBe("succeeded");
  expect(f.requests).toHaveLength(1);
});

it("rejects corrupt persisted intent and never dispatches its payload", async () => {
  const f = await fixture();
  await f.port.read(read);
  const { createHash } = await import("node:crypto");
  await f.storage.putConfig(
    "assistant.context-compaction." + createHash("sha256").update(read.sessionId).digest("hex"),
    { requestId: "corrupt", jobId: "other-job", payload: {} },
  );
  await expect(f.port.read(read)).rejects.toThrow();
  await f.restart();
  await expect(f.port.read(read)).rejects.toThrow();
  expect(f.requests).toHaveLength(0);
  expect(await f.storage.listJobs({ kind: "memory.compaction" })).toHaveLength(0);
});

it("keeps the original context if the returned summary does not actually reduce it", async () => {
  const f = await fixture();
  f.setSummary("Long summary that ignores the requested output budget. ".repeat(5000));
  const preview = await f.port.read(read);
  await f.port.compact({
    ...read,
    sourceDigest: preview.sourceDigest!,
    requestId: "ineffective-summary",
  });
  await expect.poll(async () => (await f.port.read(read)).state, { timeout: 10000 }).toBe("failed");
  expect(await f.storage.getActiveContextEpoch(read)).toBeNull();
  expect(f.requests).toHaveLength(1);
});

it("reports an already activated summary as applied even if scheduler acknowledgement failed", async () => {
  const f = await fixture();
  const complete = vi
    .spyOn(f.storage, "completeJob")
    .mockRejectedValueOnce(new Error("Acknowledgement interrupted"));
  const preview = await f.port.read(read);
  await f.port.compact({
    ...read,
    sourceDigest: preview.sourceDigest!,
    requestId: "activation-before-ack",
  });
  await expect
    .poll(async () => (await f.storage.listJobs({ kind: "memory.compaction" }))[0]?.state, {
      timeout: 10000,
    })
    .toBe("failed");
  expect((await f.port.read(read)).state).toBe("succeeded");
  expect(await f.storage.getActiveContextEpoch(read)).not.toBeNull();
  complete.mockRestore();
  await f.restart();
  expect((await f.port.read(read)).state).toBe("succeeded");
  expect(f.requests).toHaveLength(1);
});


it("automatically retries a truncated summary with a larger frozen generation allowance and one activation", async () => {
  const f = await fixture(5, 32768, true);
  f.setFinishes(["length", "stop"]);
  const preview = await f.port.read(read);
  await f.port.compact({ ...read, sourceDigest: preview.sourceDigest!, requestId: "recover-truncation" });
  await expect.poll(async () => (await f.port.read(read)).state, { timeout: 10000 }).toBe("succeeded");
  expect(f.requests).toHaveLength(2);
  expect(f.requests.map(body => body.max_tokens)).toEqual([16384, 32768]);
  expect(f.requests.map(body => body.reasoning_effort)).toEqual(["none", "none"]);
  expect(f.requests[0]!.messages).toEqual(f.requests[1]!.messages);
  expect(f.requests.every(body => body.tools === undefined)).toBe(true);
  const active = await f.storage.getActiveContextEpoch(read);
  expect(active).toMatchObject({ generationAttempt: 2, state: "active" });
  expect(await f.storage.listContextEpochs(read)).toHaveLength(1);
  expect(await f.storage.listSessionMessages(read)).toHaveLength(10);
});

it("cancels the exact durable operation and fences stale Stop after a new request", async () => {
  const f = await fixture();
  f.hold();
  const preview = await f.port.read(read);
  const first = await f.port.compact({...read, sourceDigest:preview.sourceDigest!,requestId:"cancel-first"});
  await expect.poll(() => f.requests.length,{timeout:10000}).toBe(1);
  const cancelled = await f.port.cancel({...read,operationId:first.operationId!});
  expect(cancelled.state).toBe("cancelled");
  expect((await f.port.cancel({...read,operationId:first.operationId!})).state).toBe("cancelled");
  expect((await f.storage.listContextEpochs(read))[0]).toMatchObject({generationState:"cancelled"});
  expect(await f.storage.getActiveContextEpoch(read)).toBeNull();
  f.release();
  f.hold();
  const current = await f.port.read(read);
  const second = await f.port.compact({...read,sourceDigest:current.sourceDigest!,requestId:"after-cancel"});
  await expect.poll(() => f.requests.length,{timeout:10000}).toBe(2);
  const stale = await f.port.cancel({...read,operationId:first.operationId!});
  expect(stale.operationId).toBe(second.operationId);
  expect(stale.state).toBe("running");
  f.release();
  await expect.poll(async () => (await f.port.read(read)).state,{timeout:10000}).toBe("succeeded");
  expect((await f.port.cancel({...read,operationId:second.operationId!})).state).toBe("succeeded");
  expect(f.requests).toHaveLength(2);
});

it("uses the explicit lightweight route and persists its exact summary binding", async () => {
  const f = await fixture();
  const light = { ...f.endpoint, id: "light-endpoint", model: { ...f.endpoint.model, id: "light-wire" } };
  await f.storage.putConfig(modelEndpointConfigKey(light.id), modelEndpointToJson(light));
  await f.storage.putConfig("wanex-app.lightweight.endpointId", light.id);
  const ready = await f.port.read(read);
  await f.port.compact({ ...read, sourceDigest: ready.sourceDigest!, requestId: "light-summary" });
  await expect.poll(async () => (await f.port.read(read)).state, { timeout: 10000 }).toBe("succeeded");
  expect(f.requests).toHaveLength(1);
  expect(f.requests[0]?.model).toBe("light-wire");
  const epoch = (await f.storage.getActiveContextEpoch(read))!;
  expect(JSON.stringify(epoch)).toContain("light-wire");
});
