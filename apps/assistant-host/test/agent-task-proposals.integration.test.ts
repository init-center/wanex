import { handleSessionTitleRequest } from "./support/session-title.js";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { EnvSecretProvider, SecretResolver } from "@wanex/runtime/secrets";
import { createWorkspaceStore } from "@wanex/storage/workspace";
import { createAssistantHostHandle } from "../src/application/assistant.js";
import { startWorkspaceAssistantHostInternal } from "../src/application/workspace.js";

it.each(["success", "conflict", "verification_failure", "cancel", "cancel_running", "revoke", "read_only", "unavailable", ...(process.platform === "darwin" ? ["os_isolated"] as const : [])] as const)(
  "isolated child proposals retain real review and authority: %s", async (mode) => {
    const directory = await mkdtemp(join(tmpdir(), "wanex-child-proposal-"));
    const project = join(directory, "project");
    await mkdir(join(project, ".wanex"), { recursive: true });
    await writeFile(join(project, "note.txt"), "BEFORE\n");
    await writeFile(join(project, ".wanex/task-profile.json"), JSON.stringify({ version: 1, verify: [{
      program: "node", args: ["-e", mode === "verification_failure" ? "process.exit(1)" : mode === "os_isolated" ? "const fs=require('node:fs');let denied=false;try{fs.writeFileSync(" + JSON.stringify(join(project,"note.txt")) + ",'BAD')}catch{denied=true}if(!denied||fs.readFileSync('note.txt','utf8')!=='AFTER\\n')process.exit(3)" : mode === "cancel_running" ? "require('node:fs').writeFileSync('.check-running',String(process.pid));setInterval(()=>{},1000)" : "if(require('node:fs').readFileSync('note.txt','utf8')!=='AFTER\\n')process.exit(1)"],
    }] }));
    for (const args of [["init"], ["config", "user.name", "Wanex Test"], ["config", "user.email", "test@wanex.local"], ["add", "."], ["commit", "-m", "initial"]])
      await promisify(execFile)("git", ["-C", project, ...args]);
    const requests: any[] = [];
    let reachedPrepare = false, release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const server = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString());
      if (handleSessionTitleRequest(body, response)) return;
      requests.push(body);
      const child = body.messages.some((message: any) => message.role === "user" && JSON.stringify(message.content).includes("Complete only this delegated isolated change task"));
      const calls = body.messages.flatMap((message: any) => message.tool_calls ?? []).map((call: any) => call.function.name);
      const call = (name: string, input: object) => ({ role: "assistant", tool_calls: [{ index: 0, id: `call-${requests.length}`, type: "function", function: { name, arguments: JSON.stringify(input) } }] });
      if (child && calls.includes("workspace_read_text") && !calls.includes("workspace_prepare_isolated_changes")) {
        reachedPrepare = true;
        if (mode === "cancel" || mode === "revoke") await gate;
      }
      if (response.destroyed) return;
      const delta = child
        ? !calls.includes("workspace_read_text") ? call("workspace_read_text", { rootId: "project", path: "note.txt" })
          : !calls.includes("workspace_prepare_isolated_changes") ? call("workspace_prepare_isolated_changes", { rootId: "project", title: "Child proposal", changes: [{ path: "note.txt", kind: "update", baseText: "BEFORE\n", targetText: "AFTER\n" }] })
          : { role: "assistant", content: mode === "verification_failure" ? "Verification failed; original unchanged." : "Prepared a proposal; original unchanged." }
        : calls.includes("agent_delegate") ? { role: "assistant", content: "Review the child proposal before applying it." }
          : call("agent_delegate", { tasks: [{ name: "Update note", task: "Prepare the note update", access: "isolated", context: "Use root project. Do not edit the original directory." }] });
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: "tool_calls" in delta ? "tool_calls" : "stop" }] })}\n\ndata: [DONE]\n\n`);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("missing provider");
    const options = {
      storage: { kind: "store-dir" as const, storeDir: join(directory, "store"), mode: "persistent" as const },
      serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service"),
      workspace: { hostId: "proposals", ...(mode === "os_isolated" ? { executionEnvironment: "macos-seatbelt" as const } : {}), initialRoots: [{ id: "project", path: project, effects: mode === "unavailable" ? ["read"] as const : ["read", "write", "create", "remove"] as const }],
        taskProfilePolicy: { allowedPrograms: new Set(["node"]), authorize: async () => true } },
      secretResolver: new SecretResolver([new EnvSecretProvider({ WANEX_PROPOSAL_TEST: "fixture-only" })]),
      modelEndpoint: {
        id: "proposal-endpoint",
        connection: { id: "proposal-connection", providerId: "openai-compatible", baseUrl: `http://127.0.0.1:${address.port}/v1`, secretRef: "env://WANEX_PROPOSAL_TEST" },
        protocol: { id: "openai-chat-completions" },
        model: { id: "proposal-fixture", operations: ["conversation"], inputModalities: ["text"], outputModalities: ["text"], features: ["tool_calling"], catalog: { source: "custom", catalogId: "proposal-fixture", revision: "1" } },
      },
    } as const;
    let host = await startWorkspaceAssistantHostInternal(options);
    try {
      await host.runtime.storage.createSession({ id: "parent", kind: "agent" });
      await host.workspace!.port.setContext({ sessionId: "parent", expectedRevision: null, context: { rootIds: ["project"], cwd: project } });
      if (mode === "read_only") await host.shell.assistants.save({ id: "asst_reader", expectedRevision: null, archived: false, definition: { name: "Reader", description: "", identity: "Read only", workingRules: "", access: "read_only" } });
      const submitted = await host.shell.submitConversationOperation({ sessionId: "parent", text: "private-parent-928; prepare a change", ...(mode === "read_only" ? { assistantId: "asst_reader" } : {}) });
      if (submitted.kind !== "assistant.conversation-operation.found") throw new Error(JSON.stringify(submitted));
      if (mode === "cancel" || mode === "revoke") {
        await expect.poll(() => reachedPrepare, { timeout: 20000 }).toBe(true);
        if (mode === "cancel") await host.shell.cancelTrackedConversationOperation({ sessionId: "parent", operationId: submitted.operation.operationId, reason: "user stop" });
        else await host.workspace!.folders.configurePermissions!({ sessionId: "parent", hostId: "proposals", expectedRevision: null, preset: "read_only" });
        release();
      }
      let runningPid: number | undefined;
      if (mode === "cancel_running") {
        await expect.poll(async () => {
          const paths = (await promisify(execFile)("git", ["-C", project, "worktree", "list", "--porcelain", "-z"])).stdout.split("\0").filter((row) => row.startsWith("worktree ")).map((row) => row.slice(9));
          for (const path of paths) {
            try { runningPid = Number(await readFile(join(path, ".check-running"), "utf8")); return true; } catch {}
          }
          return false;
        }, { timeout: 20000 }).toBe(true);
        await host.shell.cancelTrackedConversationOperation({ sessionId: "parent", operationId: submitted.operation.operationId, reason: "stop running verification" });
      }
      await expect.poll(async () => (await host.runtime.storage.listSessionTurns({ sessionId: "parent" }))[0]?.state, { timeout: 30000 }).not.toMatch(/queued|running|waiting|cancel_requested/);
      const parent = (await host.runtime.storage.listSessionTurns({ sessionId: "parent" }))[0]!;
      const children = (await host.runtime.storage.listSessions({})).filter((session) => session.scope?.kind === "agent_task");
      if (mode === "success" || mode === "verification_failure") {
        const lookup = await host.runtime.storage.readSessionTurnQueue({ sessionId: "parent", lookupTurnId: parent.id });
        expect(lookup.lookupRegeneratable).toBe(false);
        await expect(host.runtime.storage.submitSessionTurn({
          sessionId: "parent", principalId: lookup.lookup!.input.principalId, content: lookup.lookup!.input.content,
          executionBinding: parent.executionBinding, regeneratesTurnId: parent.id, idempotencyKey: "blocked-parent-retry",
        })).rejects.toThrow("possible side effects");
        expect(await host.runtime.storage.listSessionTurns({sessionId:"parent"})).toHaveLength(1);
      }
      const workspace = createWorkspaceStore(host.runtime.transport);
      expect(await readFile(join(project, "note.txt"), "utf8")).toBe("BEFORE\n");
      if (mode === "read_only" || mode === "unavailable") {
        expect(children).toHaveLength(0);
        expect(await workspace.listWorkspaceTaskRuns({})).toHaveLength(0);
        expect(JSON.stringify(requests[0].tools.find((tool: any) => tool.function.name === "agent_delegate").function.parameters)).not.toContain('"isolated"');
        return;
      }
      expect(children).toHaveLength(1);
      const childSession = children[0]!;
      const executions = await host.runtime.storage.listToolExecutions({ sessionId: childSession.id });
      expect(executions.find((execution) => execution.toolName === "workspace_read_text")?.state).toBe("succeeded");
      const childRequests = requests.filter((body) => body.messages.some((message: any) => message.role === "user" && JSON.stringify(message.content).includes("Complete only this delegated isolated change task")));
      expect(JSON.stringify(childRequests)).not.toContain("private-parent-928");
      for (const body of childRequests) {
        const tools = body.tools.map((tool: any) => tool.function.name);
        expect(tools).toContain("workspace_prepare_isolated_changes");
        for (const denied of ["workspace_apply_changeset", "workspace_exec", "workspace_request_access", "workspace_undo_changeset", "workspace_stop_preview", "agent_delegate"]) expect(tools).not.toContain(denied);
      }
      if (mode === "cancel" || mode === "cancel_running" || mode === "revoke") {
        const runs = await workspace.listWorkspaceTaskRuns({});
        if (mode === "cancel_running") {
          expect(runs).toHaveLength(1);
          expect(runs[0]?.run).toMatchObject({ state: "released", executionOutcome: "cancelled", outcome: "proposed" });
          expect(await workspace.listWorkspaceChangeProposals({})).toMatchObject([{ metadata: { incomplete: true, executionOutcome: "cancelled" } }]);
          expect(() => process.kill(runningPid!, 0)).toThrow();
          expect((await promisify(execFile)("git", ["-C", project, "worktree", "list", "--porcelain"])).stdout.match(/^worktree /gm)).toHaveLength(1);
          const parentTool = (await host.runtime.storage.listToolExecutions({ turnId: parent.id }))[0]!;
          const query = { sessionId: "parent", toolCalls: [{ key: "stopped-delegate", turnId: parent.id, sourceMessageId: parentTool.sourceMessageId, toolCallId: parentTool.toolCallId, toolName: "agent_delegate" }] };
          const entries = await host.workspace!.review.listChanges(query);
          expect(entries).toHaveLength(1);
          const partial = entries[0]!.changes[0]!;
          expect(partial).toMatchObject({ incomplete: true, status: "proposed" });
          expect((await host.workspace!.review.readChange({ sessionId: "parent", changeRef: partial.changeRef })).files[0]?.after?.text).toBe("AFTER\n");
          const cancelled = executions.find((execution) => execution.toolName === "workspace_prepare_isolated_changes")!;
          expect(cancelled.state).toBe("cancelled");
          expect(cancelled.content).toBeUndefined();
          const count = requests.length;
          await createAssistantHostHandle(host).close();
          host = await startWorkspaceAssistantHostInternal(options);
          expect(await host.workspace!.review.listChanges(query)).toEqual(entries);
          expect(requests).toHaveLength(count);
        } else {
          expect(await workspace.listWorkspaceChangeProposals({})).toHaveLength(0);
          expect(runs).toHaveLength(0);
        }
        if (mode !== "revoke") expect(parent.state).toBe("cancelled");
        return;
      }
      expect(parent.state, JSON.stringify(parent.error)).toBe("succeeded");
      const prepared = executions.find((execution) => execution.toolName === "workspace_prepare_isolated_changes")!;
      if (mode === "verification_failure") {
        expect(prepared.state).toBe("failed");
        expect(JSON.stringify(prepared.content)).toContain('"status":"failed"');
        expect(prepared.content?.find((part) => part.type === "json")?.value).toMatchObject({ profile: { verification: { status: "failed", failureCode: "profile_command_failed" } } });
        expect((await workspace.listWorkspaceTaskRuns({}))[0]?.run).toMatchObject({ state: "released", executionOutcome: "failed", outcome: "proposed" });
        expect(await workspace.listWorkspaceChangeProposals({})).toMatchObject([{ metadata: { incomplete: true, executionOutcome: "failed" } }]);
        const parentTool = (await host.runtime.storage.listToolExecutions({ turnId: parent.id }))[0]!;
        const entries = await host.workspace!.review.listChanges({ sessionId: "parent", toolCalls: [{ key: "failed-check", turnId: parent.id, sourceMessageId: parentTool.sourceMessageId, toolCallId: parentTool.toolCallId, toolName: "agent_delegate" }] });
        expect(entries).toHaveLength(1);
        expect(entries[0]!.changes[0]).toMatchObject({ incomplete: true, status: "proposed" });
        expect((await host.workspace!.review.readChange({ sessionId: "parent", changeRef: entries[0]!.changes[0]!.changeRef })).files[0]?.after?.text).toBe("AFTER\n");
        expect((await promisify(execFile)("git", ["-C", project, "worktree", "list", "--porcelain"])).stdout.match(/^worktree /gm)).toHaveLength(1);
        return;
      }
      expect(prepared.state, JSON.stringify(prepared.content)).toBe("succeeded");
      expect(prepared.content?.find((part) => part.type === "json")?.value).toMatchObject({ profile: { verification: { status: "passed", commandCount: 1 } } });
      const parentTool = (await host.runtime.storage.listToolExecutions({ turnId: parent.id }))[0]!;
      const query = { sessionId: "parent", toolCalls: [{ key: "parent-delegate", turnId: parent.id, sourceMessageId: parentTool.sourceMessageId, toolCallId: parentTool.toolCallId, toolName: "agent_delegate" }] };
      const entries = await host.workspace!.review.listChanges(query);
      expect(entries, JSON.stringify(entries)).toHaveLength(1);
      const summary = entries[0]!.changes[0]!;
      expect(summary.status).toBe("proposed");
      const reference = { sessionId: "parent", changeRef: summary.changeRef };
      expect((await host.workspace!.review.readChange(reference)).files).toMatchObject([{ path: "note.txt", before: { text: "BEFORE\n" }, after: { text: "AFTER\n" } }]);
      await expect(host.workspace!.review.readChange({ ...reference, sessionId: "other-parent" })).rejects.toThrow();
      // The reference checksum is not authentication: a recomputed foreign handle still fails the durable ancestry check.
      const forged = JSON.parse(Buffer.from(summary.changeRef.slice(4).split(".")[0]!, "base64url").toString());
      forged.sessionId = "other-parent";
      const encoded = Buffer.from(JSON.stringify(forged)).toString("base64url");
      const check = createHash("sha256").update(`other-parent\u0000${encoded}`).digest("hex").slice(0, 24);
      await expect(host.workspace!.review.readChange({ sessionId: "other-parent", changeRef: `wcr_${encoded}.${check}` })).rejects.toThrow();
      const count = requests.length;
      await createAssistantHostHandle(host).close();
      host = await startWorkspaceAssistantHostInternal(options);
      expect(await host.workspace!.review.listChanges(query)).toEqual(entries);
      expect(requests).toHaveLength(count);
      await host.workspace!.review.decideChange({ ...reference, decision: "approve", idempotencyKey: "approve-child" });
      if (mode === "conflict") await writeFile(join(project, "note.txt"), "USER_EDIT\n");
      const applied = await host.workspace!.review.applyChange({ ...reference, idempotencyKey: "apply-child" });
      if (mode === "conflict") {
        expect(applied.outcome).toBe("conflicted");
        expect(applied.conflicts.length).toBeGreaterThan(0);
        expect(await readFile(join(project, "note.txt"), "utf8")).toBe("USER_EDIT\n");
      } else {
        expect(applied.outcome).toBe("applied");
        expect(await readFile(join(project, "note.txt"), "utf8")).toBe("AFTER\n");
        const undone = await host.workspace!.review.undoChange({ ...reference, idempotencyKey: "undo-child" });
        expect(undone.outcome).toBe("applied");
        expect(undone.change.status).toBe("undone");
        expect((await host.workspace!.review.listChanges(query))[0]?.changes[0]?.status).toBe("undone");
        expect(await readFile(join(project, "note.txt"), "utf8")).toBe("BEFORE\n");
        await host.workspace!.folders.configurePermissions!({ sessionId: "parent", hostId: "proposals", expectedRevision: null, preset: "read_only" });
        expect((await host.workspace!.review.readChange(reference)).actions).toEqual([]);
        await expect(host.workspace!.review.reapplyChange({ ...reference, idempotencyKey: "revoked-reapply" })).rejects.toThrow();
      }
      expect(requests).toHaveLength(count);
    } finally {
      release();
      await createAssistantHostHandle(host).close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(directory, { recursive: true, force: true });
    }
  }, 60000,
);
