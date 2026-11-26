import { createServer } from "node:http";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { EnvSecretProvider, SecretResolver } from "@wanex/runtime/secrets";
import { createStorageTestStore } from "@wanex/storage/testing";
import { startWorkspaceAssistantHost as startAssistantHost } from "../src/application/workspace.js";

const serviceBin = join(import.meta.dirname, "../../../target/debug/wanex-system-service");
type Wire = {
  model: string;
  messages: { role: string; content?: unknown; tool_call_id?: string }[];
  tools?: {
    function: {
      name: string;
      parameters: {
        properties: {
          tasks: { items: { properties: { targetParticipantId: { enum: string[] } } } };
        };
      };
    };
  }[];
};

it("runs isolated members with their own model and role, public context, real delegation policy and restart persistence", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wanex-team-members-"));
  await mkdir(join(dir, "project"));
  const personalScope = { kind: "user", id: "self" } as const;
  const shareRequest = "Share my preference for concise answers with this group.";
  const personalMemory = "Keep replies concise.";
  const requests: Wire[] = [];
  let releaseReview = () => {};
  const reviewGate = new Promise<void>((resolve) => {
    releaseReview = resolve;
  });
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString()) as Wire;
    requests.push(body);
    const delegate = body.tools?.find((tool) => tool.function.name === "team_delegate");
    const delegated = body.messages.some((message) => message.tool_call_id === "call_delegate");
    res.writeHead(200, { "content-type": "text/event-stream" });
    const user = JSON.stringify(body.messages.filter(message => message.role === "user").at(-1)?.content);
    const sharing = user?.includes(shareRequest);
    const memoryRound = sharing || user?.includes("Offer a memory for review");
    const memoryCall = sharing ? "call_memory_share" : "call_memory";
    if (
      memoryRound &&
      body.tools?.some((tool) => tool.function.name === "manage_conversation_memory") &&
      !body.messages.some((message) => message.tool_call_id === memoryCall)
    ) {
      res.end(
        stream(
          {
            tool_calls: [
              {
                index: 0,
                id: memoryCall,
                type: "function",
                function: {
                  name: "manage_conversation_memory",
                  arguments: JSON.stringify(sharing ? { intent: "share", scope: "group", targetId: "mem_share_me", targetRevision: 1 } : {
                    intent: "review", scope: "group",
                    text: "proposal-fact-617: publish only after approval.",
                  }),
                },
              },
            ],
          },
          "tool_calls",
        ),
      );
    } else if (delegate && !delegated && !memoryRound) {
      const target =
        delegate.function.parameters.properties.tasks.items.properties.targetParticipantId.enum[0]!;
      res.end(
        stream(
          {
            tool_calls: [
              {
                index: 0,
                id: "call_delegate",
                type: "function",
                function: {
                  name: "team_delegate",
                  arguments: JSON.stringify({
                    tasks: [
                      {
                        key: "review",
                        targetParticipantId: target,
                        prompt: "Inspect the proposal; report review-result-729.",
                      },
                    ],
                  }),
                },
              },
            ],
          },
          "tool_calls",
        ),
      );
    } else {
      if (body.model === "reviewer-model") await reviewGate;
      res.end(
        stream(
          { content: body.model === "reviewer-model" ? "review-result-729" : "public-answer-541" },
          "stop",
        ),
      );
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("missing address");
  const endpoint = (id: string, model: string) => ({
    id,
    connection: {
      id,
      providerId: "openai-compatible",
      baseUrl: `http://127.0.0.1:${address.port}/v1`,
      secretRef: "env://WANEX_TEAM_TEST_KEY",
    },
    protocol: { id: "openai-chat-completions" as const },
    model: {
      id: model,
      operations: ["conversation" as const],
      inputModalities: ["text" as const],
      outputModalities: ["text" as const],
      features: ["tool_calling" as const],
      catalog: { source: "custom" as const, catalogId: "team-test", revision: "1" },
    },
  });
  const options = {
    storage: { kind: "store-dir" as const, storeDir: dir, mode: "persistent" as const },
    serviceBin,
    workspace: {
      hostId: "team-host",
      taskDirectory: join(dir, "tasks"),
      selectDirectory: async () => join(dir, "project"),
    },
    secretResolver: new SecretResolver([
      new EnvSecretProvider({ WANEX_TEAM_TEST_KEY: "local-fixture-only" }),
    ]),
    modelEndpoints: {
      endpoints: [endpoint("lead", "lead-model"), endpoint("reviewer", "reviewer-model")],
      activeEndpointId: "lead",
    },
  };
  let host = await startAssistantHost(options);
  const storage = createStorageTestStore({
    kind: "local-system-service",
    mode: "persistent",
    storeDir: dir,
    serviceBin,
  });
  try {
    await host.shell.submitConversationOperation({
      sessionId: "private-chat",
      text: "private-sentinel-917",
    });
    await expect
      .poll(async () => (await storage.listSessionTurns({ sessionId: "private-chat" }))[0]?.state, {
        timeout: 10_000,
      })
      .toBe("succeeded");
    const privateBefore = await storage.listSessionMessages({ sessionId: "private-chat" });
    const leadSaved = await host.shell.assistants.save({
      id: "asst_lead",
      expectedRevision: null,
      archived: false,
      definition: {
        name: "Coordinator",
        description: "Plan and synthesize",
        identity: "leader-role-314",
        avatarId: "leonardo",
        workingRules: "Delegate carefully.",
        modelEndpointId: "lead",
        access: "workspace",
      },
    });
    const reviewSaved = await host.shell.assistants.save({
      id: "asst_review",
      expectedRevision: null,
      archived: false,
      definition: {
        name: "Reviewer",
        description: "Inspect carefully",
        identity: "reviewer-role-271",
        workingRules: "Check evidence.",
        modelEndpointId: "reviewer",
        access: "read_only",
      },
    });
    expect(leadSaved.kind).toBe("assistant.saved");
    expect(reviewSaved.kind).toBe("assistant.saved");
    const team = await host.shell.teamConversations.createConversation({
      mode: "coordinated",
      title: "Architecture review",
      members: [
        { assistantId: "asst_lead", expectedRevision: 1 },
        { assistantId: "asst_review", expectedRevision: 1 },
      ],
      idempotencyKey: "group",
    });
    const initial = await host.shell.teamConversations.readConversation({
      conversationId: team.conversationId,
    });
    if (initial.kind !== "assistant.team-conversation.found")
      throw new Error("Missing created group");
    const leader = initial.page.participants.find(
      (member) => member.assistant?.id === "asst_lead",
    )!;
    const reviewer = initial.page.participants.find(
      (member) => member.assistant?.id === "asst_review",
    )!;
    expect(leader.avatarId).toBe("leonardo");
    expect(leader.sessionId).not.toBe("private-chat");
    expect(reviewer.sessionId).not.toBe(leader.sessionId);
    expect(team.coordinatorParticipantId).toBe(leader.participantId);
    const pickedProject = await host.shell.groupFolders.pick();
    if (!pickedProject.folder) throw new Error("Missing picked project");
    await host.shell.groupFolders.link({
      conversationId: team.conversationId,
      folderId: pickedProject.folder.id,
      expectedRevision: null,
    });
    await host.shell.memory.save({
      scope: { kind: "folder", id: pickedProject.folder.id },
      id: "mem_project",
      expectedRevision: null,
      text: "directory-knowledge-503: review within the project directory.",
      state: "saved",
    });
    const assistantMemoryScope = { kind: "assistant" as const, id: "asst_lead" };
    const groupMemoryScope = { kind: "group" as const, id: team.conversationId };
    await host.shell.memory.save({
      scope: assistantMemoryScope,
      id: "mem_preference",
      expectedRevision: null,
      text: "preference-private-v1-861: review with clear examples.",
      state: "saved",
    });
    await host.shell.memory.save({
      scope: groupMemoryScope,
      id: "mem_group",
      expectedRevision: null,
      text: "group-shared-memory-920: review the shared proposal before publishing.",
      state: "saved",
    });
    await host.shell.memory.configure({ scope: groupMemoryScope, expectedRevision: null, recall: true, suggestions: false });
    const startIndex = requests.length;
    await host.shell.teamConversations.submitRound({
      conversationId: team.conversationId,
      text: "Please delegate a review.",
      idempotencyKey: "round-1",
    });
    await expect
      .poll(() => requests.some((request) => request.model === "reviewer-model"), {
        timeout: 15_000,
      })
      .toBe(true);
    expect(
      await host.shell.assistants.save({
        id: "asst_lead",
        expectedRevision: 1,
        archived: false,
        definition: {
          name: "Coordinator",
          description: "Plan and synthesize",
          identity: "persona-v2-sentinel",
          avatarId: "newton",
          workingRules: "Delegate carefully.",
          modelEndpointId: "lead",
          access: "workspace",
        },
      }),
    ).toMatchObject({ kind: "assistant.saved", assistant: { revision: 2 } });
    await host.shell.memory.save({
      scope: assistantMemoryScope,
      id: "mem_preference",
      expectedRevision: 1,
      text: "preference-private-v2-153: review with concrete examples.",
      state: "saved",
    });
    releaseReview();
    await expect
      .poll(
        async () =>
          (await storage.listTeamDiscussionRounds({ conversationId: team.conversationId }))[0]
            ?.state,
        { timeout: 15_000 },
      )
      .toBe("closed");
    const page = await host.shell.teamConversations.readConversation({
      conversationId: team.conversationId,
    });
    if (page.kind !== "assistant.team-conversation.found") throw new Error("missing page");
    if (page.page.rounds[0]?.status === "failed") {
      const diagnostic = await Promise.all(
        [leader, reviewer].map(async (member) => ({
          member: member.displayName,
          turns: (await storage.listSessionTurns({ sessionId: member.sessionId! })).map((turn) => ({
            state: turn.state,
            error: turn.error,
          })),
        })),
      );
      throw new Error(
        JSON.stringify({
          diagnostic,
          deliveries: await storage.listTeamDeliveries({ conversationId: team.conversationId }),
          requests: requests.length,
        }),
      );
    }
    expect(page.page.rounds[0]).toMatchObject({ status: "completed", replied: 1 });
    const groupRequests = requests.slice(startIndex);
    expect(JSON.stringify(groupRequests)).not.toContain("private-sentinel-917");
    const reviewRequest = groupRequests.find((request) => request.model === "reviewer-model")!;
    expect(reviewRequest).toBeDefined();
    expect(JSON.stringify(reviewRequest.messages)).toContain("group-shared-memory-920");
    expect(JSON.stringify(reviewRequest.messages)).not.toContain("preference-private-v1-861: review with clear examples.");
    expect(JSON.stringify(reviewRequest.messages)).toContain("reviewer-role-271");
    expect(reviewRequest.tools?.some((tool) => tool.function.name === "team_delegate")).toBe(false);
    expect(reviewRequest.tools?.some((tool) => tool.function.name === "workspace_read_text")).toBe(
      true,
    );
    expect(
      reviewRequest.tools?.some((tool) => tool.function.name === "workspace_apply_changeset"),
    ).toBe(false);
    expect(
      reviewRequest.tools?.some((tool) => tool.function.name === "workspace_request_access"),
    ).toBe(true);
    expect(
      JSON.stringify(
        reviewRequest.tools?.find((tool) => tool.function.name === "workspace_request_access"),
      ),
    ).not.toContain('"write"');
    const resumedLead = groupRequests.find((request) =>
      request.messages.some((message) => message.role === "tool"),
    )!;
    expect(JSON.stringify(resumedLead)).toContain("review-result-729");
    expect(JSON.stringify(resumedLead.messages)).toContain("leader-role-314");
    expect(JSON.stringify(resumedLead.messages)).not.toContain("persona-v2-sentinel");
    expect(JSON.stringify(resumedLead.messages)).not.toContain("preference-private-v1-861: review with clear examples.");
    expect(JSON.stringify(resumedLead.messages)).not.toContain("preference-private-v2-153: review with concrete examples.");
    expect(await storage.listSessionMessages({ sessionId: "private-chat" })).toEqual(privateBefore);
    expect(page.page.assistants).toHaveLength(2);
    expect(page.page.work.some((item) => item.participantId === reviewer.participantId)).toBe(true);
    await host.shell.teamConversations.submitRound({
      conversationId: team.conversationId,
      text: "Summarize the earlier public review answer.",
      idempotencyKey: "round-2",
    });
    await expect
      .poll(
        async () =>
          (
            await storage.listTeamDiscussionRounds({
              conversationId: team.conversationId,
              state: "open",
            })
          ).length,
        { timeout: 15_000 },
      )
      .toBe(0);
    expect(JSON.stringify(requests.at(-1)?.messages)).toContain("public-answer-541");
    expect(JSON.stringify(requests.at(-1)?.messages)).toContain("persona-v2-sentinel");
    expect(JSON.stringify(requests.at(-1)?.messages)).not.toContain("preference-private-v2-153: review with concrete examples.");
    const firstLeadTurn = (await storage.listSessionTurns({ sessionId: leader.sessionId! })).find(
      (turn) =>
        turn.executionBinding.admissionConditions?.some(
          (condition) => condition.key === "assistant.library.version.asst_lead.1",
        ),
    )!;
    expect(
      await host.shell.memory.used({ sessionId: leader.sessionId!, turnId: firstLeadTurn.id }),
    ).toMatchObject({
      kind: "assistant.memory-use",
      available: true,
      records: expect.arrayContaining([
        expect.objectContaining({ id: "mem_group" }),
        expect.objectContaining({ id: "mem_project", scope: { kind: "folder", id: pickedProject.folder.id } }),
      ]),
    });
    expect((await host.shell.memory.used({ sessionId: leader.sessionId!, turnId: firstLeadTurn.id })).records).toHaveLength(2);
    await host.shell.memory.save({
      scope: assistantMemoryScope,
      id: "mem_preference",
      expectedRevision: 2,
      text: "",
      state: "forgotten",
    });
    await host.shell.teamConversations.submitRound({
      conversationId: team.conversationId,
      text: "Summarize the proposal review after the preference was forgotten.",
      idempotencyKey: "round-3",
    });
    await expect
      .poll(
        async () =>
          (
            await storage.listTeamDiscussionRounds({
              conversationId: team.conversationId,
              state: "open",
            })
          ).length,
        { timeout: 15_000 },
      )
      .toBe(0);
    expect(JSON.stringify(requests.at(-1)?.messages)).not.toContain("preference-private-v1-861: review with clear examples.");
    expect(JSON.stringify(requests.at(-1)?.messages)).not.toContain("preference-private-v2-153: review with concrete examples.");
    expect(JSON.stringify(requests.at(-1)?.messages)).toContain("group-shared-memory-920");
    const beforeExact = host.shell.readSettings().state;
    const historical = await host.shell.readTrackedConversationOperation({
      sessionId: leader.sessionId!,
      turnId: firstLeadTurn.id,
    });
    expect(historical.kind).toBe("assistant.conversation-operation.found");
    expect(host.shell.readSettings().state).toEqual(beforeExact);
    await expect(
      host.shell.readTrackedConversationOperation({
        sessionId: reviewer.sessionId!,
        turnId: firstLeadTurn.id,
      }),
    ).rejects.toThrow(/unavailable/);
    expect(
      groupRequests.every((request) =>
        JSON.stringify(request.messages).includes("directory-knowledge-503"),
      ),
    ).toBe(true);
    await host.shell.groupFolders.link({
      conversationId: team.conversationId,
      folderId: null,
      expectedRevision: 1,
    });
    const afterVersions = await host.shell.teamConversations.readConversation({
      conversationId: team.conversationId,
    });
    if (afterVersions.kind !== "assistant.team-conversation.found")
      throw new Error("Missing versioned history");
    expect(
      afterVersions.page.participants.find((member) => member.assistant?.id === "asst_lead")
        ?.avatarId,
    ).toBe("newton");
    expect(
      afterVersions.page.assistants.find((assistant) => assistant.id === "asst_lead")?.avatarId,
    ).toBe("newton");
    expect(
      afterVersions.page.messages
        .filter((message) => message.authorSnapshot?.assistantId === "asst_lead")
        .map((message) => message.authorSnapshot!.avatarId),
    ).toEqual(["leonardo", "newton", "newton"]);
    expect(
      afterVersions.page.messages
        .filter((message) => message.authorSnapshot?.assistantId === "asst_lead")
        .map((message) => message.authorSnapshot!.revision),
    ).toEqual([1, 2, 2]);
    expect((await host.shell.memory.read({ scope: groupMemoryScope })).records.some(record => record.state === "candidate")).toBe(false);
    await host.shell.memory.configure({
      scope: groupMemoryScope,
      expectedRevision: 1,
      recall: true,
      suggestions: true,
    });
    await host.shell.teamConversations.submitRound({
      conversationId: team.conversationId,
      text: "Offer a memory for review",
      idempotencyKey: "round-memory",
    });
    await expect
      .poll(
        async () =>
          (
            await storage.listTeamDiscussionRounds({
              conversationId: team.conversationId,
              state: "open",
            })
          ).length,
        { timeout: 15_000 },
      )
      .toBe(0);
    const proposal = (await host.shell.memory.read({ scope: groupMemoryScope })).records.find(
      (record) => record.state === "candidate",
    )!;
    if (!proposal)
      throw new Error(
        JSON.stringify({
          requests: requests.slice(-2).map((request) => ({
            model: request.model,
            tools: request.tools?.map((tool) => tool.function.name),
            messages: request.messages,
          })),
          deliveries: await storage.listTeamDeliveries({ conversationId: team.conversationId }),
          turns: (await storage.listSessionTurns({ sessionId: leader.sessionId!, limit: 1 })).map(
            (turn) => ({ state: turn.state, error: turn.error }),
          ),
        }),
      );
    expect(proposal).toMatchObject({
      text: "proposal-fact-617: publish only after approval.",
      scope: groupMemoryScope,
      source: { messageId: expect.any(String) },
    });
    expect(
      (await host.shell.memory.read({ scope: assistantMemoryScope })).records.some(
        (record) => record.id === proposal.id,
      ),
    ).toBe(false);
    const proposalTurn = (
      await storage.listSessionTurns({ sessionId: leader.sessionId!, limit: 1 })
    )[0]!;
    expect(
      (
        await host.shell.memory.used({ sessionId: leader.sessionId!, turnId: proposalTurn.id })
      ).records.some((record) => record.id === proposal.id),
    ).toBe(false);
    expect(
      await host.shell.memory.decide({
        scope: groupMemoryScope,
        id: proposal.id,
        expectedRevision: proposal.revision,
        decision: "confirm",
      }),
    ).toMatchObject({ kind: "assistant.memory.saved", record: { state: "saved" } });
    await host.shell.teamConversations.submitRound({
      conversationId: team.conversationId,
      text: "Use the confirmed group decision about publish approval",
      idempotencyKey: "round-confirmed",
    });
    await expect
      .poll(
        async () =>
          (
            await storage.listTeamDiscussionRounds({
              conversationId: team.conversationId,
              state: "open",
            })
          ).length,
        { timeout: 15_000 },
      )
      .toBe(0);
    const confirmedTurn = (
      await storage.listSessionTurns({ sessionId: leader.sessionId!, limit: 1 })
    )[0]!;
    expect(
      (await host.shell.memory.used({ sessionId: leader.sessionId!, turnId: confirmedTurn.id }))
        .records,
    ).toEqual(expect.arrayContaining([expect.objectContaining({ id: proposal.id, revision: 2 })]));
    await host.shell.memory.save({ scope: personalScope, id: "mem_share_me", expectedRevision: null, state: "saved", text: personalMemory });
    await host.shell.memory.configure({ scope: groupMemoryScope, expectedRevision: 2, recall: true, suggestions: true, useUserMemory: true });
    await host.shell.teamConversations.submitRound({ conversationId: team.conversationId, text: shareRequest, idempotencyKey: "share-memory" });
    const readShare = async () => (await host.shell.memory.read({ scope: groupMemoryScope })).records
      .find(record => record.text === personalMemory);
    await expect.poll(async () => (await storage.listTeamDiscussionRounds({ conversationId: team.conversationId, state: "open" })).length).toBe(0);
    expect(await readShare()).toMatchObject({ state: "candidate", shareFrom: { id: "mem_share_me", revision: 1 } });
    const share = (await readShare())!;
    await host.shell.memory.save({ scope: personalScope, id: "mem_share_me", expectedRevision: 1, state: "saved", text: "Keep replies brief." });
    expect(await host.shell.memory.decide({ scope: groupMemoryScope, id: share.id, expectedRevision: share.revision, decision: "confirm" }))
      .toMatchObject({ kind: "assistant.memory.conflict" });
    expect(await readShare()).toMatchObject({ state: "candidate" });
    await expect.poll(async () => (await storage.listTeamDiscussionRounds({ conversationId: team.conversationId, state: "open" })).length)
      .toBe(0);
    const beforeRestart = requests.length;
    await host.close();
    host = await startAssistantHost(options);
    const restored = await host.shell.teamConversations.readConversation({
      conversationId: team.conversationId,
    });
    expect(restored.kind).toBe("assistant.team-conversation.found");
    expect(requests).toHaveLength(beforeRestart);
    expect(
      (await storage.listSessions({ unscopedOnly: true })).map((session) => session.id),
    ).toEqual(["private-chat"]);
  } finally {
    releaseReview();
    await host.close();
    await storage.dispose();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  }
});
function stream(delta: unknown, finish: string): string {
  return `data: ${JSON.stringify({ choices: [{ delta, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: finish }] })}\n\ndata: [DONE]\n\n`;
}
