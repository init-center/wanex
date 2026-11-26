// Frozen before 1896 production edits; instantiate in assistant-host/test.
import { DEFAULT_ASSISTANT_TOOL_PREFERENCES } from "@wanex/assistant/assistants";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { EnvSecretProvider, SecretResolver } from "@wanex/runtime/secrets";
import { startWorkspaceAssistantHostInternal } from "../src/application/workspace.js";
import { createAssistantHostHandle } from "../src/application/assistant.js";

it.each([
  "discussion",
  "coordinated",
  "cancel",
  "member_cancel",
  "failure",
  "restart",
  "disabled",
] as const)(
  "group members own private child tasks: %s",
  async (mode) => {
    const directory = await mkdtemp(join(tmpdir(), "wanex-team-children-"));
    const requests: any[] = [];
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const server = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString());
      requests.push(body);
      const call = (name: string, input: object) => ({
        role: "assistant",
        tool_calls: [
          {
            index: 0,
            id: `call-${requests.length}`,
            type: "function",
            function: { name, arguments: JSON.stringify(input) },
          },
        ],
      });
      const child = body.messages.some(
        (m: any) =>
          m.role === "user" &&
          JSON.stringify(m.content).includes("Complete only this delegated read-only task"),
      );
      const names = body.messages
        .flatMap((m: any) => m.tool_calls ?? [])
        .map((call: any) => call.function.name);
      const coordinator = body.tools.find((t: any) => t.function.name === "team_delegate");
      let delta;
      if (child) {
        await held;
        if (mode === "failure") {
          response.writeHead(400, { "content-type": "application/json" });
          response.end(JSON.stringify({ error: { message: "controlled child failure" } }));
          return;
        }
        delta = { role: "assistant", content: "private-child-result-749" };
      } else if (mode === "coordinated" && coordinator && !names.includes("team_delegate")) {
        const targetParticipantId =
          coordinator.function.parameters.properties.tasks.items.properties.targetParticipantId
            .enum[0];
        delta = call("team_delegate", {
          tasks: [
            {
              key: "review",
              targetParticipantId,
              prompt: "Split two independent checks and return the evidence.",
            },
          ],
        });
      } else if (
        mode !== "disabled" &&
        !names.includes("agent_delegate") &&
        !(mode === "coordinated" && coordinator)
      ) {
        delta = call("agent_delegate", {
          tasks: [
            { name: "First", task: "Check first fact", context: "explicit-handoff-482" },
            { name: "Second", task: "Check second fact", context: "explicit-handoff-482" },
          ],
        });
      } else delta = { role: "assistant", content: "member-final-581" };
      if (response.destroyed) return;
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(
        `data: ${JSON.stringify({ choices: [{ delta, finish_reason: "tool_calls" in delta ? "tool_calls" : "stop" }] })}\n\ndata: [DONE]\n\n`,
      );
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing fixture provider");
    const options = {
      storage: {
        kind: "store-dir" as const,
        storeDir: join(directory, "store"),
        mode: "persistent" as const,
      },
      serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service"),
      workspace: { hostId: "team-children", taskDirectory: join(directory, "tasks") },
      secretResolver: new SecretResolver([
        new EnvSecretProvider({ WANEX_TEAM_CHILD_TEST: "local-only-fixture" }),
      ]),
      modelEndpoint: {
        id: "team-child-model",
        connection: {
          id: "team-child-connection",
          providerId: "openai-compatible",
          baseUrl: `http://127.0.0.1:${address.port}/v1`,
          secretRef: "env://WANEX_TEAM_CHILD_TEST",
        },
        protocol: { id: "openai-chat-completions" as const },
        model: {
          id: "team-child-fixture",
          operations: ["conversation" as const],
          inputModalities: ["text" as const],
          outputModalities: ["text" as const],
          features: ["tool_calling" as const],
          catalog: { source: "custom" as const, catalogId: "team-child-fixture", revision: "1" },
        },
      },
    };
    let host = await startWorkspaceAssistantHostInternal(options);
    try {
      for (const id of ["first", "second"])
        await host.shell.assistants.save({
          id: `asst_${id}`,
          expectedRevision: null,
          archived: false,
          definition: {
            name: id,
            description: "",
            identity: `frozen-${id}-identity`,
            workingRules: "Use only explicit handoffs.",
            access: "read_only",
            ...(mode === "disabled"
              ? { toolPreferences: { ...DEFAULT_ASSISTANT_TOOL_PREFERENCES, delegation: false } }
              : {}),
          },
        });
      const team = await host.shell.teamConversations.createConversation({
        mode: mode === "coordinated" ? "coordinated" : "discussion",
        title: "Private children",
        members: [
          { assistantId: "asst_first", expectedRevision: 1 },
          { assistantId: "asst_second", expectedRevision: 1 },
        ],
        idempotencyKey: "team",
      });
      const initial = await host.shell.teamConversations.readConversation({
        conversationId: team.conversationId,
      });
      if (initial.kind !== "assistant.team-conversation.found") throw new Error("Missing team");
      const member = initial.page.participants.find(
        (member) => member.assistant?.id === "asst_first",
      )!;
      const submitted = await host.shell.teamConversations.submitRound({
        conversationId: team.conversationId,
        text: "member-private-assignment-849",
        ...(mode === "coordinated" ? {} : { targetParticipantIds: [member.participantId] }),
        idempotencyKey: "round",
      });
      if (mode === "disabled") {
        await expect
          .poll(
            async () => {
              const r = await host.shell.teamConversations.readConversation({
                conversationId: team.conversationId,
              });
              return r.kind === "assistant.team-conversation.found"
                ? r.page.rounds[0]?.status
                : undefined;
            },
            { timeout: 15000 },
          )
          .toBe("completed");
        expect(
          requests.every(
            (body) => !body.tools.some((t: any) => t.function.name === "agent_delegate"),
          ),
        ).toBe(true);
        expect(
          (await host.runtime.storage.listSessions({})).filter(
            (s) => s.scope?.kind === "agent_task",
          ),
        ).toHaveLength(0);
        return;
      }
      await expect
        .poll(
          () =>
            requests.filter((body) =>
              body.messages.some(
                (m: any) =>
                  m.role === "user" &&
                  JSON.stringify(m.content).includes("Complete only this delegated read-only task"),
              ),
            ).length,
          { timeout: 15000 },
        )
        .toBe(2);
      const children = (await host.runtime.storage.listSessions({})).filter(
        (s) => s.scope?.kind === "agent_task",
      );
      expect(children).toHaveLength(2);
      const running = await host.shell.teamConversations.readConversation({
        conversationId: team.conversationId,
      });
      if (running.kind !== "assistant.team-conversation.found")
        throw new Error("Missing running team");
      expect(running.page.participants).toEqual(initial.page.participants);
      const work = running.page.work.find(
        (w) =>
          w.operation.kind === "assistant.conversation-operation.found" &&
          w.operation.operation.childTasks?.length === 2,
      )!;
      expect(work).toBeDefined();
      expect(running.page.messages.filter((m) => m.parentMessageId !== undefined)).toHaveLength(0);
      for (const state of ["muted", "left"] as const)
        await expect(
          host.shell.teamConversations.updateParticipant({
            conversationId: team.conversationId,
            participantId: member.participantId,
            state,
          }),
        ).rejects.toThrow();
      await expect(
        host.shell.teamConversations.closeConversation({ conversationId: team.conversationId }),
      ).rejects.toThrow();

      for (const body of requests.filter((body) =>
        body.messages.some(
          (m: any) =>
            m.role === "user" &&
            JSON.stringify(m.content).includes("Complete only this delegated read-only task"),
        ),
      )) {
        expect(JSON.stringify(body)).toContain("explicit-handoff-482");
        expect(JSON.stringify(body)).not.toContain("member-private-assignment-849");
        expect(body.tools.map((t: any) => t.function.name)).not.toContain("agent_delegate");
        expect(body.tools.map((t: any) => t.function.name)).not.toContain("team_delegate");
        expect(body.tools.map((t: any) => t.function.name)).not.toContain("team_pass");
      }
      if (mode === "restart") {
        const before = requests.length;
        await createAssistantHostHandle(host).close();
        host = await startWorkspaceAssistantHostInternal(options);
        release();
        await expect
          .poll(
            async () =>
              Promise.all(
                children.map(
                  async (child) =>
                    (await host.runtime.storage.listSessionTurns({ sessionId: child.id }))[0]
                      ?.state,
                ),
              ),
            { timeout: 15000 },
          )
          .toEqual(["recovery_required", "recovery_required"]);
        expect(requests).toHaveLength(before);
        return;
      }
      if (mode === "member_cancel") {
        if (work.operation.kind !== "assistant.conversation-operation.found")
          throw new Error("missing member operation");
        await host.shell.cancelTrackedConversationOperation({
          sessionId: work.operation.operation.sessionId,
          operationId: work.operation.operation.operationId,
          reason: "Stop this member",
        });
      }
      if (mode === "cancel")
        await host.shell.teamConversations.stopRound({
          conversationId: team.conversationId,
          roundId: submitted.round.roundId,
        });
      release();
      await expect
        .poll(
          async () => {
            const result = await host.shell.teamConversations.readConversation({
              conversationId: team.conversationId,
            });
            return result.kind === "assistant.team-conversation.found"
              ? result.page.rounds[0]?.status
              : undefined;
          },
          { timeout: 15000 },
        )
        .toBe(mode === "cancel" || mode === "member_cancel" ? "cancelled" : "completed");
      const count = requests.length;
      await createAssistantHostHandle(host).close();
      host = await startWorkspaceAssistantHostInternal(options);
      expect(requests).toHaveLength(count);
      const after = await host.shell.teamConversations.readConversation({
        conversationId: team.conversationId,
      });
      if (after.kind !== "assistant.team-conversation.found")
        throw new Error("Missing restored team");
      expect(after.page.participants).toEqual(initial.page.participants);
      expect(JSON.stringify(after.page.messages)).not.toContain("private-child-result-749");
      expect(after.page.messages.filter((m) => m.parentMessageId !== undefined)).toHaveLength(
        mode === "cancel" || mode === "member_cancel" ? 0 : 1,
      );
    } finally {
      release();
      await createAssistantHostHandle(host).close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(directory, { recursive: true, force: true });
    }
  },
  60000,
);
