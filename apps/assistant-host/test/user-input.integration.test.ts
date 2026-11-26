import { handleSessionTitleRequest } from "./support/session-title.js";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { SecretResolver, StaticSecretProvider } from "@wanex/runtime/secrets";
import { createAssistantHostHandle } from "../src/application/assistant.js";
import { startWorkspaceAssistantHostInternal } from "../src/application/workspace.js";

const baseQuestions = [{ id: "scope", question: "需要哪一种范围？", options: [
  { id: "small", label: "仅当前页面" }, { id: "all", label: "整个应用", description: "同时检查其他页面" },
] }];

it.each(["default", "plan", "multilingual-limits"] as const)("durably asks, restarts and resumes %s without replay; retries and stale answers are fenced", async scenario => {
  const mode = scenario === "plan" ? "plan" : "default";
  const large = scenario === "multilingual-limits";
  const questions = large ? [
    { ...baseQuestions[0]!, question: "问题".repeat(500) },
    { id: "notes", question: "补充说明", options: [] },
    { id: "constraints", question: "约束条件", options: [] },
  ] : baseQuestions;
  const dir = await mkdtemp(join(tmpdir(), "wanex-user-input-"));
  const requests: Record<string, unknown>[] = [];
  let calls = 0;
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString());
      if (handleSessionTitleRequest(body, res)) return;
    requests.push(body);
    const results = body.messages.filter((message: {role: string}) => message.role === "tool");
    const delta = body.messages.some((message: {role: string; content?: unknown}) => message.role === "user" && JSON.stringify(message.content).includes("Independent"))
      ? { content: "Independent completed" }
      : results.length ? { content: mode === "plan" ? "<proposed_plan>\n# 按回答制定计划\n\n仅处理当前页面。\n</proposed_plan>" : "按照回答继续完成" }
        : { tool_calls: [{ index: 0, id: `ask-${++calls}`, type: "function", function: { name: "request_user_input", arguments: JSON.stringify({ questions }) } }] };
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: "tool_calls" in delta ? "tool_calls" : "stop" }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing fixture address");
  const options = {
    storage: { kind: "store-dir" as const, storeDir: dir, mode: "persistent" as const },
    serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service"),
    workspace: { hostId: "user-input-test", taskDirectory: join(dir, "tasks") },
    secretResolver: new SecretResolver([new StaticSecretProvider({ values: { "static://questions": "fixture-only" } })]),
    modelEndpoints: { activeEndpointId: "questions", endpoints: [{ id: "questions", connection: {
      id: "questions", providerId: "compatible", baseUrl: `http://127.0.0.1:${address.port}/v1`, secretRef: "static://questions",
    }, protocol: { id: "openai-chat-completions" }, model: { id: "questions", operations: ["conversation" as const],
      inputModalities: ["text" as const], outputModalities: ["text" as const], features: ["tool_calling" as const],
      catalog: { source: "custom" as const, catalogId: "questions", revision: "1" } } }] },
  };
  let host = await startWorkspaceAssistantHostInternal(options);
  async function read(sessionId = "question-session") { return host.shell.readTrackedConversationOperation({ sessionId }); }
  async function waitState(state: string, sessionId = "question-session") {
    await expect.poll(async () => {
      const result = await read(sessionId);
      if (result.kind === "assistant.conversation-operation.found" && result.operation.state === "failed") throw new Error(JSON.stringify((await host.runtime.storage.listSessionTurns({sessionId})).map(turn => ({state: turn.state, error: turn.error}))));
      if (state === "waiting" && result.kind === "assistant.conversation-operation.found" && result.operation.state === "succeeded")
        throw new Error(JSON.stringify((await host.runtime.storage.listToolExecutions({sessionId})).map(tool => ({state:tool.state,error:tool.error,content:tool.content}))));
      return result.kind === "assistant.conversation-operation.found" ? result.operation.state : result.kind;
    }, { timeout: 10_000 }).toBe(state);
  }
  try {
    await host.runtime.storage.createSession({ id: "question-session", kind: "agent" });
    await host.runtime.storage.createSession({ id: "independent", kind: "agent" });
    await host.shell.submitConversationOperation({ sessionId: "question-session", text: "请先确认范围", ...(mode === "plan" ? {conversationMode: "plan" as const} : {}) });
    await waitState("waiting");
    const pending = await read();
    expect(pending.kind).toBe("assistant.conversation-operation.found");
    if (pending.kind !== "assistant.conversation-operation.found") throw new Error("Missing operation");
    const question = pending.operation.userInputs?.[0];
    expect(question).toMatchObject({ state: "pending", questions });
    expect(JSON.stringify(question)).not.toContain("sourceMessageId");
    expect((requests[0]?.tools as { function: {name: string} }[]).some(tool => tool.function.name === "request_user_input")).toBe(true);
    if (mode === "plan") expect(JSON.stringify(requests[0]?.tools)).not.toContain('"name":"workspace_apply_changeset"');
    // Waiting human input does not occupy the scheduler or another conversation.
    await host.shell.submitConversationOperation({ sessionId: "independent", text: "Independent work" });
    await waitState("succeeded", "independent");
    const beforeRestart = requests.length;
    await createAssistantHostHandle(host).close();
    host = await startWorkspaceAssistantHostInternal(options);
    await waitState("waiting");
    expect(requests).toHaveLength(beforeRestart);
    const restored = await read();
    if (restored.kind !== "assistant.conversation-operation.found") throw new Error("Missing restored operation");
    expect(restored.operation.userInputs).toEqual(pending.operation.userInputs);
    const answer = { sessionId: "question-session", requestId: question!.requestId,
      response: {status: "answered" as const, answers: [
        { questionId: "scope", optionId: "small", text: large ? `保留当前布局\r\n${"🧭".repeat(3990)}` : "保留当前布局" },
        ...(large ? [{ questionId: "notes", text: "🧭".repeat(4000) }, { questionId: "constraints", text: "🧭".repeat(4000) }] : []),
      ] } };
    for (const response of [
      { status: "answered" as const, answers: [] },
      { status: "answered" as const, answers: [{ questionId: "scope", optionId: "unknown" }] },
      { status: "answered" as const, answers: [{ questionId: "other", optionId: "small" }] },
      { status: "answered" as const, answers: [{ questionId: "scope", text: " " }] },
      { status: "answered" as const, answers: [{ questionId: "scope", text: "\u0000" }] },
      { status: "answered" as const, answers: [{ questionId: "scope", text: "问".repeat(4001) }] },
      { status: "answered" as const, answers: [{ questionId: "scope", optionId: "small" }, { questionId: "scope", optionId: "small" }] },
      { status: "skipped" as const, answers: [{ questionId: "scope", optionId: "small" }] },
    ]) await expect(host.shell.answerConversationUserInput({ ...answer, response })).rejects.toThrow();
    await expect(host.shell.answerConversationUserInput({ ...answer, sessionId: "independent" })).rejects.toThrow();
    await expect(host.shell.answerConversationUserInput({ ...answer, requestId: `${question!.requestId}-stale` })).rejects.toThrow();
    await Promise.all([host.shell.answerConversationUserInput(answer), host.shell.answerConversationUserInput(answer)]);
    await waitState("succeeded");
    await host.shell.answerConversationUserInput(answer);
    await expect(host.shell.answerConversationUserInput({ ...answer, response: {status:"skipped",answers:[]} })).rejects.toThrow();
    expect(calls).toBe(1);
    expect(requests).toHaveLength(beforeRestart + 1);
    const resumed = requests.at(-1)!;
    expect(JSON.stringify(resumed.messages)).toContain("保留当前布局");
    expect(JSON.stringify(resumed.messages)).toContain("仅当前页面");
    const settled = await read();
    expect(settled).toMatchObject({operation:{userInputs:[{state:"answered"}]}});
    const activities = await host.runtime.storage.listToolExecutions({sessionId:"question-session"});
    expect(activities).toHaveLength(1);
    expect(activities[0]?.attemptCount).toBe(1);
    const detail = activities[0]?.activity?.result?.details?.[0];
    expect(detail?.value).toMatch(/^仅当前页面 · 保留当前布局/u);
    expect(Buffer.byteLength(detail!.value)).toBeLessThanOrEqual(1024);
    expect(Buffer.byteLength(detail!.label)).toBeLessThanOrEqual(128);
    if (large) expect(JSON.stringify(resumed.messages)).toContain("🧭".repeat(4000));
    // The native transaction also checks the exact immutable Turn, call and creation time.
    const execution = activities[0]!;
    const identity = { sessionId: execution.sessionId, turnId: execution.turnId, inputId: execution.inputId,
      jobId: (await host.runtime.storage.listSessionTurns({sessionId:execution.sessionId}))[0]!.jobId,
      executionId: execution.id, sourceMessageId: execution.sourceMessageId, toolCallId: execution.toolCallId,
      expectedCreatedAt: execution.createdAt, response: answer.response };
    for (const changed of [{ toolCallId: "other" }, { sourceMessageId: "other" }, { expectedCreatedAt: execution.createdAt + 1 }, { inputId: "other" }])
      await expect(host.runtime.storage.resolveToolUserInput({ ...identity, ...changed })).rejects.toThrow();
    // A new question may be skipped, but cancellation never delivers an answer.
    for (const outcome of ["skip", "cancel"] as const) {
      const sessionId = `question-${outcome}`;
      await host.shell.submitConversationOperation({sessionId,text:`Clarify ${outcome}`, ...(mode === "plan" ? {conversationMode:"plan" as const} : {})});
      await waitState("waiting",sessionId);
      const source = await read(sessionId);
      if (source.kind !== "assistant.conversation-operation.found") throw new Error("Missing question");
      const requestId = source.operation.userInputs![0]!.requestId;
      if (outcome === "skip") {
        await host.shell.answerConversationUserInput({sessionId,requestId,response:{status:"skipped",answers:[]}});
        await waitState("succeeded",sessionId);
        expect(await read(sessionId)).toMatchObject({operation:{userInputs:[{state:"skipped"}]}});
      } else {
        const beforeCancel = requests.length;
        await host.shell.cancelTrackedConversationOperation({sessionId,operationId:source.operation.operationId,reason:"User stopped"});
        await waitState("cancelled",sessionId);
        await expect(host.shell.answerConversationUserInput({sessionId,requestId,response:{status:"skipped",answers:[]}})).rejects.toThrow();
        expect(requests).toHaveLength(beforeCancel);
        expect(await read(sessionId)).toMatchObject({operation:{userInputs:[{state:"cancelled"}]}});
      }
    }

  } finally {
    await createAssistantHostHandle(host).close();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  }
}, 30_000);
