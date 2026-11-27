import { handleSessionTitleRequest } from "./support/session-title.js";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { EnvSecretProvider, SecretResolver } from "@wanex/runtime/secrets";
import { createStorageTestStore } from "@wanex/storage/testing";
import { startWorkspaceAssistantHost } from "../src/application/workspace.js";

it("attributes pending user memory to exact input and injects only after confirmation through restart and switches", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wanex-user-memory-"));
  type Wire = { messages: { role: string; content: unknown }[]; tools?: { function: { name: string; parameters?: { properties?: Record<string, unknown>; required?: string[] } } }[] };
  const wires: Wire[] = []; let suggest: Record<string, unknown> | undefined = { intent: "review", scope: "user", text: "My timezone is America/New_York." }; let read: Record<string, string> | undefined; let revokeBeforeRead: (() => Promise<void>) | undefined;
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const wire = JSON.parse(Buffer.concat(chunks).toString()) as Wire;
    if (handleSessionTitleRequest(wire, response)) return;
    wires.push(wire);
    const lastUser = wire.messages.map(message => message.role).lastIndexOf("user");
    const shouldCall = suggest && !wire.messages.slice(lastUser).some(message => message.role === "tool") && wire.tools?.some(tool => tool.function.name === "manage_conversation_memory");
    const shouldRead = read && !wire.messages.slice(lastUser).some(message => message.role === "tool") &&
      wire.tools?.some(tool => tool.function.name === "read_memory");
    if (shouldRead) await revokeBeforeRead?.();
    const delta = shouldRead ? { role: "assistant", tool_calls: [{ index: 0, id: "memory-read", type: "function", function: { name: "read_memory", arguments: JSON.stringify(read) } }] } : shouldCall ? { role: "assistant", tool_calls: [{ index: 0, id: "memory-call", type: "function", function: { name: "manage_conversation_memory", arguments: JSON.stringify(suggest) } }] } : { role: "assistant", content: "Done" };
    response.writeHead(200, { "content-type": "text/event-stream" }); response.end(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: shouldCall || shouldRead ? "tool_calls" : "stop" }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); if (!address || typeof address === "string") throw new Error("Fixture did not listen");
  const serviceBin = join(import.meta.dirname, "../../../target/debug/wanex-system-service");
  const endpoint = { id: "memory-fixture", connection: { id: "fixture", providerId: "openai-compatible", baseUrl: `http://127.0.0.1:${address.port}/v1`, secretRef: "env://WANEX_MEMORY_TEST" }, protocol: { id: "openai-chat-completions" as const }, model: { id: "fixture", operations: ["conversation" as const], inputModalities: ["text" as const], outputModalities: ["text" as const], features: ["tool_calling" as const], catalog: { source: "custom" as const, catalogId: "memory-test", revision: "1" } } };
  const options = {
    storage: { kind: "store-dir" as const, storeDir: directory, mode: "persistent" as const }, serviceBin,
    workspace: { hostId: "user-memory-test" },
    secretResolver: new SecretResolver([new EnvSecretProvider({ WANEX_MEMORY_TEST: "fixture-only" })]),
    modelEndpoints: { activeEndpointId: endpoint.id, endpoints: [endpoint, {
      ...endpoint, id: "text-only", model: { ...endpoint.model, id: "text-only", features: [] },
    }] },
  };
  let host = await startWorkspaceAssistantHost(options);
  const storage = createStorageTestStore({ kind: "local-system-service", mode: "persistent", storeDir: directory, serviceBin });
  const scope = { kind: "user", id: "self" } as const;
  const system = (wire: Wire) => JSON.stringify(wire.messages.filter(message => message.role === "system"));
  async function submit(sessionId: string, text = "My timezone is America/New_York. Remember this timezone.",
    selection?: { modelEndpointId?: string; assistantId?: string; conversationMode?: "plan" }) {
    const count = wires.length;
    await host.shell.submitConversationOperation({ sessionId, text, ...selection });
    await expect.poll(async () => (await storage.listSessionTurns({ sessionId, limit: 1 }))[0]?.state, { timeout: 10000 }).toBe("succeeded");
    return wires[count]!;
  }
  try {
    await host.shell.memory.configure({ scope, expectedRevision: null, recall: true, suggestions: true });
    const first = await submit("first");
    expect(first.tools?.some(tool => tool.function.name === "manage_conversation_memory")).toBe(true);
    const candidate = (await host.shell.memory.read({ scope })).records[0]!;
    expect(candidate.state).toBe("candidate");
    const input = (await storage.listSessionInputs({ sessionId: "first" }))[0]!;
    expect(candidate.source).toMatchObject({ conversationId: "first", messageId: input.id, revision: 1 });
    suggest = undefined;
    expect(system(await submit("before-confirm"))).not.toContain("America/New_York");
    read = { operation: "list" };
    const pendingRead = wires.length;
    await submit("pending-overview", "你记住了关于我的哪些内容？");
    const pendingOutput = wires.slice(pendingRead).flatMap(wire => wire.messages.filter(message => message.role === "tool"));
    expect(pendingOutput).toHaveLength(1);
    expect(JSON.stringify(pendingOutput)).toContain("total");
    expect(JSON.stringify(pendingOutput)).not.toContain("America/New_York");
    read = undefined;
    await host.shell.memory.decide({ scope, id: candidate.id, expectedRevision: candidate.revision, decision: "confirm" });
    expect(system(await submit("after-confirm"))).toContain("America/New_York");
    await host.close(); host = await startWorkspaceAssistantHost(options);
    expect((await host.shell.memory.read({ scope })).records[0]!.state).toBe("saved");
    expect(system(await submit("after-restart"))).toContain("America/New_York");
    const personal = "1997 年出生。";
    const hiking = "我这个年纪适合爬山吗";
    const save = (id: string, text: string) => host.shell.memory.save({ scope, id, expectedRevision: null, text, state: "saved" });
    await save("mem_birth", personal);
    const beforeHiking = wires.length;
    const implicit = await submit("implicit-lookup", hiking, { modelEndpointId: "text-only" });
    expect(system(implicit)).toContain(personal);
    expect(implicit.tools ?? []).toEqual([]);
    expect(wires).toHaveLength(beforeHiking + 1);
    const implicitTurn = (await storage.listSessionTurns({ sessionId: "implicit-lookup", limit: 1 }))[0]!;
    expect(await host.shell.memory.used({ sessionId: "implicit-lookup", turnId: implicitTurn.id }))
      .toMatchObject({ available: true, records: expect.arrayContaining([expect.objectContaining({ id: "mem_birth" })]) });
    expect(system(await submit("planning", hiking, { conversationMode: "plan" }))).not.toContain(personal);
    const planningTurn = (await storage.listSessionTurns({ sessionId: "planning", limit: 1 }))[0]!;
    expect(await host.shell.memory.used({ sessionId: "planning", turnId: planningTurn.id }))
      .toMatchObject({ available: true, records: [] });
    await host.shell.assistants.save({
      id: "asst_recall", expectedRevision: null, archived: false,
      definition: { name: "Recall", description: "", identity: "", workingRules: "", access: "workspace" },
    });
    expect(system(await submit("assistant-shares", hiking, { assistantId: "asst_recall" }))).toContain(personal);
    await host.shell.memory.configure({ scope: { kind: "assistant", id: "asst_recall" }, expectedRevision: null, recall: true, suggestions: false, useUserMemory: false });
    expect(system(await submit("assistant-private", hiking, { assistantId: "asst_recall" }))).not.toContain(personal);
    const oversized = await save("mem_oversized", "XYZ".repeat(360));
    expect(oversized.kind).toBe("assistant.memory.saved");
    expect(system(await submit("large-note", hiking))).toContain(personal);
    await host.shell.memory.save({ scope, id: "mem_oversized", expectedRevision: 1, text: "", state: "forgotten" });
    expect(system(await submit("forgotten-note", hiking))).toContain(personal);
    for (const index of [1, 2, 3]) await save(`mem_z_extra_${index}`, `Unrelated note ${index}`);
    expect(system(await submit("five-memories", hiking))).toContain(personal);
    for (let index = 4; index <= 100; index++) await save(`mem_z_extra_${index}`, `Unrelated note ${index}`);
    await save("mem_release", "改用增量发布，避免每次都重新下载整个安装包。");
    await save("mem_tool", "taskCenter_create_task_context 负责创建任务上下文。");
    await save("mem_lexical_decoy", "taskCenter create task context describes a broad family of actions.");
    await save("mem_shanghai", "上海滨江附近有一条步道。");
    const beforeLarge = wires.length;
    const large = await submit("large-collection", "以我的年龄，周末徒步有什么要留意的？", { modelEndpointId: "text-only" });
    expect(system(large)).toContain(personal);
    expect(system(large)).not.toContain("Unrelated note");
    expect(wires).toHaveLength(beforeLarge + 1);

    async function lookup(session: string, question: string, operation: Record<string, string>) {
      read = operation;
      const before = wires.length;
      await submit(session, question);
      const results = wires.slice(before).flatMap(wire => wire.messages.filter(message => message.role === "tool"));
      expect(results).toHaveLength(1);
      return JSON.stringify(results[0]);
    }
    const outline = await lookup("memory-topics", "有哪些过往工作可以查？", { operation: "topics" });
    expect(outline).toContain("software_delivery");
    expect(outline).not.toContain("安装包");
    expect(await lookup("memory-topic", "上次为什么改那套流程？", { operation: "topic", topic: "software_delivery" }))
      .toContain("改用增量发布");
    expect(await lookup("memory-search-zh", "上次提到的上海在哪里？", { operation: "search", query: "上海" }))
      .toContain("上海滨江");
    const codeResult = await lookup("memory-search-code", "之前说的工具是哪个？", { operation: "search", query: "taskCenter_create_task_context" });
    expect(JSON.parse(JSON.parse(codeResult).content)[0].value.records[0].id).toBe("mem_tool");
    expect(await lookup("memory-search-empty", "有北极熊的笔记吗？", { operation: "search", query: "北极熊" }))
      .toContain("no_match");
    expect(await lookup("memory-overview", "给出你所知道的我的信息", { operation: "list" })).toContain("America/New_York");
    read = undefined;
    await host.shell.memory.save({ scope, id: "mem_birth", expectedRevision: 1, text: "1998 年出生。", state: "saved" });
    const corrected = system(await submit("corrected-birth", hiking));
    expect(corrected).toContain("1998 年出生。");
    expect(corrected).not.toContain(personal);
    await host.shell.memory.save({ scope, id: "mem_birth", expectedRevision: 2, text: "", state: "forgotten" });
    const forgotten = system(await submit("forgotten-birth", hiking));
    expect(forgotten).not.toContain("1998 年出生。");
    expect(forgotten).not.toContain(personal);
    const phrase = "你下回不用再问，代码例子给我 TypeScript 就行。";
    suggest = { intent: "explicit", scope: "user", text: "代码示例默认用 TypeScript。" };
    const beforeExplicit = wires.length;
    const writeCall = await submit("free-form-write", phrase);
    const toolSchema = writeCall.tools?.find(tool => tool.function.name === "manage_conversation_memory")?.function.parameters;
    expect(toolSchema?.required).toEqual(["intent", "scope"]);
    expect(toolSchema?.properties).not.toHaveProperty("evidence");
    expect(wires).toHaveLength(beforeExplicit + 2);
    const explicit = (await host.shell.memory.read({ scope, conversationId: "free-form-write" })).records[0]!;
    expect(explicit).toMatchObject({ state: "saved", text: "代码示例默认用 TypeScript。", source: { excerpt: phrase } });

    const receipt = wires[beforeExplicit + 1]!.messages.find(message => message.role === "tool");
    expect(JSON.parse(String(receipt?.content))).toMatchObject([{ value: { state: "saved", savedText: explicit.text } }]);

    suggest = { ...suggest, evidence: "Fake evidence", text: "This must not be persisted." };
    await submit("invalid-evidence", "这次用 JavaScript 就行。");
    expect((await host.shell.memory.read({ scope, conversationId: "invalid-evidence" })).records).toEqual([]);
    suggest = { intent: "explicit", scope: "group", text: "Do not save a group memory from ordinary chat." };
    await submit("invalid-scope", "这次临时测试。");
    expect((await host.shell.memory.read({ scope, conversationId: "invalid-scope" })).records).toEqual([]);
    suggest = undefined;
    const beforeTemporary = wires.length;
    await submit("temporary", "这次用英文回答。");
    expect(wires).toHaveLength(beforeTemporary + 1);

    const legacyPreference = "我通常希望回答简短。";
    suggest = { intent: "preference", scope: "user", text: "回答保持简洁。", preferenceKind: "brevity" };
    await submit("legacy-discovery", legacyPreference);
    const legacy = (await host.shell.memory.read({ scope, conversationId: "legacy-discovery" })).records[0]!;
    expect(legacy).toMatchObject({ state: "candidate", reviewPreference: true });
    const decision = { scope, id: legacy.id, expectedRevision: legacy.revision, decision: "confirm" as const };
    expect(await host.shell.memory.decide({ ...decision, enableAutomatic: { settingsRevision: 2 } }))
      .toMatchObject({ kind: "assistant.memory.conflict" });
    expect(await host.shell.memory.decide({ ...decision, enableAutomatic: { settingsRevision: 1 } }))
      .toMatchObject({ kind: "assistant.memory.saved", record: { state: "saved", preferenceKind: "brevity" } });
    expect((await host.shell.memory.read({ scope })).settings).toMatchObject({ revision: 2, autoRememberPreferences: true, suggestions: false });
    const preference = "读复杂解释时，我平常习惯先看结论。";
    suggest = { intent: "preference", scope: "user", text: "回答优先给出结论。", preferenceKind: "structure" };
    await submit("automatic-preference", preference);
    const automatic = (await host.shell.memory.read({ scope, conversationId: "automatic-preference" })).records[0]!;
    expect(automatic.state).toBe("saved");
    const correction = "简短问题先讲结论，复杂问题先讲背景。以后按这个习惯。";
    suggest = { intent: "correct", scope: "user", text: "复杂问题先讲背景，简短问题先给结论。", targetId: automatic.id, targetRevision: automatic.revision };
    await submit("correct-preference", correction);
    expect((await host.shell.memory.read({ scope, recordId: automatic.id })).records[0]).toMatchObject({ revision: 2, text: suggest.text });
    expect(await host.shell.memory.save({ scope, id: automatic.id, expectedRevision: 2, undo: true, text: "", state: "forgotten" }))
      .toMatchObject({ kind: "assistant.memory.saved", record: { revision: 3, state: "saved", text: automatic.text } });
    const forget = "别再记住我偏好先给结论。";
    suggest = { intent: "forget", scope: "user", targetId: automatic.id, targetRevision: 3 };
    await submit("forget-preference", forget);
    expect((await host.shell.memory.read({ scope, recordId: automatic.id })).records[0]).toMatchObject({ state: "forgotten", text: "" });
    suggest = undefined;
    expect(system(await submit("after-semantic-forget", "我有哪些回答偏好？"))).not.toContain(automatic.text);
    for (const item of [explicit, { ...legacy, revision: 2 }])
      await host.shell.memory.save({ scope, id: item.id, expectedRevision: item.revision, state: "forgotten", text: "" });
    // Isolate revocation of the tool's scope from revocation of already-frozen prompt facts.
    await host.shell.memory.save({ scope, id: candidate.id, expectedRevision: candidate.revision + 1, text: "", state: "forgotten" });
    read = { operation: "topic", topic: "software_delivery" };
    revokeBeforeRead = async () => {
      await host.shell.memory.configure({ scope, expectedRevision: 2, recall: false, suggestions: true });
    };
    const revokedRead = wires.length;
    await submit("revoked-overview", "列出你保存过的我的资料");
    const revokedOutput = wires.slice(revokedRead).flatMap(wire => wire.messages.filter(message => message.role === "tool"));
    expect(revokedOutput).toHaveLength(1);
    expect(JSON.stringify(revokedOutput)).toContain("unavailable");
    expect(JSON.stringify(revokedOutput)).not.toContain("增量发布");
    const disabled = await submit("disabled");
    expect(system(disabled)).not.toContain("America/New_York");
    expect(disabled.tools?.some(tool => tool.function.name === "manage_conversation_memory")).toBe(false);
    expect(disabled.tools?.some(tool => tool.function.name === "read_memory")).toBe(false);
  } finally { await host.close(); await storage.dispose(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(directory, { recursive: true, force: true }); }
}, 60_000);
