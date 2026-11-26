import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { EnvSecretProvider, SecretResolver } from "@wanex/runtime/secrets";
import { startWorkspaceAssistantHostInternal } from "../src/application/workspace.js";
import { createAssistantHostHandle } from "../src/application/assistant.js";
import { createHostSurfaceClient } from "@wanex/assistant-ui/host";

it.each(["discussion", "coordinated"] as const)(
  "routes one message to every mentioned member: %s",
  async (mode) => {
    const directory = await mkdtemp(join(tmpdir(), "wanex-team-mentions-"));
    const impossible = "把不存在的那条群消息记作约定。";
    const durable = "往后群聊的天气简报，我希望顺带报一下降雨概率。";
    const server = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const wire = JSON.parse(Buffer.concat(chunks).toString()) as {
        messages: { role: string; content: unknown }[];
        tools?: { function: { name: string } }[];
      };
      response.writeHead(200, { "content-type": "text/event-stream" });
      const index = wire.messages.map(message => message.role).lastIndexOf("user");
      const text = JSON.stringify(wire.messages[index]?.content ?? "");
      const missingSource = text.includes(impossible);
      if ((text.includes(durable) || missingSource) &&
          !wire.messages.slice(index).some(message => message.role === "tool") &&
          wire.tools?.some(tool => tool.function.name === "manage_conversation_memory")) {
        const delta = { role: "assistant", tool_calls: [{ index: 0, id: "group-memory", type: "function", function: {
          name: "manage_conversation_memory", arguments: JSON.stringify({ intent: "explicit", scope: "group", text: durable, ...(missingSource ? { supportingMessageId: "unavailable" } : {}) }),
        } }] };
        response.end(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: "tool_calls" }] })}\n\ndata: [DONE]\n\n`);
        return;
      }
      response.end(
        `data: ${JSON.stringify({ choices: [{ delta: { role: "assistant", content: "noted" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
      );
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing fixture provider");
    const host = await startFixtureHost(directory, address.port);
    const client = createHostSurfaceClient({ surface: host.surface });
    try {
      for (const id of ["lead", "first", "second"])
        await host.shell.assistants.save({
          id: `asst_${id}`,
          expectedRevision: null,
          archived: false,
          definition: {
            name: id,
            description: "",
            identity: `${id}-identity`,
            workingRules: "Reply briefly.",
            access: "read_only",
          },
        });
      const team = await host.shell.teamConversations.createConversation({
        mode,
        title: "Mentions",
        members: ["lead", "first", "second"].map((id) => ({
          assistantId: `asst_${id}`,
          expectedRevision: 1,
        })),
        idempotencyKey: "team",
      });
      const read = async () => {
        const envelope = await client.readTeamConversation({
          conversationId: team.conversationId,
        });
        expect(envelope.ok).toBe(true);
        if (!envelope.ok) throw new Error(envelope.error.message);
        const result = envelope.value;
        if (result.kind !== "assistant.team-conversation.found") throw new Error("Missing team");
        return result.page;
      };
      const member = async (id: string) =>
        (await read()).participants.find((item) => item.assistant?.id === `asst_${id}`)!
          .participantId;
      const [lead, first, second] = [await member("lead"), await member("first"), await member("second")];
      if (mode === "coordinated") {
        await host.shell.teamConversations.setCoordinator({
          conversationId: team.conversationId,
          expectedCoordinatorParticipantId: (await read()).conversation.coordinatorParticipantId ?? null,
          coordinatorParticipantId: lead,
        });
      }
      const settled = async () =>
        await expect
          .poll(async () => (await read()).rounds.every((round) => round.status !== "running"), {
            timeout: 15_000,
          })
          .toBe(true);

      const mentionText = "@first @second compare notes";
      const mentions = [
        { start: 0, end: 6, participantId: first, displayName: "first" },
        { start: 7, end: 14, participantId: second, displayName: "second" },
      ];
      await expect(host.shell.teamConversations.submitRound({
        conversationId: team.conversationId, text: mentionText, mentions,
        targetParticipantIds: [lead], idempotencyKey: "invalid-mentions",
      })).rejects.toThrow("do not match");
      await expect(host.shell.teamConversations.submitRound({
        conversationId: team.conversationId, text: mentionText,
        mentions: mentions.map(item => ({ ...item, participantId: lead })),
        targetParticipantIds: [lead], idempotencyKey: "invalid-names",
      })).rejects.toThrow("changed");
      const envelope = await client.submitTeamRound({
        conversationId: team.conversationId,
        text: mentionText,
        mentions,
        targetParticipantIds: [first, second],
        idempotencyKey: "mentions",
      });
      expect(envelope.ok).toBe(true);
      if (!envelope.ok) throw new Error(envelope.error.message);
      const mentioned = envelope.value;
      expect(mentioned.deliveries.map((item) => item.participantId).sort()).toEqual(
        [first, second].sort(),
      );
      expect(mentioned.round.expected).toBe(2);
      expect((await read()).messages.find(item => item.messageId === mentioned.message.messageId)?.content[0]).toMatchObject({ text: mentionText, mentions });
      const retry = await host.shell.teamConversations.submitRound({
        conversationId: team.conversationId, text: mentionText, mentions,
        targetParticipantIds: [first, second], idempotencyKey: "mentions",
      });
      expect(retry.message.messageId).toBe(mentioned.message.messageId);
      await settled();

      const scope = { kind: "group" as const, id: team.conversationId };
      const send = async (text: string, idempotencyKey: string) => {
        const result = await client.submitTeamRound({
          conversationId: team.conversationId, text, idempotencyKey, targetParticipantIds: [lead],
        });
        if (!result.ok) throw new Error(result.error.message);
        await settled();
        return result.value;
      };
      await send("这次查天气时带上降雨概率。", "temporary");
      await send("能不能以后这个群查天气都带上降雨概率？", "question");
      await send("好，以后就按这三段写。", "ambiguous");
      await send(impossible, "impossible");
      expect((await host.shell.memory.read({ scope })).records).toEqual([]);
      const receipt = await send(durable, "remember");
      const [remembered] = (await host.shell.memory.read({ scope })).records;
      expect(remembered).toMatchObject({ state: "saved", text: durable, source: { messageId: receipt.message.messageId } });
      await send(durable, "remember");
      await send(durable, "repeat");
      expect((await host.shell.memory.read({ scope })).records).toHaveLength(1);
      await send("查天气时这个群有什么要求？", "recall");
      expect((await read()).messages.at(-1)?.authorSnapshot?.memoryCount).toBe(1);
      const otherTeam = await host.shell.teamConversations.createConversation({
        mode, title: "Other group", idempotencyKey: "other-memory-team",
        members: ["lead", "first"].map(id => ({ assistantId: `asst_${id}`, expectedRevision: 1 })),
      });
      expect((await host.shell.memory.read({ scope: { kind: "group", id: otherTeam.conversationId } })).records).toEqual([]);
      expect((await host.shell.memory.read({ scope: { kind: "user", id: "self" } })).records).toEqual([]);
      if (!remembered) throw new Error("Group memory was not saved");
      expect(await host.shell.memory.save({
        scope, id: remembered.id, expectedRevision: remembered.revision, text: "", state: "forgotten",
      })).toMatchObject({ kind: "assistant.memory.saved", record: { state: "forgotten" } });
      await send(durable, "remember");
      await send("查天气时这个群有什么要求？", "after-undo");
      expect((await read()).messages.at(-1)?.authorSnapshot?.memoryCount).toBe(0);

      const delivered = await read();
      expect(delivered.deliveries.filter(item => item.roundId === mentioned.round.roundId).map(item => item.status)).toEqual(["replied", "replied"]);
      expect(delivered.messages.filter(item => item.parentMessageId === mentioned.message.messageId).map(item => item.content)).toEqual(expect.arrayContaining([
        expect.arrayContaining([expect.objectContaining({ type: "text", text: "noted" })]),
      ]));

      const unaddressed = await host.shell.teamConversations.submitRound({
        conversationId: team.conversationId,
        text: "anyone",
        idempotencyKey: "unaddressed",
      });
      expect(unaddressed.deliveries.map((item) => item.participantId).sort()).toEqual(
        (mode === "coordinated" ? [lead] : [lead, first, second]).sort(),
      );
      await settled();

      if (mode === "coordinated") {
        const coordinatorOnly = await host.shell.teamConversations.submitRound({
          conversationId: team.conversationId,
          text: "@lead plan this",
          mentions: [{ start: 0, end: 5, participantId: lead, displayName: "lead" }],
          targetParticipantIds: [lead],
          idempotencyKey: "coordinator-only",
        });
        expect(coordinatorOnly.deliveries.map((item) => item.participantId)).toEqual([lead]);
        await settled();
        await host.shell.teamConversations.setCoordinator({
          conversationId: team.conversationId, expectedCoordinatorParticipantId: lead,
          coordinatorParticipantId: second,
        });
        const coordinatorRetry = await host.shell.teamConversations.submitRound({
          conversationId: team.conversationId, text: "@lead plan this",
          mentions: [{ start: 0, end: 5, participantId: lead, displayName: "lead" }],
          targetParticipantIds: [lead], idempotencyKey: "coordinator-only",
        });
        expect(coordinatorRetry.message.messageId).toBe(coordinatorOnly.message.messageId);
        expect(coordinatorRetry.deliveries.map(item => item.participantId)).toEqual([lead]);
      }
    } finally {
      await createAssistantHostHandle(host).close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(directory, { recursive: true, force: true });
    }
  },
  60_000,
);

function startFixtureHost(directory: string, port: number) {
  return startWorkspaceAssistantHostInternal({
    storage: { kind: "store-dir" as const, storeDir: join(directory, "store"), mode: "persistent" as const },
    serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service"),
    workspace: { hostId: "team-mentions", taskDirectory: join(directory, "tasks") },
    secretResolver: new SecretResolver([
      new EnvSecretProvider({ WANEX_TEAM_MENTIONS_TEST: "local-only-fixture" }),
    ]),
    modelEndpoint: {
      id: "team-mentions-model",
      connection: {
        id: "team-mentions-connection",
        providerId: "openai-compatible",
        baseUrl: `http://127.0.0.1:${port}/v1`,
        secretRef: "env://WANEX_TEAM_MENTIONS_TEST",
      },
      protocol: { id: "openai-chat-completions" as const },
      model: {
        id: "team-mentions-fixture",
        operations: ["conversation" as const],
        inputModalities: ["text" as const],
        outputModalities: ["text" as const],
        features: ["tool_calling" as const],
        catalog: { source: "custom" as const, catalogId: "team-mentions-fixture", revision: "1" },
      },
    },
  });
}

it("reopens an interrupted group delivery and admits one exact continuation after explicit action", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wanex-team-reopen-"));
  let requests = 0;
  const server = createServer(async (request, response) => {
    for await (const _chunk of request) void _chunk;
    requests += 1;
    const held = requests === 1;
    response.writeHead(200, { "content-type": "text/event-stream" });
    const chunk = { choices: [{ delta: { role: "assistant", content: held ? "unfinished" : "new reply" }, finish_reason: held ? null : "stop" }] };
    response.write(`data: ${JSON.stringify(chunk)}\n\n`);
    if (!held) response.end("data: [DONE]\n\n");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing fixture provider");
  let host: Awaited<ReturnType<typeof startFixtureHost>> | undefined;
  try {
    host = await startFixtureHost(directory, address.port);
    const members = ["lead", "other"];
    for (const name of members) {
      await host.shell.assistants.save({
        id: `asst_${name}`, expectedRevision: null, archived: false,
        definition: { name, description: "", identity: name, workingRules: "Reply briefly.", access: "read_only" },
      });
    }
    const group = await host.shell.teamConversations.createConversation({
      mode: "coordinated", title: "Restart group", idempotencyKey: "restart-group",
      members: members.map((name) => ({ assistantId: `asst_${name}`, expectedRevision: 1 })),
    });
    let client = createHostSurfaceClient({ surface: host.surface });
    const read = async () => {
      const result = await client.readTeamConversation({ conversationId: group.conversationId });
      if (!result.ok) throw new Error(result.error.message);
      if (result.value.kind !== "assistant.team-conversation.found") throw new Error("Missing group");
      return result.value.page;
    };
    const send = async (text: string, idempotencyKey: string) => {
      const result = await client.submitTeamRound({
        conversationId: group.conversationId, text, idempotencyKey,
      });
      if (!result.ok) throw new Error(result.error.message);
      return result.value;
    };
    const submitted = await send("original question", "original");
    const delivery = submitted.deliveries[0]!;
    const continuation = { conversationId: group.conversationId, continueDeliveryId: delivery.deliveryId };
    await expect.poll(() => requests, { timeout: 10_000 }).toBe(1);
    await expect.poll(async () => (await read()).deliveries[0]?.status).toBe("responding");
    expect((await client.submitTeamRound(continuation)).ok).toBe(false);
    await createAssistantHostHandle(host).close();
    host = undefined;

    host = await startFixtureHost(directory, address.port);
    client = createHostSurfaceClient({ surface: host.surface });
    await expect.poll(async () => (await read()).conversation.activeRound, { timeout: 15_000 }).toBe(false);
    const reopened = await read();
    expect(reopened.messages.map((message) => message.messageId)).toEqual([submitted.message.messageId]);
    expect(reopened.deliveries[0]?.status).toBe("failed");
    expect(reopened.work[0]?.operation).toMatchObject({
      kind: "assistant.conversation-operation.found",
      operation: { state: "failed", error: { code: "incomplete_response" } },
    });
    expect(requests).toBe(1);

    await send("new question", "new");
    await expect.poll(async () => (await read()).rounds.at(-1)?.status, { timeout: 15_000 }).toBe("completed");
    expect(requests).toBe(2);

    const otherGroup = await host.shell.teamConversations.createConversation({
      mode: "coordinated", title: "Independent group", idempotencyKey: "other-group",
      members: members.map(name => ({ assistantId: `asst_${name}`, expectedRevision: 1 })),
    });
    expect((await client.submitTeamRound({ ...continuation, conversationId: otherGroup.conversationId })).ok).toBe(false);
    expect((await client.submitTeamRound({ ...continuation, text: "override" } as typeof continuation)).ok).toBe(false);
    const successes = await Promise.all([
      client.submitTeamRound(continuation),
      client.submitTeamRound(continuation),
    ]);
    for (const result of successes) {
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error(result.error.message);
      expect(result.value.deliveries.map(item => item.participantId)).toEqual([delivery.participantId]);
      expect(result.value.message).toMatchObject({
        parentMessageId: submitted.message.messageId, continuesDeliveryId: delivery.deliveryId,
      });
    }
    await expect.poll(async () => (await read()).rounds.at(-1)?.status, { timeout: 15_000 }).toBe("completed");
    const final = await read();
    expect(final.messages.filter(message => message.continuesDeliveryId === delivery.deliveryId)).toHaveLength(1);
    expect(final.deliveries.find(item => item.deliveryId === delivery.deliveryId)?.status).toBe("failed");
    expect((await client.submitTeamRound(continuation)).ok).toBe(true);
    expect(requests).toBe(3);
  } finally {
    if (host) await createAssistantHostHandle(host).close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
}, 60_000);

it.each([
  { name: "roster count", text: "你们按序报数", intent: '{"style":"roster"}', expected: "sequential", fail: false, first: "planner" },
  { name: "invented names in a count", text: "你们按序报数", intent: '{"style":"ordered","members":[2,1]}', expected: "sequential", fail: false, first: "planner" },
  { name: "requested order", text: "Planner proposes a plan, then reviewer reviews it.", intent: '{"style":"ordered","members":[1,2]}', expected: "ordered", fail: false, first: "planner" },
  { name: "first reply unavailable", text: "Planner proposes a plan, then reviewer reviews it.", intent: '{"style":"ordered","members":[1,2]}', expected: "ordered", fail: true, first: "planner" },
  { name: "independent answers", text: "Give independent ideas without seeing each other's answers.", intent: '{"style":"independent"}', expected: "independent", fail: false, first: "planner" },
  { name: "natural language on the default model", text: "Reviewer starts, then planner builds on it.", intent: '{"style":"ordered","members":[2,1]}', expected: "ordered", fail: false, first: "reviewer" },
  { name: "invalid classifier output falls back", text: "What do you think?", intent: '{"style":"ordered","members":[1,99]}', expected: "sequential", fail: false, first: "planner" },
] as const)("executes $name through the native discussion boundary", async scenario => {
  const directory = await mkdtemp(join(tmpdir(), "wanex-team-sequence-"));
  const requests: unknown[] = [];
  let classifications = 0;
  let releaseFirst!: () => void;
  const firstReleased = new Promise<void>(resolve => { releaseFirst = resolve; });
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const body = Buffer.concat(chunks).toString("utf8");
    if (body.includes("Classify how the user wants this group message answered")) {
      classifications += 1;
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(`data: ${JSON.stringify({ choices: [{ delta: { role: "assistant", content: scenario.intent }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
      return;
    }
    requests.push(JSON.parse(body));
    const first = requests.length === 1;
    if (first) await firstReleased;
    if (first && scenario.fail) {
      response.writeHead(400, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: { message: "Fixture rejected" } }));
      return;
    }
    response.writeHead(200, { "content-type": "text/event-stream" });
    const text = first ? "The gallery closes on Monday. Fixture detail 8345." : "Use a different day.";
    response.end(`data: ${JSON.stringify({ choices: [{ delta: { role: "assistant", content: text }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing fixture provider");
  const host = await startFixtureHost(directory, address.port);
  const client = createHostSurfaceClient({ surface: host.surface });
  try {
    for (const id of ["planner", "reviewer"]) {
      await host.shell.assistants.save({
        id: `asst_${id}`, expectedRevision: null, archived: false,
        definition: { name: id, description: "", identity: `${id}-identity`, workingRules: "Reply briefly.", access: "read_only" },
      });
    }
    const team = await host.shell.teamConversations.createConversation({
      mode: "discussion", title: "Order", idempotencyKey: "team",
      members: ["planner", "reviewer"].map(id => ({ assistantId: `asst_${id}`, expectedRevision: 1 })),
    });
    const read = async () => {
      const result = await client.readTeamConversation({ conversationId: team.conversationId });
      if (!result.ok || result.value.kind !== "assistant.team-conversation.found") throw new Error("Missing group");
      return result.value.page;
    };
    const page = await read();
    const ids = ["planner", "reviewer"].map(name => page.participants.find(member => member.displayName === name)!.participantId);
    const submission = {
      conversationId: team.conversationId, text: scenario.text, ...(scenario.text === "你们按序报数" ? {} : { targetParticipantIds: ids }),
      idempotencyKey: "test-discussion",
    };
    const [result, simultaneousRetry] = await Promise.all([
      client.submitTeamRound(submission), client.submitTeamRound(submission),
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.error.message);
    if (!simultaneousRetry.ok) throw new Error(simultaneousRetry.error.message);
    expect(simultaneousRetry.value).toEqual(result.value);
    expect(result.value.message.discussionStyle).toBe(scenario.expected);
    expect((await read()).deliveries.map(delivery => delivery.participantId)).toEqual(
      scenario.first === "reviewer" ? [...ids].reverse() : ids,
    );
    if (scenario.expected === "independent") {
      await expect.poll(() => requests.length).toBe(2);
      expect(requests.every(request => !JSON.stringify(request).includes("Fixture detail 8345"))).toBe(true);
    } else {
      await expect.poll(() => requests.length).toBe(1);
      expect((await read()).deliveries.filter(delivery => delivery.status === "waiting")).toHaveLength(1);
    }
    releaseFirst();
    if (scenario.fail) {
      await expect.poll(async () => (await read()).rounds[0]?.status).toBe("failed");
      expect(requests).toHaveLength(1);
      expect((await read()).deliveries.find(delivery => delivery.participantId === ids[1])).toMatchObject({
        status: "cancelled", sourceUnavailable: true,
      });
    } else {
      await expect.poll(() => requests.length).toBe(2);
      if (scenario.expected !== "independent") {
        const first = scenario.first;
        const second = first === "reviewer" ? "planner" : "reviewer";
        expect(JSON.stringify(requests[0])).toContain(`${first}-identity`);
        for (const [index, request] of requests.entries()) {
          const { messages } = request as { messages: { content: string }[] };
          expect(messages.some(message => message.content.includes(
            '"discussionTurn":' + JSON.stringify({ position: index + 1, total: 2 }),
          ))).toBe(true);
        }
        expect(JSON.stringify(requests[1])).toContain(`${second}-identity`);
        expect(JSON.stringify(requests[1])).toContain("Fixture detail 8345");
      }
      await expect.poll(async () => (await read()).rounds[0]?.status).toBe("completed");
    }
    expect((await client.submitTeamRound(submission)).ok).toBe(true);
    expect(classifications).toBe(1);
  } finally {
    releaseFirst();
    await createAssistantHostHandle(host).close();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  }
}, 30_000);
