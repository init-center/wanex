import { handleSessionTitleRequest } from "./support/session-title.js";
import { createServer } from "node:http";
import { mkdtemp, rm, readFile, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { SecretResolver, StaticSecretProvider } from "@wanex/runtime/secrets";
import { startWorkspaceAssistantHostInternal } from "../src/application/workspace.js";
import { createAssistantHostHandle } from "../src/application/assistant.js";

it.each(["general", "assistant", "revoked"] as const)(
  "keeps %s planning read-only through reads, queued messages, regeneration, editing, restart, and approved execution",
  async (selection) => {
    const dir = await mkdtemp(join(tmpdir(), "wanex-plan-mode-"));
    const files = join(dir, "workspace");
    await mkdir(files);
    await writeFile(join(files, "note.txt"), "Before the approved plan\n");
    const bodies: {
      model: string;
      tools?: { function: { name: string } }[];
      messages: { role: string; content?: unknown }[];
    }[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let pendingReadId: string | undefined;
    const server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString());
      if (handleSessionTitleRequest(body, res)) return;
      bodies.push(body);
      const latestUser = body.messages.findLast(
        (message: { role: string }) => message.role === "user",
      );
      const implementing = JSON.stringify(latestUser).includes("Execute approved plan ");
      const read =
        pendingReadId !== undefined &&
        body.messages.some(
          (message: { role: string; tool_call_id?: string }) =>
            message.role === "tool" && message.tool_call_id === pendingReadId,
        );
      if (bodies.length === 1) await gate;
      const wrote = body.messages.some((message: { role: string; tool_call_id?: string }) => message.role === "tool" && message.tool_call_id === "plan-write");
      const reported = body.messages.some((message: { role: string; tool_call_id?: string }) => message.role === "tool" && message.tool_call_id === "plan-progress");
      const delta = implementing
        ? selection !== "assistant" && !wrote
          ? { tool_calls: [{ index: 0, id: "plan-write", type: "function", function: {
              name: "workspace_apply_changeset", arguments: JSON.stringify({ changes: [{ rootId: "plan-files", path: "note.txt", kind: "update", baseText: "Before the approved plan\n", targetText: "After the approved plan\n" }] }),
            } }] }
          : !reported
            ? { tool_calls: [{ index: 0, id: "plan-progress", type: "function", function: {
                name: "report_plan_progress", arguments: JSON.stringify({ steps: [{ id: "implement", state: selection === "revoked" ? "pending" : "completed" }] }),
              } }] }
            : { content: "Implemented under the same assistant" }
        : read
          ? {
              content:
                "<proposed_plan>\n# Improve the composer\n\nRead and verify the change.\n</proposed_plan>",
            }
          : {
              tool_calls: [
                {
                  index: 0,
                  id: `read-${bodies.length}`,
                  type: "function",
                  function: { name: "workspace_list_directory", arguments: '{"path":"."}' },
                },
              ],
            };
      pendingReadId = implementing || read ? undefined : `read-${bodies.length}`;
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(
        `data: ${JSON.stringify({ choices: [{ delta, finish_reason: "tool_calls" in delta ? "tool_calls" : "stop" }] })}\n\ndata: [DONE]\n\n`,
      );
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No fixture address");
    const options = {
      storage: { kind: "store-dir" as const, storeDir: dir, mode: "persistent" as const },
      serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service"),
      workspace: { hostId: "planning-test", taskDirectory: join(dir, "tasks"), initialRoots: [{ id: "plan-files", path: files, effects: ["read", "write", "create", "remove"] as const }] },
      secretResolver: new SecretResolver([
        new StaticSecretProvider({ values: { "static://planning": "fixture-only" } }),
      ]),
      modelEndpoints: {
        activeEndpointId: "planning",
        endpoints: [
          {
            id: "planning",
            connection: {
              id: "planning",
              providerId: "compatible",
              baseUrl: `http://127.0.0.1:${address.port}/v1`,
              secretRef: "static://planning",
            },
            protocol: { id: "openai-chat-completions" },
            model: {
              id: "planning",
              operations: ["conversation" as const],
              inputModalities: ["text" as const],
              outputModalities: ["text" as const],
              features: ["tool_calling" as const],
              catalog: { source: "custom" as const, catalogId: "planning", revision: "1" },
            },
          },
          {
            id: "images",
            connection: {
              id: "planning",
              providerId: "compatible",
              baseUrl: `http://127.0.0.1:${address.port}/v1`,
              secretRef: "static://planning",
            },
            protocol: { id: "openai-images" },
            model: {
              id: "images",
              operations: ["image.generate" as const],
              inputModalities: ["text" as const],
              outputModalities: ["image" as const],
              features: [],
              catalog: { source: "custom" as const, catalogId: "images", revision: "1" },
            },
          },
        ],
      },
    };
    let host = await startWorkspaceAssistantHostInternal(options);
    try {
      await host.shell.assistants.save({
        id: "asst_planner",
        expectedRevision: null,
        archived: false,
        definition: {
          name: "Planner",
          description: "",
          identity: "Unique planner identity",
          workingRules: "Preserve my capabilities",
          access: "read_only",
          toolPreferences: {
            workspaceRead: true,
            workspaceWrite: false,
            workspaceExecute: false,
            delegation: false,
          },
        },
      });
      const source = await host.shell.submitConversationOperation({
        sessionId: "planning-session",
        assistantId: selection === "assistant" ? "asst_planner" : null,
        conversationMode: "plan",
        text: "Investigate and plan",
      });
      if (source.kind !== "assistant.conversation-operation.found") throw new Error("No source");
      await expect.poll(() => bodies.length).toBe(1);
      const queueReply = await host.shell.queueGuidedFollowUp({
        sessionId: "planning-session",
        operationId: source.operation.operationId,
        requestId: "queue-plan",
        text: "Refine the plan",
      });
      expect(queueReply).toMatchObject({ kind: "assistant.conversation-operation.found" });
      const queued = await host.runtime.storage.listSessionInputs({
        sessionId: "planning-session",
      });
      expect(queued.map((input) => ({ intent: input.intent, origin: input.origin }))).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            intent: "follow_up",
            origin: expect.objectContaining({
              metadata: expect.objectContaining({ conversationMode: "plan" }),
            }),
          }),
        ]),
      );
      expect(
        await host.shell.queueGuidedFollowUp({
          sessionId: "planning-session",
          operationId: source.operation.operationId,
          requestId: "queue-default",
          text: "Continue in ordinary mode",
          conversationMode: "default",
        }),
      ).toMatchObject({ kind: "assistant.conversation-operation.found" });
      const conflict = await host.shell.queueGuidedFollowUp({
        sessionId: "planning-session",
        operationId: source.operation.operationId,
        requestId: "queue-default",
        text: "Continue in ordinary mode",
        conversationMode: "plan",
      });
      expect(conflict).toMatchObject({
        kind: "assistant.conversation-operation.rejected",
        reason: "idempotency_conflict",
      });
      expect(
        await host.shell.queueGuidedFollowUp({
          sessionId: "planning-session",
          operationId: source.operation.operationId,
          requestId: "queue-explicit-plan",
          text: "Return to Plan",
          conversationMode: "plan",
        }),
      ).toMatchObject({ kind: "assistant.conversation-operation.found" });
      const queuedModes = await host.runtime.storage.listSessionInputs({
        sessionId: "planning-session",
      });
      expect(
        queuedModes.find((input) =>
          input.content.some(
            (part) => part.type === "text" && part.text === "Continue in ordinary mode",
          ),
        )?.origin?.metadata?.conversationMode,
      ).toBeUndefined();
      expect(
        queuedModes.find((input) =>
          input.content.some((part) => part.type === "text" && part.text === "Return to Plan"),
        )?.origin?.metadata?.conversationMode,
      ).toBe("plan");
      release();
      await expect
        .poll(
          async () => {
            const turns = await host.runtime.storage.listSessionTurns({
              sessionId: "planning-session",
            });
            const failed = turns.find((turn) => turn.state === "failed");
            if (failed) throw new Error(JSON.stringify(failed.error));
            return turns.filter((turn) => turn.state === "succeeded").length;
          },
          { timeout: 10_000 },
        )
        .toBe(4);
      let current = await host.shell.readTrackedConversationOperation({
        sessionId: "planning-session",
      });
      if (current.kind !== "assistant.conversation-operation.found")
        throw new Error("No queued response");
      expect(current.operation.plan).toEqual({
        ready: true,
        content: {
          title: "Improve the composer",
          summary: "# Improve the composer\n\nRead and verify the change.",
          steps: [{ id: "implement", title: "Improve the composer" }],
        },
      });
      const retry = await host.shell.regenerateTrackedConversationOperation({
        sessionId: "planning-session",
        operationId: current.operation.operationId,
        requestId: "regenerate-plan",
      });
      if (retry.kind !== "assistant.conversation-operation.found") throw new Error("No retry");
      await expect
        .poll(
          async () =>
            (
              await host.runtime.storage.getSessionTurn(
                (
                  await host.runtime.storage.listSessionTurns({
                    sessionId: "planning-session",
                    limit: 1,
                  })
                )[0]!.id,
              )
            )?.state,
        )
        .toBe("succeeded");
      const history = await host.shell.readSessionTranscript({ sessionId: "planning-session" });
      if (history.kind !== "assistant.session-transcript.found") throw new Error("No plan history");
      const question = [...history.transcript.rows]
        .reverse()
        .find((row) => row.editSource !== undefined)!;
      const edited = await host.shell.submitConversationOperation({
        sessionId: "planning-session",
        text: "Revise the plan before execution",
        idempotencyKey: "edit-plan",
        edit: {
          ...question.editSource!,
          expectedHistoryRevision: history.transcript.history!.revision!,
        },
      });
      expect(edited).toMatchObject({
        kind: "assistant.conversation-operation.found",
        operation: { plan: { ready: false } },
      });
      await expect
        .poll(
          async () => {
            const turn = await host.runtime.storage.getSessionTurn(
              (
                await host.runtime.storage.listSessionTurns({
                  sessionId: "planning-session",
                  limit: 1,
                })
              )[0]!.id,
            );
            if (turn?.state === "failed") throw new Error(JSON.stringify(turn.error));
            return turn?.state;
          },
          { timeout: 10_000 },
        )
        .toBe("succeeded");
      for (const body of bodies) {
        const names = body.tools?.map((tool) => tool.function.name) ?? [];
        expect(names).toContain("workspace_list_directory");
        const ordinary = JSON.stringify(
          [...body.messages].reverse().find((message) => message.role === "user"),
        ).includes("Continue in ordinary mode");
        if (ordinary)
          expect(JSON.stringify(body.messages)).not.toContain(
            "This turn is in conversational Plan mode",
          );
        else {
          expect(JSON.stringify(body.messages)).toContain("conversational Plan mode");
          for (const forbidden of [
            "workspace_apply_changeset",
            "workspace_exec",
            "workspace_request_access",
            "agent_delegate",
            "image_generate",
            "report_plan_progress",
          ])
            expect(names).not.toContain(forbidden);
        }
      }
      await createAssistantHostHandle(host).close();
      host = await startWorkspaceAssistantHostInternal(options);
      await host.shell.selectSession({ sessionId: "planning-session" });
      current = await host.shell.readTrackedConversationOperation({
        sessionId: "planning-session",
      });
      if (current.kind !== "assistant.conversation-operation.found")
        throw new Error("No restored response");
      expect(current.operation.plan).toEqual({
        ready: true,
        content: {
          title: "Improve the composer",
          summary: "# Improve the composer\n\nRead and verify the change.",
          steps: [{ id: "implement", title: "Improve the composer" }],
        },
      });
      const originalEndpoint = options.modelEndpoints.endpoints[0]!;
      await host.shell.modelEndpoints.upsertModelEndpoint({
        modelEndpoint: { ...originalEndpoint, id: "other", model: { ...originalEndpoint.model, id: "other" } },
        makeActive: true,
      });
      if (selection === "revoked") await host.shell.workspaceFolders.configureWorkspacePermissions({ sessionId: "planning-session", hostId: "planning-test", expectedRevision: null, preset: "read_only" });
      const executed = await host.shell.executePlanProposal({
        conversation: { sessionId: "planning-session", operationId: current.operation.operationId },
        expectedRevision: 1,
        idempotencyKey: "execute-plan",
      });
      await expect
        .poll(
          async () =>
            (await host.runtime.storage.getSessionTurn(executed.proposal.execution!.turnId))?.state,
        )
        .toBe("succeeded");
      const final = bodies.at(-1)!;
      expect(final.model).toBe("planning");
      if (selection === "assistant")
        expect(JSON.stringify(final.messages)).toContain("Unique planner identity");
      expect(JSON.stringify(final.messages)).not.toContain(
        "This turn is in conversational Plan mode",
      );
      const names = final.tools?.map((tool) => tool.function.name);
      expect(names).toContain("report_plan_progress");
      if (selection !== "assistant") expect(names).toContain("workspace_apply_changeset");
      else expect(names).not.toContain("workspace_apply_changeset");
      expect(await readFile(join(files, "note.txt"), "utf8")).toBe(selection === "general" ? "After the approved plan\n" : "Before the approved plan\n");
      const executions = await host.runtime.storage.listToolExecutions({ turnId: executed.proposal.execution!.turnId });
      expect(executions.filter(execution => execution.toolName === "report_plan_progress")).toMatchObject([{ state: "succeeded", attemptCount: 1 }]);
      expect(executions.filter(execution => execution.toolName === "workspace_apply_changeset")).toMatchObject(selection === "general" ? [{ state: "succeeded", attemptCount: 1 }] : selection === "revoked" ? [{ state: "denied", attemptCount: 0 }] : []);
      const input = (
        await host.runtime.storage.listSessionInputs({ sessionId: "planning-session", limit: 1 })
      )[0]!;
      expect(input.origin).toMatchObject({
        kind: "plan",
        metadata: { assistantId: selection === "assistant" ? "asst_planner" : null },
      });
      expect(input.origin?.metadata?.conversationMode).toBe("default");
      const readExecution = await host.shell.readTrackedConversationOperation({ sessionId: "planning-session" });
      expect(readExecution).toMatchObject({ operation: { plan: {
        executionState: "succeeded", progressComplete: true,
        content: { steps: [{ id: "implement", state: selection === "revoked" ? "pending" : "completed" }] },
      }, conversationMode: "default", transcript: { rows: expect.arrayContaining([expect.objectContaining({ presentation: "plan_execution", parts: [] })]) } } });
      const transcript = await host.shell.readSessionTranscript({ sessionId: "planning-session" });
      if (transcript.kind !== "assistant.session-transcript.found" || readExecution.kind !== "assistant.conversation-operation.found")
        throw new Error("No executed plan read model");
      const sourceCard = transcript.transcript.rows.find(row => row.id === readExecution.operation.plan?.sourceMessageId);
      expect(sourceCard?.plan).toEqual(readExecution.operation.plan);
      expect(JSON.stringify(transcript)).not.toContain("Execute approved plan ");
      expect(transcript).toMatchObject({ transcript: { rows: expect.arrayContaining([expect.objectContaining({ presentation: "plan_execution", parts: [] })]) } });
      const repeated = await host.shell.executePlanProposal({ conversation: { sessionId: "planning-session", operationId: current.operation.operationId }, expectedRevision: 1, idempotencyKey: "execute-plan" });
      expect(repeated.proposal.execution?.turnId).toBe(executed.proposal.execution!.turnId);
      await createAssistantHostHandle(host).close();
      host = await startWorkspaceAssistantHostInternal(options);
      await host.shell.selectSession({ sessionId: "planning-session" });
      expect(await host.shell.readTrackedConversationOperation({ sessionId: "planning-session" })).toMatchObject({ operation: { conversationMode: "default" } });
      const restored = await host.shell.executePlanProposal({ conversation: { sessionId: "planning-session", operationId: current.operation.operationId }, expectedRevision: 1, idempotencyKey: "remounted-button" });
      expect(restored.proposal.execution?.turnId).toBe(executed.proposal.execution!.turnId);
      expect(JSON.stringify(await host.shell.readSessionTranscript({ sessionId: "planning-session" }))).not.toContain("Execute approved plan ");
      expect(await host.runtime.storage.listToolExecutions({ turnId: executed.proposal.execution!.turnId })).toEqual(executions);
      if (selection !== "revoked") {
        const retried = await host.shell.regenerateTrackedConversationOperation({ sessionId: "planning-session", operationId: readExecution.kind === "assistant.conversation-operation.found" ? readExecution.operation.operationId : "", requestId: "retry-plan-execution" });
        if (selection === "general") {
          expect(retried).toMatchObject({ kind: "assistant.conversation-operation.rejected" });
        } else {
          if (retried.kind !== "assistant.conversation-operation.found") throw new Error("Read-only execution cannot be retried");
          await expect.poll(async () => (await host.shell.readTrackedConversationOperation({ sessionId: "planning-session" }))).toMatchObject({ operation: { state: "succeeded", conversationMode: "default" } });
          const restoredHistory = JSON.stringify(await host.shell.readSessionTranscript({ sessionId: "planning-session" }));
          expect(restoredHistory).not.toContain("Execute approved plan ");
          const retriedOperation = JSON.stringify(await host.shell.readTrackedConversationOperation({ sessionId: "planning-session" }));
          expect(retriedOperation).not.toContain("Execute approved plan ");
          expect(bodies.at(-1)!.model).toBe("planning");
          expect(await readFile(join(files, "note.txt"), "utf8")).toBe("Before the approved plan\n");
        }
      }
    } finally {
      release();
      await createAssistantHostHandle(host).close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(dir, { recursive: true, force: true });
    }
  },
);
