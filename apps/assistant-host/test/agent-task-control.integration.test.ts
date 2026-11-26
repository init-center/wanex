import { createServer } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { EnvSecretProvider, SecretResolver } from "@wanex/runtime/secrets";
import { createAssistantHostHandle } from "../src/application/assistant.js";
import { startWorkspaceAssistantHostInternal } from "../src/application/workspace.js";
import { handleSessionTitleRequest } from "./support/session-title.js";

it("Phase 2053: cancels one child task independently while sibling completes, exposes live tools, and drills into child session detail", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wanex-agent-task-control-"));
  const rootDir = join(dir, "workspace");
  await mkdir(rootDir);
  await writeFile(join(rootDir, "settings.txt"), "feature=enabled\n");

  const serviceBin = join(
    import.meta.dirname,
    `../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`,
  );
  let releaseAlpha!: () => void;
  const alphaGate = new Promise<void>((resolve) => {
    releaseAlpha = resolve;
  });
  let alphaStarted!: () => void;
  const alphaSeen = new Promise<void>((resolve) => {
    alphaStarted = resolve;
  });
  let betaStarted!: () => void;
  const betaSeen = new Promise<void>((resolve) => {
    betaStarted = resolve;
  });
  let releaseBeta!: () => void;
  const betaGate = new Promise<void>((resolve) => {
    releaseBeta = resolve;
  });

  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString()) as {
      messages: { role: string; content?: unknown }[];
    };
    if (handleSessionTitleRequest(body, res)) return;
    const serialized = JSON.stringify(body.messages);
    const isChild = body.messages.some(
      (message) =>
        message.role === "user" &&
        JSON.stringify(message.content).includes("Complete only this delegated read-only task"),
    );
    const hasToolResult = body.messages.some((message) => message.role === "tool");

    let delta: Record<string, unknown>;
    if (!isChild) {
      delta = hasToolResult
        ? { role: "assistant", content: "Parent merged sibling result after single cancel." }
        : {
            role: "assistant",
            tool_calls: [
              {
                index: 0,
                id: "call_delegate",
                type: "function",
                function: {
                  name: "agent_delegate",
                  arguments: JSON.stringify({
                    tasks: [
                      { name: "Alpha Slow", task: "Check alpha-marker-1", access: "read_only" },
                      { name: "Beta Search", task: "Find settings.txt in fixtures", access: "read_only" },
                    ],
                  }),
                },
              },
            ],
          };
    } else if (serialized.includes("alpha-marker-1")) {
      alphaStarted();
      req.on("close", () => releaseAlpha());
      await alphaGate;
      if (res.writableEnded || req.destroyed) return;
      delta = { role: "assistant", content: "Alpha should have been cancelled" };
    } else {
      if (!hasToolResult) {
        betaStarted();
        await betaGate;
        delta = {
          role: "assistant",
          tool_calls: [
            {
              index: 0,
              id: "call_beta_find",
              type: "function",
              function: {
                name: "workspace_search_text",
                arguments: JSON.stringify({ rootId: "fixtures", query: "feature=enabled" }),
              },
            },
          ],
        };
      } else {
        delta = { role: "assistant", content: "Beta found settings.txt cleanly." };
      }
    }

    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(
      `data: ${JSON.stringify({
        choices: [{ delta, finish_reason: "tool_calls" in delta ? "tool_calls" : "stop" }],
      })}\n\ndata: [DONE]\n\n`,
    );
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("missing address");

  const host = await startWorkspaceAssistantHostInternal({
    storage: { kind: "store-dir", storeDir: dir, mode: "persistent" },
    serviceBin,
    workspace: {
      hostId: "agent-task-control-test",
      taskDirectory: join(dir, "tasks"),
      initialRoots: [{ id: "fixtures", path: rootDir }],
    },
    secretResolver: new SecretResolver([
      new EnvSecretProvider({ WANEX_CHILD_CONTROL_TEST: "fixture-only" }),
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
            secretRef: "env://WANEX_CHILD_CONTROL_TEST",
          },
          protocol: { id: "openai-chat-completions" },
          model: {
            id: "task-wire",
            operations: ["conversation"],
            inputModalities: ["text"],
            outputModalities: ["text"],
            features: ["tool_calling"],
            catalog: { source: "custom", catalogId: "child-control-fixture", revision: "1" },
          },
        },
      ],
    },
  });

  try {
    const submitted = await host.shell.submitConversationOperation({
      sessionId: "parent",
      text: "Run Alpha and Beta in parallel.",
    });
    expect(submitted.kind).toBe("assistant.conversation-operation.found");

    // Wait until both child tasks are actively running
    await Promise.all([alphaSeen, betaSeen]);
    let alphaId = "";
    let betaId = "";
    await expect
      .poll(async () => {
        const read = await host.shell.readTrackedConversationOperation({ sessionId: "parent" });
        if (read.kind !== "assistant.conversation-operation.found") return 0;
        const tasks = read.operation.childTasks ?? [];
        const alpha = tasks.find((task) => task.name === "Alpha Slow");
        const beta = tasks.find((task) => task.name === "Beta Search");
        if (alpha && beta && alpha.state === "running" && beta.state === "running") {
          expect(alpha.canCancel).toBe(true);
          expect(beta.canCancel).toBe(true);
          alphaId = alpha.id;
          betaId = beta.id;
          return 2;
        }
        return tasks.length;
      }, { timeout: 15_000 })
      .toBe(2);

    // Cancel ONLY Alpha; release Beta so sibling finishes cleanly
    const cancelResult = await host.shell.cancelChildTask({
      sessionId: "parent",
      taskId: alphaId,
      reason: "User cancelled Alpha",
    });
    expect(cancelResult.kind).toBe("assistant.child-task.cancel");
    expect(["cancel_requested", "cancelled"]).toContain(cancelResult.status);
    releaseAlpha();
    releaseBeta();

    // Wait for parent turn to finish cleanly with Beta's results and Alpha cancelled
    await expect
      .poll(async () => {
        const read = await host.shell.readTrackedConversationOperation({ sessionId: "parent" });
        return read.kind === "assistant.conversation-operation.found" ? read.operation.state : undefined;
      }, { timeout: 20_000 })
      .toBe("succeeded");

    const finalRead = await host.shell.readTrackedConversationOperation({ sessionId: "parent" });
    expect(finalRead.kind).toBe("assistant.conversation-operation.found");
    if (finalRead.kind !== "assistant.conversation-operation.found") return;
    const finalTasks = finalRead.operation.childTasks ?? [];
    expect(finalTasks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: alphaId, name: "Alpha Slow", state: "cancelled" }),
        expect.objectContaining({
          id: betaId,
          name: "Beta Search",
          state: "succeeded",
          text: expect.stringContaining("Beta found settings.txt"),
          tools: expect.arrayContaining([
            expect.objectContaining({ name: "workspace_search_text", state: "succeeded" }),
          ]),
        }),
      ]),
    );

    // Full child session drill-down for Beta
    const detail = await host.shell.readChildTaskDetail({ sessionId: "parent", taskId: betaId });
    expect(detail.kind).toBe("assistant.child-task.detail");
    if (detail.kind === "assistant.child-task.detail") {
      expect(detail.name).toBe("Beta Search");
      expect(detail.state).toBe("succeeded");
      expect(detail.access).toBe("read_only");
      expect(detail.canCancel).toBe(false);
      expect(detail.prompt).toContain("Find settings.txt in fixtures");
      expect(detail.steps.some((step) => step.tools?.some((tool) => tool.name === "workspace_search_text"))).toBe(true);
      expect(detail.steps.some((step) => step.text?.includes("Beta found settings.txt cleanly."))).toBe(true);
    }

    // Cross-session authorization boundary: foreign session cannot inspect or cancel
    await expect(
      host.shell.readChildTaskDetail({ sessionId: "foreign-session", taskId: betaId }),
    ).resolves.toEqual({ kind: "assistant.child-task.missing", taskId: betaId });
    await expect(
      host.shell.cancelChildTask({ sessionId: "foreign-session", taskId: betaId }),
    ).resolves.toEqual({ kind: "assistant.child-task.cancel", taskId: betaId, status: "missing" });
  } finally {
    releaseAlpha();
    releaseBeta();
    await createAssistantHostHandle(host).close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  }
}, 30_000);
