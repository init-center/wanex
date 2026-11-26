import { WanexAgentRuntime } from "@wanex/runtime/host";
import { sessionTitleStream } from "./support/session-title.js";
import { createHostSurfaceClient } from "@wanex/assistant-ui/host";
import { projectSurfaceEvent } from "@wanex/assistant-ui";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { createStorageTestStore, createTestTurnExecutionBinding } from "@wanex/storage/testing";
import { modelEndpointToJson, modelEndpointConfigKey, readProviderCallRecords } from "@wanex/runtime/provider";
import { InMemoryResolvedSecret } from "@wanex/runtime/secrets";
import type { MessagePart, ModelEndpoint } from "@wanex/protocol";
import { createSessionTitles } from "../src/session-titles.js";
import { startAssistantHost } from "../src/application/index.js";

const cleanups: (() => Promise<unknown> | unknown)[] = [];
afterEach(async () => { for (const close of cleanups.splice(0).reverse()) await close(); });

async function fixture(options: { text?: string; title?: string; reserved?: boolean; seed?: boolean; protocol?: "anthropic-messages" | "gemini-generate-content"; content?: readonly MessagePart[] } = {}) {
  const requests: Record<string, any>[] = [];
  let held = false;
  const releases = new Set<() => void>();
  const release = () => { for (const done of releases) done(); releases.clear(); };
  let reply = '{"title":"优化对话切换性能"}';
  let finish = "stop";
  let status = 200;
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    requests.push(JSON.parse(Buffer.concat(chunks).toString()));
    if (held) await new Promise<void>(done => { releases.add(done); res.once("close", done); });
    if (res.destroyed) return;
    res.writeHead(status, { "content-type": "text/event-stream" });
    if (options.protocol !== undefined) { res.end(sessionTitleStream(requests.at(-1))); return; }
    res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: reply }, finish_reason: finish }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(async () => { release(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); });
  const storeDir = await mkdtemp(join(tmpdir(), "wanex-titles-"));
  cleanups.push(() => rm(storeDir, { recursive: true, force: true }));
  const serviceBin = join(import.meta.dirname, "../../../target/debug/wanex-system-service");
  const storage = createStorageTestStore({ kind: "local-system-service", mode: "persistent", storeDir, serviceBin });
  cleanups.push(() => storage.dispose());
  const endpoint: ModelEndpoint = { id: "title-model", connection: { id: "test", providerId: "custom", baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}`, secretRef: "test:key" }, protocol: { id: options.protocol ?? "openai-chat-completions" },
    model: { id: "title-wire", operations: ["conversation"], inputModalities: ["text"], outputModalities: ["text"], features: ["reasoning"], catalog: { source: "custom", catalogId: "titles", revision: "1" },
      ...(options.protocol ? {} : { reasoning: { kind: "openai-effort" as const, options: [{ id: "high", value: "high" }, { id: "low", value: "low" }] } }), limits: { maxOutputTokens: 16_384 } }, ...(options.protocol ? {} : { reasoningOptionId: "high" }) };
  await storage.putConfig(modelEndpointConfigKey(endpoint.id), modelEndpointToJson(endpoint));
  const content = options.content ?? [{ type: "text" as const, id: "question", text: options.text ?? "请分析并优化会话切换时的性能" }];
  if (options.seed !== false) {
    await storage.createSession({ id: "session", kind: "agent", ...(options.reserved ? {} : { title: options.title ?? (options.text ?? "请分析并优化会话切换时的性能"), titleSource: options.title === undefined ? "fallback" as const : "user" as const }) });
    await storage.submitSessionTurn({ sessionId: "session", id: "input", turnId: "turn", jobId: "job", principalId: "user", idempotencyKey: "first", content,
      origin: { kind: "interactive", sourceRef: "assistant" }, executionBinding: createTestTurnExecutionBinding(endpoint) });
  }
  const secretResolver = { resolve: async () => new InMemoryResolvedSecret({ ref: "test:key", provider: "test", value: "controlled-title-key" }) };
  const titles = createSessionTitles({ storage, secretResolver });
  cleanups.push(() => titles.close());
  return { storage, titles, endpoint, storeDir, serviceBin, secretResolver, requests,
    reference: { sessionId: "session", inputId: "input", turnId: "turn", jobId: "job" },
    hold() { held = true; }, release() { held = false; release(); },
    setReply(value: string, reason = "stop") { reply = value; finish = reason; }, fail() { status = 503; },
  };
}

describe("automatic conversation titles", () => {
  it("uses a text-only background request with minimal reasoning and accounts usage separately without moving the session", async () => {
    const f = await fixture();
    const before = (await f.storage.getSession("session"))!;
    const changed = vi.fn();
    f.titles.subscribe(changed);
    await f.titles.request(f.reference);
    const saved = (await f.storage.getSession("session"))!;
    expect(saved.title).toBe("优化对话切换性能");
    expect(saved.updatedAt).toBe(before.updatedAt);
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0]!).toMatchObject({ model: "title-wire", reasoning_effort: "low", max_tokens: 16_384 });
    expect(f.requests[0]!.tools).toBeUndefined();
    expect(f.requests[0]!.messages).toHaveLength(2);
    expect(await f.storage.listSessionMessages({ sessionId: "session" })).toEqual([]);
    expect(changed).toHaveBeenCalledTimes(1);
    const calls = await readProviderCallRecords(f.storage, { sessionId: "session" });
    expect(calls).toMatchObject([{ purpose: "session_title", state: "completed", counts: { inputTokens: 100, outputTokens: 20 } }]);
    await f.titles.request(f.reference);
    const restarted = createSessionTitles({ storage: f.storage, secretResolver: f.secretResolver });
    await restarted.request(f.reference);
    await restarted.close();
    expect(f.requests).toHaveLength(1);
  });

  it.each(["anthropic-messages", "gemini-generate-content"] as const)("uses the shared %s adapter for auxiliary naming", async protocol => {
    const f = await fixture({ protocol });
    await f.titles.request(f.reference);
    expect((await f.storage.getSession("session"))!.title).toBe("测试会话");
    expect(f.requests).toHaveLength(1);
    expect(f.requests[0]!.tools).toBeUndefined();
    expect(f.requests[0]!.tool_choice).toBeUndefined();
  });

  it("bounds concurrent naming and cancels queued sessions before dispatch", async () => {
    const f = await fixture(); f.hold();
    const references = [f.reference];
    for (let index = 1; index <= 3; index++) {
      const sessionId = `session_${index}`;
      const inputId = `input_${index}`;
      const turnId = `turn_${index}`;
      const jobId = `job_${index}`;
      await f.storage.createSession({ id: sessionId, kind: "agent", title: "Waiting title", titleSource: "fallback" });
      await f.storage.submitSessionTurn({ sessionId, id: inputId, turnId, jobId, principalId: "user", idempotencyKey: `first_${index}`,
        content: [{ type: "text", id: `question_${index}`, text: "Waiting title" }], executionBinding: createTestTurnExecutionBinding(f.endpoint) });
      references.push({ sessionId, inputId, turnId, jobId });
    }
    const requests = references.map(reference => f.titles.request(reference));
    await vi.waitFor(() => expect(f.requests).toHaveLength(2));
    f.titles.cancel("session_2");
    f.release();
    await Promise.all(requests);
    expect(f.requests).toHaveLength(3);
    expect((await f.storage.getSession("session_2"))!.title).toBe("Waiting title");
    expect((await f.storage.getSession("session_3"))!.title).toBe("优化对话切换性能");
  });

  it("bounds long Unicode requests while retaining the final task and ignoring internal content", async () => {
    const text = "项目背景：" + "背景😀".repeat(5000) + "\n最终要求：重构 MCP 连接管理";
    const f = await fixture({ content: [{ type: "text", id: "internal", visibility: "internal", text: "private-system-envelope" }, { type: "text", id: "question", text }] });
    await f.titles.request(f.reference);
    const payload = JSON.parse(f.requests[0]!.messages[1].content);
    expect(payload.request.truncated).toBe(true);
    expect(payload.request.beginning).toContain("项目背景");
    expect(payload.request.end).toContain("最终要求：重构 MCP 连接管理");
    expect(JSON.stringify(payload)).not.toMatch(/private-system-envelope|\ufffd/);
    expect(Buffer.byteLength(payload.request.beginning + payload.request.end)).toBeLessThanOrEqual(6000);
    const source = await f.storage.readSessionTurnQueue({ sessionId: "session", lookupTurnId: "turn" });
    expect(source.lookup!.input.content).toContainEqual({ type: "text", id: "question", text });
  });

  it("coalesces duplicate submissions and protects even an identical manual rename during generation", async () => {
    const f = await fixture(); f.hold();
    const first = f.titles.request(f.reference);
    const duplicate = f.titles.request(f.reference);
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    const session = (await f.storage.getSession("session"))!;
    await f.storage.renameSession({ sessionId: session.id, expectedRevision: session.revision, title: "请分析并优化会话切换时的性能" });
    f.release(); await Promise.all([first, duplicate]);
    expect((await f.storage.getSession("session"))!.title).toBe("请分析并优化会话切换时的性能");
    expect(f.requests).toHaveLength(1);
  });

  it.each([
    ["not-json", "stop"], ['{"title":"unfinished"}', "length"], ['{"title":"line\\nbreak"}', "stop"], ['{"title":"x","extra":1}', "stop"], ['{"title":""}', "stop"], ['{"title":"' + "字".repeat(81) + '"}', "stop"],
  ])("retains the fallback and consumes failed output: %s / %s", async (reply, reason) => {
    const f = await fixture(); f.setReply(reply, reason);
    await f.titles.request(f.reference); await f.titles.request(f.reference);
    expect((await f.storage.getSession("session"))!.title).toBe("请分析并优化会话切换时的性能");
    expect(f.requests).toHaveLength(1);
  });

  it("never silently falls back when an explicit lightweight model is missing", async () => {
    const f = await fixture();
    await f.storage.putConfig("wanex-app.lightweight.endpointId", "missing");
    await f.titles.request(f.reference);
    expect(f.requests).toHaveLength(0);
    expect((await f.storage.getSession("session"))!.title).toBe("请分析并优化会话切换时的性能");
  });

  it("uses the selected lightweight endpoint instead of the main route", async () => {
    const f = await fixture();
    const light = { ...f.endpoint, id: "light", model: { ...f.endpoint.model, id: "light-wire" } };
    await f.storage.putConfig(modelEndpointConfigKey("light"), modelEndpointToJson(light));
    await f.storage.putConfig("wanex-app.lightweight.endpointId", "light");
    await f.titles.request(f.reference);
    expect(f.requests[0]!.model).toBe("light-wire");
  });

  it("keeps explicit titles without dispatch", async () => {
    const f = await fixture({ title: "My chosen name" });
    await f.titles.request(f.reference);
    expect(f.requests).toHaveLength(0);
    expect((await f.storage.getSession("session"))!.title).toBe("My chosen name");
  });

  it("consumes network failures and abandoned requests rather than retrying", async () => {
    const f = await fixture(); f.fail();
    await f.titles.request(f.reference); await f.titles.request(f.reference);
    expect(f.requests).toHaveLength(1);
    expect((await f.storage.getSession("session"))!.title).toBe("请分析并优化会话切换时的性能");
    expect(await readProviderCallRecords(f.storage, { sessionId: "session" })).toMatchObject([{ state: "failed", purpose: "session_title" }]);
  });

  it("publishes a fallback for reserved sessions and cancels promptly on close", async () => {
    const f = await fixture({ reserved: true }); f.hold();
    const pending = f.titles.request(f.reference);
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    expect((await f.storage.getSession("session"))!.title).toBe("请分析并优化会话切换时的性能");
    await f.titles.close(); await pending;
    f.release();
    expect((await f.storage.getSession("session"))!.title).toBe("请分析并优化会话切换时的性能");
    expect(f.requests).toHaveLength(1);
  });

  it("uses the admitted main model snapshot even if its mutable configuration changes", async () => {
    const f = await fixture();
    await f.storage.putConfig(modelEndpointConfigKey(f.endpoint.id), modelEndpointToJson({ ...f.endpoint, model: { ...f.endpoint.model, id: "new-wire" } }));
    await f.titles.request(f.reference);
    expect(f.requests[0]!.model).toBe("title-wire");
  });

  it("handles pure attachments without reading bytes or making an AI request", async () => {
    const f = await fixture({ seed: false });
    const resource = await f.storage.ingestResource({ kind: "image", content: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"), mediaType: "image/png" });
    const fileEndpoint = { ...f.endpoint, model: { ...f.endpoint.model, inputModalities: ["text", "image"] as const } };
    await f.storage.putConfig(modelEndpointConfigKey(fileEndpoint.id), modelEndpointToJson(fileEndpoint));
    await f.storage.createSession({ id: "session", kind: "agent", title: "Resource conversation", titleSource: "fallback" });
    const runtime = new WanexAgentRuntime({ storage: f.storage, workerId: "attachment-admission" });
    const admitted = await runtime.submitUserTurn({ sessionId: "session", inputId: "input", turnId: "turn", jobId: "job", modelEndpointId: fileEndpoint.id, content: [{ type: "resource", resourceId: resource.id }] });
    expect(admitted.receipt.turn.id).toBe("turn");
    const read = vi.spyOn(f.storage, "readResourceContent");
    await f.titles.request(f.reference);
    expect((await f.storage.getSession("session"))!.title).toBe("Image conversation");
    expect(read).not.toHaveBeenCalled();
    expect(f.requests).toHaveLength(0);
  });

  it("aborts timed-out requests and never retries them automatically", async () => {
    const f = await fixture(); f.hold();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const pending = f.titles.request(f.reference);
      await vi.waitFor(() => expect(f.requests).toHaveLength(1));
      await vi.advanceTimersByTimeAsync(15_001);
      await pending;
    } finally { vi.useRealTimers(); }
    await f.titles.request(f.reference);
    expect(f.requests).toHaveLength(1);
    expect((await f.storage.getSession("session"))!.title).toBe("请分析并优化会话切换时的性能");
  });

  it("wires acknowledged real Host submissions through Surface invalidations and retains the originating conversation", async () => {
    const f = await fixture({ seed: false }); f.hold();
    await f.storage.putConfig("wanex-app.lightweight.endpointId", f.endpoint.id);
    const main: ModelEndpoint = { id: "main", connection: { id: "fake", providerId: "fake" }, protocol: { id: "fake" }, model: { id: "fake", operations: ["conversation"], inputModalities: ["text"], outputModalities: ["text"], features: [], catalog: { source: "builtin", catalogId: "test", revision: "1" } } };
    const host = await startAssistantHost({ storage: { kind: "store-dir", storeDir: f.storeDir }, serviceBin: f.serviceBin, modelEndpoint: main, secretResolver: f.secretResolver });
    cleanups.push(() => host.close());
    const events: string[] = [];
    host.surface.subscribeSurfaceEvents(event => events.push(`${event.type}:${event.command}`));
    const client = createHostSurfaceClient({ surface: host.surface });
    let invalidations = 0;
    const unsubscribe = client.subscribeSurfaceEvents(event => {
      if (event.command === "readHome" && projectSurfaceEvent(event)?.kind === "snapshot-invalidated") invalidations++;
    });
    cleanups.push(unsubscribe);
    const result = await client.submitConversationOperation({ text: "优化对话切换性能" });
    expect(result.ok).toBe(true);
    await vi.waitFor(() => expect(f.requests).toHaveLength(1));
    // Main submission returned while the title provider is still held.
    await host.shell.startNewConversation();
    f.release();
    await vi.waitFor(async () => {
      const sessions = await f.storage.listSessions({ kind: "agent" });
      expect(sessions.find(session => session.title === "优化对话切换性能")).toBeDefined();
      expect(events.filter(event => event === "assistant.surface.state_changed:readHome")).toHaveLength(1);
    });
    expect(host.shell.status().state.selection).toBeUndefined();
    expect(f.requests).toHaveLength(1);
    expect(invalidations).toBe(1);
    const home = await client.readHome();
    expect(home.ok).toBe(true);
    expect(JSON.stringify(home)).toContain("优化对话切换性能");
  });
});
