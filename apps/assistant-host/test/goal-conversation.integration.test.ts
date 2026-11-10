import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { SecretResolver, StaticSecretProvider } from "@wanex/runtime/secrets";
import { startWorkspaceAssistantHostInternal } from "../src/application/workspace.js";
import { createAssistantHostHandle } from "../src/application/assistant.js";

it.each(["general", "assistant"] as const)(
  "starts a fresh %s goal once, preserves its context through restart and continues with the selected model",
  async (selection) => {
    const dir = await mkdtemp(join(tmpdir(), "wanex-goal-composer-"));
    const bodies: {
      model: string;
      tools?: { function: { name: string } }[];
      messages: { role: string; content?: unknown }[];
    }[] = [];
    let release!: () => void;
    let verifierStarted = false;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let executions = 0;
    const server = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString());
      bodies.push(body);
      const verifier = JSON.stringify(body.messages.at(-1)).includes("WANEX_GOAL_VERIFIER_V1");
      if (verifier && executions === 1) {
        verifierStarted = true;
        await gate;
      }
      const content = verifier
        ? JSON.stringify({
            disposition: executions === 1 ? "continue" : "succeeded",
            result: executions === 1 ? "failed" : "passed",
            reason: "Reviewed the result",
          })
        : `Goal result ${++executions}`;
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(
        `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
      );
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No fixture address");
    const endpoint = (id: string) => ({
      id,
      connection: {
        id,
        providerId: "compatible",
        baseUrl: `http://127.0.0.1:${address.port}/v1`,
        secretRef: "static://goal",
      },
      protocol: { id: "openai-chat-completions" },
      model: {
        id,
        operations: ["conversation" as const],
        inputModalities: ["text" as const],
        outputModalities: ["text" as const],
        features: ["tool_calling" as const],
        catalog: { source: "custom" as const, catalogId: id, revision: "1" },
      },
    });
    const options = {
      storage: { kind: "store-dir" as const, storeDir: dir, mode: "persistent" as const },
      serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service"),
      workspace: { hostId: "goal-test", taskDirectory: join(dir, "tasks") },
      secretResolver: new SecretResolver([
        new StaticSecretProvider({ values: { "static://goal": "fixture-only" } }),
      ]),
      modelEndpoints: {
        activeEndpointId: "default",
        endpoints: [endpoint("default"), endpoint("chosen")],
      },
    };
    let host = await startWorkspaceAssistantHostInternal(options);
    try {
      await host.shell.assistants.save({
        id: "asst_goal",
        expectedRevision: null,
        archived: false,
        definition: {
          name: "Goal assistant",
          description: "",
          identity: "Unique goal assistant identity",
          workingRules: "Verify every requested result",
          access: "read_only",
          toolPreferences: {
            workspaceRead: true,
            workspaceWrite: false,
            workspaceExecute: false,
            delegation: false,
          },
        },
      });
      expect(await host.runtime.storage.listSessions({})).toHaveLength(0);
      const permissions = (await host.shell.workspaceFolders.listWorkspaceFolders()).permissions!;
      await host.shell.workspaceFolders.configureWorkspacePermissions({
        hostId: permissions.hostId,
        expectedRevision: permissions.revision,
        preset: "read_only",
      });
      const reserved = (await host.shell.workspaceFolders.listWorkspaceFolders()).sessionId;
      const request = {
        objective: "Complete and verify the fresh goal",
        assistantId: selection === "general" ? null : "asst_goal",
        modelEndpointId: "chosen",
        idempotencyKey: "fresh-goal-admission",
      };
      const goal = await host.shell.startGoal(request);
      expect(goal.sessionId).toBe(reserved);
      expect(goal.objective).toBe(request.objective);
      await expect.poll(() => verifierStarted).toBe(true);
      const paused = await host.shell.pauseGoal({
        goalId: goal.goalId,
        expectedRevision: goal.revision,
      });
      const replay = await host.shell.startGoal(request);
      expect(replay.goalId).toBe(goal.goalId);
      expect(await host.runtime.storage.listSessions({})).toHaveLength(1);
      await expect(
        host.shell.startGoal({ ...request, objective: "A different objective" }),
      ).rejects.toThrow("identity was reused");
      release();
      await expect
        .poll(async () => {
          const view = await host.shell.readGoal();
          return view.kind === "assistant.goal.found" && view.goal.attempts[0]?.review?.disposition;
        })
        .toBe("continue");
      await createAssistantHostHandle(host).close();
      host = await startWorkspaceAssistantHostInternal(options);
      await host.shell.selectSession({ sessionId: goal.sessionId });
      const restored = await host.shell.readGoal();
      if (restored.kind !== "assistant.goal.found") throw new Error("No restored goal");
      expect(restored.goal.state).toBe("paused");
      expect(restored.goal.revision).toBeGreaterThanOrEqual(paused.revision);
      await host.shell.resumeGoal({
        goalId: goal.goalId,
        expectedRevision: restored.goal.revision,
      });
      await expect
        .poll(
          async () =>
            (await host.shell.readGoal()).kind === "assistant.goal.found" &&
            ((await host.shell.readGoal()) as { goal: { state: string } }).goal.state,
          { timeout: 10_000 },
        )
        .toBe("succeeded");
      const inputs = await host.runtime.storage.listSessionInputs({ sessionId: goal.sessionId });
      expect(inputs).toHaveLength(2);
      expect(inputs[0]!.content).toEqual([
        expect.objectContaining({ type: "text", text: request.objective }),
      ]);
      expect(inputs.every((input) => input.origin?.metadata?.conversationGoal === true)).toBe(true);
      // Pausing invalidates the in-flight verification revision; execution is never replayed.
      expect(bodies).toHaveLength(5);
      expect(bodies.every((body) => body.model === "chosen")).toBe(true);
      for (const body of bodies.filter(
        (body) => !JSON.stringify(body.messages.at(-1)).includes("WANEX_GOAL_VERIFIER_V1"),
      )) {
        expect(body.tools?.map((tool) => tool.function.name)).toContain("workspace_list_directory");
        if (selection === "assistant")
          expect(body.tools?.map((tool) => tool.function.name)).not.toContain(
            "workspace_apply_changeset",
          );
        if (selection === "assistant")
          expect(JSON.stringify(body.messages)).toContain("Unique goal assistant identity");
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
