import { handleSessionTitleRequest } from "./support/session-title.js";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { EnvSecretProvider, SecretResolver } from "@wanex/runtime/secrets";
import { createStorageTestStore } from "@wanex/storage/testing";
import { startWorkspaceAssistantHost } from "../src/application/workspace.js";

it("freezes ordinary assistant identity, model, tools and private recall while future selections survive restart", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wanex-conversation-assistants-"));
  const serviceBin = join(import.meta.dirname, "../../../target/debug/wanex-system-service");
  type Wire = {
    model: string;
    reasoning_effort?: string;
    messages: unknown[];
    tools?: { function: { name: string } }[];
  };
  const requests: Wire[] = [];
  let release = () => {};
  let hold = false;
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const wire = JSON.parse(Buffer.concat(chunks).toString()) as Wire;
    if (handleSessionTitleRequest(wire, res)) return;
    requests.push(wire);
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(
      `data: ${JSON.stringify({ choices: [{ delta: { role: "assistant", content: "Answer " }, finish_reason: null }] })}\n\n`,
    );
    if (hold)
      await new Promise<void>((resolve) => {
        release = resolve;
        res.once("close", resolve);
      });
    res.end(
      `data: ${JSON.stringify({ choices: [{ delta: { content: "complete" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("missing fixture address");
  const endpoint = (id: string) => ({
    id,
    connection: {
      id,
      providerId: "openai-compatible",
      baseUrl: `http://127.0.0.1:${address.port}/v1`,
      secretRef: "env://WANEX_ASSISTANT_TEST",
    },
    protocol: { id: "openai-chat-completions" as const },
    model: {
      id,
      operations: ["conversation" as const],
      inputModalities: ["text" as const],
      outputModalities: ["text" as const],
      features: ["tool_calling" as const, "reasoning" as const],
      reasoning: {
        kind: "openai-effort" as const,
        options: [
          { id: "low", value: "low" as const },
          { id: "high", value: "high" as const },
        ],
      },
      catalog: { source: "custom" as const, catalogId: "assistant-test", revision: "1" },
    },
  });
  const options = {
    storage: { kind: "store-dir" as const, storeDir: dir, mode: "persistent" as const },
    serviceBin,
    workspace: { hostId: "conversation-test", taskDirectory: join(dir, "tasks") },
    secretResolver: new SecretResolver([
      new EnvSecretProvider({ WANEX_ASSISTANT_TEST: "local-fixture-only" }),
    ]),
    modelEndpoints: {
      endpoints: [endpoint("general-model"), endpoint("review-model")],
      activeEndpointId: "general-model",
    },
  };
  let host = await startWorkspaceAssistantHost(options);
  const storage = createStorageTestStore({
    kind: "local-system-service",
    mode: "persistent",
    storeDir: dir,
    serviceBin,
  });
  const definition = {
    name: "Reviewer",
    description: "Review proposals",
    identity: "reviewer-identity-v1-942",
    workingRules: "Find concrete risks.",
    access: "read_only" as const,
    modelEndpointId: "review-model",
    reasoningOptionId: "high",
  };
  async function settled(sessionId: string) {
    await expect
      .poll(async () => (await storage.listSessionTurns({ sessionId, limit: 1 }))[0]?.state, {
        timeout: 15000,
      })
      .toBe("succeeded");
    return (await storage.listSessionTurns({ sessionId, limit: 1 }))[0]!;
  }
  try {
    await host.shell.assistants.save({
      id: "asst_reviewer",
      expectedRevision: null,
      archived: false,
      definition,
    });
    await host.shell.assistants.save({
      id: "asst_other",
      expectedRevision: null,
      archived: false,
      definition: { ...definition, name: "Other", identity: "other-private-115" },
    });
    await host.shell.memory.save({
      scope: { kind: "assistant", id: "asst_reviewer" },
      id: "mem_review",
      expectedRevision: null,
      text: "Review proposals with review-memory-832.",
      state: "saved",
    });
    await host.shell.memory.save({
      scope: { kind: "assistant", id: "asst_other" },
      id: "mem_other",
      expectedRevision: null,
      text: "Review proposals with forbidden-other-memory-409.",
      state: "saved",
    });
    await host.shell.submitConversationOperation({ sessionId: "ordinary", text: "Start normally" });
    await settled("ordinary");
    expect(requests.at(-1)?.model).toBe("general-model");
    expect(JSON.stringify(requests.at(-1)?.messages)).not.toContain("reviewer-identity");
    hold = true;
    const first = await host.shell.submitConversationOperation({
      sessionId: "ordinary",
      text: "Review proposals",
      assistantId: "asst_reviewer",
      idempotencyKey: "select-reviewer",
    });
    expect(first.kind).toBe("assistant.conversation-operation.found");
    await expect.poll(() => requests.length).toBe(2);
    expect(requests[1]?.model).toBe("review-model");
    expect(requests[1]?.reasoning_effort).toBe("high");
    expect(JSON.stringify(requests[1]?.messages)).toContain("reviewer-identity-v1-942");
    expect(JSON.stringify(requests[1]?.messages)).toContain("review-memory-832");
    expect(JSON.stringify(requests[1]?.messages)).not.toContain("forbidden-other-memory");
    expect(
      requests[1]?.tools?.some((tool) =>
        ["workspace_exec", "workspace_apply_changeset", "team_delegate"].includes(
          tool.function.name,
        ),
      ),
    ).toBe(false);
    await host.shell.assistants.save({
      id: "asst_reviewer",
      expectedRevision: 1,
      archived: false,
      definition: { ...definition, name: "Reviewer v2", identity: "reviewer-identity-v2-761" },
    });
    const duplicate = await host.shell.submitConversationOperation({
      sessionId: "ordinary",
      text: "Review proposals",
      assistantId: "asst_reviewer",
      idempotencyKey: "select-reviewer",
    });
    expect(duplicate.kind).toBe("assistant.conversation-operation.found");
    expect(
      await host.shell.submitConversationOperation({
        sessionId: "ordinary",
        text: "Review proposals",
        assistantId: null,
        idempotencyKey: "select-reviewer",
      }),
    ).toMatchObject({
      kind: "assistant.conversation-operation.rejected",
      reason: "idempotency_conflict",
    });
    expect(requests).toHaveLength(2);
    hold = false;
    release();
    const v1 = await settled("ordinary");
    expect(await host.shell.memory.used({ sessionId: "ordinary", turnId: v1.id })).toMatchObject({
      available: true,
      records: [expect.objectContaining({ id: "mem_review" })],
    });
    expect(v1.executionBinding.admissionConditions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: "assistant.library.version.asst_reviewer.1" }),
      ]),
    );
    expect(
      await host.shell.readTrackedConversationOperation({ sessionId: "ordinary", turnId: v1.id }),
    ).toMatchObject({ operation: { assistant: { name: "Reviewer", revision: 1 } } });
    await host.shell.submitConversationOperation({
      sessionId: "ordinary",
      text: "Review proposals again",
      modelEndpointId: "general-model",
      reasoningOptionId: "low",
    });
    await settled("ordinary");
    expect(requests.at(-1)?.model).toBe("general-model");
    expect(requests.at(-1)?.reasoning_effort).toBe("low");
    expect(JSON.stringify(requests.at(-1)?.messages)).toContain("reviewer-identity-v2-761");
    expect(JSON.stringify(requests.at(-1)?.messages)).not.toContain("reviewer-identity-v1-942");
    expect((await host.shell.modelEndpoints.listModelEndpoints()).activeEndpointId).toBe(
      "general-model",
    );
    const beforeRestart = requests.length;
    await host.close();
    host = await startWorkspaceAssistantHost(options);
    expect(requests.length).toBe(beforeRestart);
    await host.shell.selectSession({ sessionId: "ordinary" });
    expect((await host.shell.readHome()).conversationAssistant).toMatchObject({
      assistant: { id: "asst_reviewer", revision: 2 },
      overrides: { modelEndpointId: "general-model", reasoningOptionId: "low" },
    });
    hold = true;
    const running = await host.shell.submitConversationOperation({
      sessionId: "ordinary",
      text: "Review proposals after restart",
    });
    if (running.kind !== "assistant.conversation-operation.found")
      throw new Error("missing running operation");
    await expect.poll(() => requests.length).toBe(beforeRestart + 1);
    const queue = await host.shell.queueGuidedFollowUp({
      sessionId: "ordinary",
      operationId: running.operation.operationId,
      text: "Review proposals from the queue",
      requestId: "queue-review",
    });
    expect(queue.kind).toBe("assistant.conversation-operation.found");
    hold = false;
    release();
    await expect.poll(() => requests.length, { timeout: 15000 }).toBe(beforeRestart + 2);
    const latest = await settled("ordinary");
    expect(requests.at(-1)?.model).toBe("general-model");
    expect(requests.at(-1)?.reasoning_effort).toBe("low");
    const current = await host.shell.readTrackedConversationOperation({
      sessionId: "ordinary",
      turnId: latest.id,
    });
    if (current.kind !== "assistant.conversation-operation.found")
      throw new Error("missing operation");
    await host.shell.regenerateTrackedConversationOperation({
      sessionId: "ordinary",
      operationId: current.operation.operationId,
      requestId: "retry-1",
    });
    await settled("ordinary");
    expect(requests.at(-1)?.reasoning_effort).toBe("low");
    expect(JSON.stringify(requests.at(-1)?.messages)).toContain("reviewer-identity-v2-761");
    const beforeInvalid = requests.length;
    await expect(
      host.shell.submitConversationOperation({
        sessionId: "ordinary",
        text: "Unknown",
        assistantId: "asst_missing",
      }),
    ).rejects.toThrow(/unavailable/);
    await host.shell.assistants.save({
      id: "asst_reviewer",
      expectedRevision: 2,
      archived: true,
      definition,
    });
    await expect(
      host.shell.submitConversationOperation({ sessionId: "ordinary", text: "Archived" }),
    ).rejects.toThrow(/unavailable/);
    expect(requests.length).toBe(beforeInvalid);
    await host.shell.submitConversationOperation({
      sessionId: "ordinary",
      text: "Back to default",
      assistantId: null,
    });
    await settled("ordinary");
    expect(JSON.stringify(requests.at(-1)?.messages)).not.toContain("reviewer-identity");
    const history = await host.shell.readSessionTranscript({ sessionId: "ordinary" });
    expect(JSON.stringify(history)).toContain('"name":"Reviewer"');
    expect(JSON.stringify(history)).toContain('"name":"Reviewer v2"');
    expect((await host.shell.readHome()).conversationAssistant).toEqual({ assistant: null });

  } finally {
    release();
    await host.close();
    await storage.dispose();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  }
});
