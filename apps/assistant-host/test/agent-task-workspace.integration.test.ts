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

it.each([
  "delivery",
  ...(process.platform === "darwin"
    ? ([
        "success",
        "team",
        "team_conflict",
        "conflict",
        "held",
        "verify_failure",
        "cancel",
        "unsafe_collection",
        "escape",
        "revoked",
      ] as const)
    : []),
] as const)(
  "persistent child workspaces retain iterative state and real review: %s",
  async (mode) => {
    const directory = await mkdtemp(join(tmpdir(), "wanex-child-proposal-"));
    const project = join(directory, "project");
    await mkdir(join(project, ".wanex"), { recursive: true });
    await writeFile(join(project, "note.txt"), "BEFORE\n");
    await writeFile(join(project, ".gitignore"), ".verification-started\n.allow-verification\n");
    await writeFile(join(project, "AGENTS.md"), "Keep changes limited to the assigned note.\n");
    const verify =
      "const fs=require('node:fs');if(fs.readFileSync('note.txt','utf8')!=='AFTER\\n')process.exit(1);" +
      (mode === "held" || mode === "cancel"
        ? "fs.writeFileSync('.verification-started','');const timer=setInterval(()=>{if(fs.existsSync('.allow-verification')){clearInterval(timer);fs.unlinkSync('.verification-started');fs.unlinkSync('.allow-verification');}},20);"
        : mode === "verify_failure"
          ? "process.exit(9)"
          : "");
    await writeFile(
      join(project, ".wanex/task-profile.json"),
      JSON.stringify({ version: 1, verify: [{ program: "node", args: ["-e", verify] }] }),
    );
    for (const args of [
      ["init"],
      ["config", "user.name", "Wanex Test"],
      ["config", "user.email", "test@wanex.local"],
      ["add", "."],
      ["commit", "-m", "initial"],
    ])
      await promisify(execFile)("git", ["-C", project, ...args]);
    const requests: any[] = [];
    const check =
      "const fs=require('node:fs');if(fs.readFileSync('note.txt','utf8')!=='AFTER\\n')process.exit(1);" +
      "for(const path of ['.git'," +
      JSON.stringify(join(project, "note.txt")) +
      "]){try{fs.writeFileSync(path,'BAD');throw new Error('sandbox allowed forbidden write')}catch(e){if(!['EACCES','EPERM'].includes(e.code))throw e}}console.log('CHECK_AFTER')";
    const command =
      mode === "unsafe_collection"
        ? check + ";fs.symlinkSync('note.txt','unsafe-link')"
        : mode === "escape"
          ? check + ";console.error('FIXTURE_COMMAND_FAILURE');process.exit(7)"
          : check;
    const escapeInputs = [
      { path: join(project, "note.txt") },
      { path: "../project/note.txt" },
      { rootId: "foreign", path: "note.txt" },
      { grantId: "foreign", path: "note.txt" },
      { rootId: "project", path: ".git" },
    ];
    let blocked = false;
    let resume!: () => void;
    const paused = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const server = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString());
      requests.push(body);
      const child = body.messages.some(
        (message: any) =>
          message.role === "user" &&
          JSON.stringify(message.content).includes(
            "Complete only this delegated isolated workspace task",
          ),
      );
      const calls = body.messages
        .flatMap((message: any) => message.tool_calls ?? [])
        .map((call: any) => call.function.name);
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
      if (response.destroyed) return;
      const edits = calls.filter((name: string) => name === "workspace_apply_changeset").length;
      const reads = calls.filter((name: string) => name === "workspace_read_text").length;
      if (child && mode === "revoked" && reads === 1 && edits === 0) {
        blocked = true;
        await paused;
      }
      const delta =
        child && mode === "escape" && calls.length === 0
          ? {
              role: "assistant",
              tool_calls: [...[...escapeInputs, { rootId: "project", path: "note.txt" }].map(
                (input, index) => ({
                  index,
                  id: `escape-${index}`,
                  type: "function",
                  function: { name: "workspace_read_text", arguments: JSON.stringify(input) },
                }),
              ), { index: escapeInputs.length + 1, id: "escape-delivery", type: "function", function: { name: "workspace_present_files", arguments: JSON.stringify({ files: [{ rootId: "project", path: join(project, "note.txt") }] }) } }],
            }
          : child
            ? reads === (mode === "escape" ? escapeInputs.length : 0)
              ? call("workspace_read_text", { rootId: "project", path: "note.txt" })
              : edits === 0
                ? call("workspace_apply_changeset", {
                    changes: [
                      {
                        rootId: "project",
                        path: "note.txt",
                        kind: "update",
                        baseText: "BEFORE\n",
                        targetText: "INTERMEDIATE\n",
                      },
                    ],
                  })
                : reads === (mode === "escape" ? escapeInputs.length + 1 : 1)
                  ? call("workspace_read_text", { rootId: "project", path: "note.txt" })
                  : edits === 1
                    ? call("workspace_apply_changeset", {
                        changes: [
                          {
                            rootId: "project",
                            path: "note.txt",
                            kind: "update",
                            baseText: "INTERMEDIATE\n",
                            targetText: "AFTER\n",
                          },
                        ],
                      })
                    : !calls.includes(mode === "delivery" ? "workspace_present_files" : "workspace_exec")
                      ? mode === "delivery" ? call("workspace_present_files", { files: [{ rootId: "project", path: "note.txt" }] }) : call("workspace_exec", {
                          rootId: "project",
                          program: "node",
                          args: ["-e", command],
                        })
                      : {
                          role: "assistant",
                          content: "Prepared iterative work; original unchanged.",
                        }
            : calls.includes("agent_delegate")
              ? { role: "assistant", content: "Review the child proposal before applying it." }
              : call("agent_delegate", {
                  tasks: [
                    {
                      name: "Update note",
                      task: "Read/edit/read/edit the note",
                      access: "isolated_workspace",
                      rootId: "project",
                      context: "Do not edit the original directory.",
                    },
                  ],
                });
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(
        `data: ${JSON.stringify({ choices: [{ delta, finish_reason: "tool_calls" in delta ? "tool_calls" : "stop" }] })}\n\ndata: [DONE]\n\n`,
      );
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("missing provider");
    const options = {
      storage: {
        kind: "store-dir" as const,
        storeDir: join(directory, "store"),
        mode: "persistent" as const,
      },
      serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service"),
      workspace: {
        hostId: "proposals",
        ...(process.platform === "darwin" ? { executionEnvironment: "macos-seatbelt" as const } : {}),
        commandPrograms: ["node"],
        initialRoots: [
          { id: "project", path: project, effects: ["read", "write", "create", "remove"] as const },
        ],
        taskProfilePolicy: { allowedPrograms: new Set(["node"]), authorize: async () => true },
      },
      secretResolver: new SecretResolver([
        new EnvSecretProvider({ WANEX_PROPOSAL_TEST: "fixture-only" }),
      ]),
      modelEndpoint: {
        id: "proposal-endpoint",
        connection: {
          id: "proposal-connection",
          providerId: "openai-compatible",
          baseUrl: `http://127.0.0.1:${address.port}/v1`,
          secretRef: "env://WANEX_PROPOSAL_TEST",
        },
        protocol: { id: "openai-chat-completions" },
        model: {
          id: "proposal-fixture",
          operations: ["conversation"],
          inputModalities: ["text"],
          outputModalities: ["text"],
          features: ["tool_calling"],
          catalog: { source: "custom", catalogId: "proposal-fixture", revision: "1" },
        },
      },
    } as const;
    let host = await startWorkspaceAssistantHostInternal(options);
    try {
      let parentSessionId = "parent";
      let groupId: string | undefined;
      if (mode === "team" || mode === "team_conflict") {
        for (const id of ["writer", "reviewer"])
          await host.shell.assistants.save({
            id: `asst_${id}`,
            expectedRevision: null,
            archived: false,
            definition: {
              name: id,
              description: "",
              identity: "frozen-team-identity",
              workingRules: "Keep changes limited to assigned work",
              access: "workspace",
            },
          });
        const group = await host.shell.teamConversations.createConversation({
          mode: "discussion",
          title: "Child proposals",
          members: [
            { assistantId: "asst_writer", expectedRevision: 1 },
            { assistantId: "asst_reviewer", expectedRevision: 1 },
          ],
          idempotencyKey: "group",
        });
        groupId = group.conversationId;
        const page = await host.shell.teamConversations.readConversation({
          conversationId: groupId,
        });
        if (page.kind !== "assistant.team-conversation.found") throw new Error("missing group");
        parentSessionId = page.page.participants.find(
          (m) => m.assistant?.id === "asst_writer",
        )!.sessionId!;
      } else await host.runtime.storage.createSession({ id: parentSessionId, kind: "agent" });
      await host.workspace!.port.setContext({
        sessionId: parentSessionId,
        expectedRevision: null,
        context: { rootIds: ["project"], cwd: project },
      });
      if (groupId !== undefined) {
        const page = await host.shell.teamConversations.readConversation({
          conversationId: groupId,
        });
        if (page.kind !== "assistant.team-conversation.found") throw new Error("missing group");
        await host.shell.teamConversations.submitRound({
          conversationId: groupId,
          targetParticipantIds: [
            page.page.participants.find((m) => m.sessionId === parentSessionId)!.participantId,
          ],
          text: "private-parent-928; prepare a change",
          idempotencyKey: "round",
        });
      } else {
        const submitted = await host.shell.submitConversationOperation({
          sessionId: parentSessionId,
          text: "private-parent-928; prepare a change",
        });
        if (submitted.kind !== "assistant.conversation-operation.found")
          throw new Error(JSON.stringify(submitted));
      }
      if (mode === "revoked") {
        await expect.poll(() => blocked, { timeout: 15000 }).toBe(true);
        await host.workspace!.folders.configurePermissions!({
          sessionId: parentSessionId,
          hostId: "proposals",
          expectedRevision: null,
          preset: "read_only",
        });
        resume();
      }
      if (mode === "held" || mode === "cancel") {
        let worktree = "";
        await expect
          .poll(
            async () => {
              const listing = (
                await promisify(execFile)("git", ["-C", project, "worktree", "list", "--porcelain"])
              ).stdout;
              worktree =
                listing
                  .split("\n")
                  .filter((line) => line.startsWith("worktree "))
                  .at(1)
                  ?.slice(9) ?? "";
              return worktree
                ? readFile(join(worktree, ".verification-started"), "utf8").then(
                    () => true,
                    () => false,
                  )
                : false;
            },
            { timeout: 15000 },
          )
          .toBe(true);
        const parent = (
          await host.runtime.storage.listSessionTurns({ sessionId: parentSessionId })
        )[0]!;
        const child = (await host.runtime.storage.listSessions({})).find(
          (session) => session.scope?.kind === "agent_task",
        )!;
        expect(parent.state).toBe("waiting");
        expect(
          (await host.runtime.storage.listSessionTurns({ sessionId: child.id }))[0]?.state,
        ).toBe("running");
        expect(
          (await host.runtime.storage.listToolExecutions({ sessionId: parentSessionId }))[0]?.state,
        ).toBe("waiting");
        expect(await readFile(join(project, "note.txt"), "utf8")).toBe("BEFORE\n");
        if (mode === "cancel") {
          await host.runtime.storage.requestSessionTurnCancel({
            sessionId: parentSessionId,
            turnId: parent.id,
            inputId: parent.primaryInputId,
            jobId: parent.jobId,
            reason: "cancel while verification is active",
          });
        } else await writeFile(join(worktree, ".allow-verification"), "");
      }
      await expect
        .poll(
          async () =>
            (await host.runtime.storage.listSessionTurns({ sessionId: parentSessionId }))[0]?.state,
          { timeout: 30000 },
        )
        .not.toMatch(/queued|running|waiting|cancel_requested/);
      const parent = (
        await host.runtime.storage.listSessionTurns({ sessionId: parentSessionId })
      )[0]!;
      const children = (await host.runtime.storage.listSessions({})).filter(
        (session) => session.scope?.kind === "agent_task",
      );
      const workspace = createWorkspaceStore(host.runtime.transport);
      expect(await readFile(join(project, "note.txt"), "utf8")).toBe("BEFORE\n");
      expect(parent.state, JSON.stringify(parent.error)).toBe(
        mode === "cancel" ? "cancelled" : "succeeded",
      );
      expect(children).toHaveLength(1);
      const childSession = children[0]!;
      const executions = await host.runtime.storage.listToolExecutions({
        sessionId: childSession.id,
      });
      if (mode === "revoked") {
        expect(executions.filter((e) => e.toolName === "workspace_apply_changeset")).toMatchObject([
          { state: "denied" },
          { state: "denied" },
        ]);
        expect(executions.find((e) => e.toolName === "workspace_exec")?.state).toBe("failed");
        expect((await workspace.listWorkspaceTaskRuns({}))[0]?.run.state).toBe("attention");
        expect(
          (await host.runtime.storage.listSessionTurns({ sessionId: childSession.id }))[0]?.state,
        ).toBe("recovery_required");
        return;
      }
      expect(
        executions.filter((e) => e.toolName === "workspace_apply_changeset"),
        JSON.stringify({ executions: executions.map(e => ({ toolName: e.toolName, state: e.state, error: e.error })), turns: (await host.runtime.storage.listSessionTurns({ sessionId: childSession.id })).map(turn => ({ state: turn.state, error: turn.error })) }),
      ).toMatchObject([{ state: "succeeded" }, { state: "succeeded" }]);
      const allReads = executions.filter((e) => e.toolName === "workspace_read_text");
      if (mode === "escape")
        expect(allReads.slice(0, escapeInputs.length)).toMatchObject(
          escapeInputs.map(() => ({ state: "failed" })),
        );
      const reads = mode === "escape" ? allReads.slice(escapeInputs.length) : allReads;
      expect(reads).toHaveLength(2);
      expect(JSON.stringify(reads[0]?.content)).toContain("BEFORE");
      expect(JSON.stringify(reads[1]?.content)).toContain("INTERMEDIATE");
      expect(JSON.stringify(reads[0]?.content)).toContain(
        "Keep changes limited to the assigned note.",
      );
      if (mode === "delivery") {
        const presented = executions.find(e => e.toolName === "workspace_present_files")!;
        expect(presented.state, JSON.stringify(presented.error)).toBe("succeeded");
        const resource = presented.content?.find(part => part.type === "resource");
        if (!resource || resource.type !== "resource") throw new Error("Child delivery is missing");
        const bytes = await host.runtime.storage.readResourceContent({ resourceId: resource.resourceId, expectedSha256: resource.sha256, offset: 0, limit: 1024 });
        expect(new TextDecoder().decode(bytes!.content)).toBe("AFTER\n");
        expect(await readFile(join(project, "note.txt"), "utf8")).toBe("BEFORE\n");
      } else {
        expect(
          executions.filter((e) => e.toolName === "workspace_exec"),
          JSON.stringify(executions.find((e) => e.toolName === "workspace_exec")?.content),
        ).toMatchObject([{ state: mode === "escape" ? "failed" : "succeeded" }]);
        expect(
          JSON.stringify(executions.find((e) => e.toolName === "workspace_exec")?.content),
        ).toContain(mode === "escape" ? "FIXTURE_COMMAND_FAILURE" : "CHECK_AFTER");
      }
      if (mode === "escape") expect(executions.filter(e => e.toolName === "workspace_present_files")).toMatchObject([{ state: "failed" }]);
      const runs = await workspace.listWorkspaceTaskRuns({});
      expect(runs).toHaveLength(1);
      if (mode === "unsafe_collection") {
        expect(runs[0]?.run.state).toBe("attention");
        expect(runs[0]?.run.proposalId).toBeUndefined();
        expect(
          (await host.runtime.storage.listSessionTurns({ sessionId: childSession.id }))[0]?.state,
        ).toBe("recovery_required");
        expect(
          (
            await promisify(execFile)("git", ["-C", project, "worktree", "list", "--porcelain"])
          ).stdout.match(/^worktree /gm),
        ).toHaveLength(2);
        const count = requests.length;
        await createAssistantHostHandle(host).close();
        host = await startWorkspaceAssistantHostInternal(options);
        expect(
          (await createWorkspaceStore(host.runtime.transport).listWorkspaceTaskRuns({}))[0]?.run
            .state,
        ).toBe("attention");
        expect(requests).toHaveLength(count);
        return;
      }
      expect(runs[0]?.run).toMatchObject({
        state: "released",
        outcome: "proposed",
        jobId: (await host.runtime.storage.listSessionTurns({ sessionId: childSession.id }))[0]!
          .jobId,
      });
      if (mode === "verify_failure") {
        expect(runs[0]?.run.executionOutcome).toBe("failed");
        expect(
          (await host.runtime.storage.listSessionTurns({ sessionId: childSession.id }))[0]?.state,
        ).toBe("failed");
      }
      expect(
        (
          await promisify(execFile)("git", ["-C", project, "worktree", "list", "--porcelain"])
        ).stdout.match(/^worktree /gm),
      ).toHaveLength(1);
      expect(
        JSON.stringify(
          requests.filter((body) =>
            body.messages.some((m: any) =>
              JSON.stringify(m.content).includes(
                "Complete only this delegated isolated workspace task",
              ),
            ),
          ),
        ),
      ).not.toContain("private-parent-928");
      if (mode === "cancel")
        expect(
          (await host.runtime.storage.listSessionTurns({ sessionId: childSession.id }))[0]?.state,
        ).toBe("cancelled");
      const childRequests = requests.filter((body) =>
        body.messages.some((m: any) =>
          JSON.stringify(m.content).includes(
            "Complete only this delegated isolated workspace task",
          ),
        ),
      );
      expect(childRequests.length).toBe(6);
      for (const body of childRequests)
        expect(body.tools.map((tool: any) => tool.function.name)).not.toContain(
          "capability_request",
        );
      if (groupId !== undefined) {
        const group = await host.shell.teamConversations.readConversation({
          conversationId: groupId,
        });
        if (group.kind !== "assistant.team-conversation.found") throw new Error("missing group");
        expect(group.page.participants).toHaveLength(3);
        expect(JSON.stringify(group.page.messages)).not.toContain("Prepared iterative work");
        expect(
          group.page.work.find(
            (w) =>
              w.operation.kind === "assistant.conversation-operation.found" &&
              w.operation.operation.childTasks?.length === 1,
          ),
        ).toBeDefined();
      }
      const parentTool = (await host.runtime.storage.listToolExecutions({ turnId: parent.id }))[0]!;
      const query = {
        sessionId: parentSessionId,
        toolCalls: [
          {
            key: "parent-delegate",
            turnId: parent.id,
            sourceMessageId: parentTool.sourceMessageId,
            toolCallId: parentTool.toolCallId,
            toolName: "agent_delegate",
          },
        ],
      };
      const entries = await host.workspace!.review.listChanges(query);
      expect(entries).toHaveLength(1);
      const summary = entries[0]!.changes[0]!;
      expect(summary.status).toBe("proposed");
      async function assertHistoricalProposal() {
        const historical = await host.shell.readTrackedConversationOperation({
          sessionId: parentSessionId,
          turnId: parent.id,
        });
        if (historical.kind !== "assistant.conversation-operation.found")
          throw new Error("Missing exact historical operation");
        expect(
          historical.operation.transcript.rows.flatMap((row) => row.workspaceChanges ?? []),
        ).toContainEqual(summary);
      }
      if (groupId !== undefined) await assertHistoricalProposal();
      if (mode === "cancel" || mode === "verify_failure") {
        expect(runs[0]?.run.executionOutcome).toBe(mode === "cancel" ? "cancelled" : "failed");
        expect(summary.incomplete).toBe(true);
      }
      const reference = { sessionId: parentSessionId, changeRef: summary.changeRef };
      expect((await host.workspace!.review.readChange(reference)).files).toMatchObject([
        { path: "note.txt", before: { text: "BEFORE\n" }, after: { text: "AFTER\n" } },
      ]);
      await expect(
        host.workspace!.review.readChange({ ...reference, sessionId: "other-parent" }),
      ).rejects.toThrow();
      // The reference checksum is not authentication: a recomputed foreign handle still fails the durable ancestry check.
      const forged = JSON.parse(
        Buffer.from(summary.changeRef.slice(4).split(".")[0]!, "base64url").toString(),
      );
      forged.sessionId = "other-parent";
      const encoded = Buffer.from(JSON.stringify(forged)).toString("base64url");
      const check = createHash("sha256")
        .update(`other-parent\u0000${encoded}`)
        .digest("hex")
        .slice(0, 24);
      await expect(
        host.workspace!.review.readChange({
          sessionId: "other-parent",
          changeRef: `wcr_${encoded}.${check}`,
        }),
      ).rejects.toThrow();
      const count = requests.length;
      await createAssistantHostHandle(host).close();
      host = await startWorkspaceAssistantHostInternal(options);
      expect(await host.workspace!.review.listChanges(query)).toEqual(entries);
      if (groupId !== undefined) await assertHistoricalProposal();
      expect(requests).toHaveLength(count);
      await host.workspace!.review.decideChange({
        ...reference,
        decision: "approve",
        idempotencyKey: "approve-child",
      });
      if (mode === "conflict" || mode === "team_conflict")
        await writeFile(join(project, "note.txt"), "USER_EDIT\n");
      const applied = await host.workspace!.review.applyChange({
        ...reference,
        idempotencyKey: "apply-child",
      });
      if (mode === "conflict" || mode === "team_conflict") {
        expect(applied.outcome).toBe("conflicted");
        expect(applied.conflicts.length).toBeGreaterThan(0);
        expect(await readFile(join(project, "note.txt"), "utf8")).toBe("USER_EDIT\n");
      } else {
        expect(applied.outcome).toBe("applied");
        expect(await readFile(join(project, "note.txt"), "utf8")).toBe("AFTER\n");
        const undone = await host.workspace!.review.undoChange({
          ...reference,
          idempotencyKey: "undo-child",
        });
        expect(undone.outcome).toBe("applied");
        expect(undone.change.status).toBe("undone");
        expect((await host.workspace!.review.listChanges(query))[0]?.changes[0]?.status).toBe(
          "undone",
        );
        expect(await readFile(join(project, "note.txt"), "utf8")).toBe("BEFORE\n");
        await host.workspace!.folders.configurePermissions!({
          sessionId: parentSessionId,
          hostId: "proposals",
          expectedRevision: null,
          preset: "read_only",
        });
        expect((await host.workspace!.review.readChange(reference)).actions).toEqual([]);
        await expect(
          host.workspace!.review.reapplyChange({ ...reference, idempotencyKey: "revoked-reapply" }),
        ).rejects.toThrow();
      }
      expect(requests).toHaveLength(count);
    } finally {
      resume();
      await createAssistantHostHandle(host).close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(directory, { recursive: true, force: true });
    }
  },
  60000,
);
