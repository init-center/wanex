import { createServer } from "node:http";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAssistantHostHandle } from "../src/application/assistant.js";
import { createWorkspaceAccessStore } from "../src/workspace/access.js";
import { expect, it } from "vite-plus/test";
import { EnvSecretProvider, SecretResolver } from "@wanex/runtime/secrets";
import { createStorageTestStore } from "@wanex/storage/testing";
import { startWorkspaceAssistantHostInternal } from "../src/application/workspace.js";

it.each(["success", "failure", "cancel", "revoke", "disabled"] as const)(
  "runs durable isolated read-only children: %s",
  async (mode) => {
    const dir = await mkdtemp(join(tmpdir(), "wanex-agent-tasks-"));
    const serviceBin = join(import.meta.dirname, "../../../target/debug/wanex-system-service");
    const requests: {
      model: string;
      messages: { role: string; content?: unknown }[];
      tools?: { function: { name: string } }[];
    }[] = [];
    let parentRootId = "missing";
    let releaseChildren!: () => void;
    const childrenMayFinish = new Promise<void>((resolve) => {
      releaseChildren = resolve;
    });
    const server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString());
      requests.push(body);
      const child = body.messages.some(
        (message: { role: string; content?: unknown }) =>
          message.role === "user" &&
          JSON.stringify(message.content).includes("Complete only this delegated read-only task"),
      );
      const collected = body.messages.some((message: { role: string }) => message.role === "tool");
      if (child && (mode === "cancel" || mode === "revoke")) await childrenMayFinish;
      if (child && mode === "failure" && JSON.stringify(body.messages).includes("review-second")) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "fixture-upstream-secret-do-not-show" } }));
        return;
      }
      const delta =
        mode === "disabled"
          ? { role: "assistant", content: "direct answer without delegation" }
          : child && mode === "revoke" && !collected
            ? {
                role: "assistant",
                tool_calls: [
                  {
                    index: 0,
                    id: "read-revoked",
                    type: "function",
                    function: {
                      name: "workspace_read_text",
                      arguments: JSON.stringify({ rootId: parentRootId, path: "note.txt" }),
                    },
                  },
                ],
              }
            : child
              ? {
                  role: "assistant",
                  content: JSON.stringify(body.messages).includes("review-first")
                    ? "first-child-result"
                    : "second-child-result",
                }
              : collected
                ? { role: "assistant", content: "parent-final-from-child-results" }
                : {
                    role: "assistant",
                    tool_calls: [
                      {
                        index: 0,
                        id: "delegate-1",
                        type: "function",
                        function: {
                          name: "agent_delegate",
                          arguments: JSON.stringify({
                            tasks: [
                              {
                                name: "First review",
                                task: "review-first",
                                context: "child-context-184",
                              },
                              {
                                name: "Second review",
                                task: "review-second",
                                context: "child-context-184",
                              },
                            ],
                          }),
                        },
                      },
                    ],
                  };
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(
        `data: ${JSON.stringify({ choices: [{ delta, finish_reason: mode === "disabled" ? "stop" : child && mode === "revoke" && !collected ? "tool_calls" : child || collected ? "stop" : "tool_calls" }] })}\n\ndata: [DONE]\n\n`,
      );
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("missing address");
    const host = await startWorkspaceAssistantHostInternal({
      storage: { kind: "store-dir", storeDir: dir, mode: "persistent" },
      serviceBin,
      workspace: { hostId: "agent-task-test", taskDirectory: join(dir, "tasks") },
      secretResolver: new SecretResolver([
        new EnvSecretProvider({ WANEX_CHILD_TEST: "fixture-only" }),
      ]),
      modelEndpoints: {
        activeEndpointId: "task-model",
        endpoints: [
          {
            id: "task-model",
            connection: {
              id: "task-connection",
              providerId: "openai-compatible",
              baseUrl: `http://127.0.0.1:${address.port}/v1`,
              secretRef: "env://WANEX_CHILD_TEST",
            },
            protocol: { id: "openai-chat-completions" },
            model: {
              id: "task-wire",
              operations: ["conversation"],
              inputModalities: ["text"],
              outputModalities: ["text"],
              features: ["tool_calling"],
              catalog: { source: "custom", catalogId: "child-fixture", revision: "1" },
            },
          },
        ],
      },
    });
    const storage = createStorageTestStore({
      kind: "local-system-service",
      mode: "persistent",
      storeDir: dir,
      serviceBin,
    });
    try {
      if (mode === "disabled")
        await host.shell.assistants.save({
          id: "asst_solo",
          expectedRevision: null,
          archived: false,
          definition: {
            name: "Solo",
            description: "",
            identity: "Review directly",
            workingRules: "",
            access: "read_only",
            toolPreferences: {
              workspaceRead: true,
              workspaceWrite: false,
              workspaceExecute: false,
              delegation: false,
            },
          },
        });
      const submitted = await host.shell.submitConversationOperation({
        ...(mode === "disabled" ? { assistantId: "asst_solo" } : {}),
        sessionId: "parent",
        text: "private-parent-text-943; compare two reviews",
      });
      if (submitted.kind !== "assistant.conversation-operation.found")
        throw new Error("parent missing");
      if (mode === "cancel" || mode === "revoke") {
        await expect
          .poll(
            () =>
              requests.filter((request) =>
                request.messages.some(
                  (message) =>
                    message.role === "user" &&
                    JSON.stringify(message.content).includes(
                      "Complete only this delegated read-only task",
                    ),
                ),
              ).length,
            { timeout: 20000 },
          )
          .toBe(2);
        const progress = await host.shell.readTrackedConversationOperation({ sessionId: "parent" });
        expect(progress.kind).toBe("assistant.conversation-operation.found");
        if (progress.kind === "assistant.conversation-operation.found")
          expect(progress.operation.childTasks?.map((task) => task.state).sort()).toEqual([
            "running",
            "running",
          ]);
        if (mode === "cancel")
          await host.shell.cancelTrackedConversationOperation({
            operationId: submitted.operation.operationId,
            sessionId: "parent",
            reason: "user stop",
          });
        else {
          const grants = await createWorkspaceAccessStore(host.runtime.storage, {
            hostId: "agent-task-test",
          }).listGrants({ sessionId: "parent" });
          parentRootId = grants[0]!.root.id;
          await host.workspace!.folders.revokeFolder({
            sessionId: "parent",
            grantId: grants[0]!.id,
            idempotencyKey: "revoke-parent",
          });
        }
        releaseChildren();
      }
      if (mode === "revoke") {
        await expect
          .poll(
            async () =>
              (await storage.listSessionTurns({ sessionId: "parent", limit: 1 }))[0]?.state,
            { timeout: 20000 },
          )
          .toBe("failed");
        const children = (await storage.listSessions({})).filter(
          (session) => session.scope?.kind === "agent_task",
        );
        for (const session of children) {
          expect(["failed", "succeeded"]).toContain(
            (await storage.listSessionTurns({ sessionId: session.id }))[0]?.state,
          );
          const reads = (await storage.listToolExecutions({ sessionId: session.id })).filter(
            (tool) => tool.toolName === "workspace_read_text",
          );
          expect(reads.every((tool) => tool.state !== "succeeded")).toBe(true);
          expect(
            await createWorkspaceAccessStore(storage, { hostId: "agent-task-test" }).listGrants({
              sessionId: session.id,
            }),
          ).toEqual([]);
        }
        expect(requests).toHaveLength(3);
        return;
      }
      if (mode !== "cancel")
        await expect
          .poll(
            async () =>
              (await storage.listSessionTurns({ sessionId: "parent", limit: 1 }))[0]?.state,
            { timeout: 20000 },
          )
          .toBe("succeeded");
      if (mode === "cancel") {
        await expect
          .poll(
            async () =>
              (await storage.listSessionTurns({ sessionId: "parent", limit: 1 }))[0]?.state,
            { timeout: 20000 },
          )
          .toBe("cancelled");
        expect(requests).toHaveLength(3);
        const children = (await storage.listSessions({})).filter(
          (session) => session.scope?.kind === "agent_task",
        );
        for (const session of children)
          expect((await storage.listSessionTurns({ sessionId: session.id }))[0]?.state).toBe(
            "cancelled",
          );
        return;
      }
      if (mode === "disabled") {
        expect(requests).toHaveLength(1);
        expect(requests[0]?.tools?.some((tool) => tool.function.name === "agent_delegate")).toBe(
          false,
        );
        expect(
          (await storage.listSessions({})).filter(
            (session) => session.scope?.kind === "agent_task",
          ),
        ).toEqual([]);
        return;
      }
      expect(requests).toHaveLength(4);
      expect(requests[0]?.tools?.some((tool) => tool.function.name === "agent_delegate")).toBe(
        true,
      );
      const children = requests.filter(
        (request) =>
          JSON.stringify(request.messages).includes("child-context-184") &&
          !request.messages.some((message) => message.role === "tool"),
      );
      expect(children).toHaveLength(2);
      for (const child of children) {
        expect(child.model).toBe("task-wire");
        expect(JSON.stringify(child.messages)).not.toContain("private-parent-text-943");
        expect(
          child.tools?.some((tool) =>
            [
              "agent_delegate",
              "team_delegate",
              "workspace_exec",
              "workspace_apply_changeset",
              "workspace_request_access",
            ].includes(tool.function.name),
          ),
        ).toBe(false);
      }
      const execution = (await storage.listToolExecutions({ sessionId: "parent" })).find(
        (item) => item.toolName === "agent_delegate",
      );
      expect(execution?.state).toBe("succeeded");
      expect(JSON.stringify(execution?.content)).toContain("first-child-result");
      if (mode === "success")
        expect(JSON.stringify(execution?.content)).toContain("second-child-result");
      if (mode === "failure") {
        expect(JSON.stringify(execution?.content)).toContain('"state":"failed"');
        expect(JSON.stringify(execution?.content)).not.toContain("fixture-upstream-secret");
      }
      const sessions = await storage.listSessions({});
      const childSessions = sessions.filter((session) => session.scope?.kind === "agent_task");
      expect(childSessions).toHaveLength(2);
      expect(await readdir(join(dir, "tasks"))).toHaveLength(1);
      for (const session of childSessions)
        expect(
          await createWorkspaceAccessStore(storage, { hostId: "agent-task-test" }).listGrants({
            sessionId: session.id,
          }),
        ).toEqual([]);
      expect(new Set(childSessions.map((session) => session.id)).size).toBe(2);
      expect(
        (await storage.listSessions({ unscopedOnly: true })).map((session) => session.id),
      ).toEqual(["parent"]);
      for (const session of childSessions)
        expect(await storage.listSessionTurns({ sessionId: session.id })).toHaveLength(1);
      const transcript = await host.shell.readSessionTranscript({ sessionId: "parent" });
      expect(JSON.stringify(transcript)).toContain("parent-final-from-child-results");
      if (transcript.kind !== "assistant.session-transcript.found")
        throw new Error("missing transcript");
      expect(transcript.transcript.rows.at(-1)?.childTasks).toHaveLength(2);
      expect(transcript.transcript.rows.at(-1)?.childTasks?.map((task) => task.state)).toEqual(
        mode === "success" ? ["succeeded", "succeeded"] : ["succeeded", "failed"],
      );
      expect(JSON.stringify(transcript)).not.toContain(
        '"role":"assistant","content":"first-child-result"',
      );
    } finally {
      releaseChildren();
      await createAssistantHostHandle(host).close();
      await storage.dispose();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(dir, { recursive: true, force: true });
    }
  },
);
