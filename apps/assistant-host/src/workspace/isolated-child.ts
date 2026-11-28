import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import type { AgentTaskWorkspaceBinding, JsonValue } from "@wanex/protocol";
import type {
  ExecutionCompletionResource,
  ResolveSessionTurnAgentContextRequest,
} from "@wanex/runtime/execution";
import { ToolRegistry, jsonToolResultContent } from "@wanex/runtime/tools";
import {
  WorkspaceRuntime,
  WorkspaceTransactionCleanupRequiredError,
  WorkspaceTransactionRecoveryRequiredError,
} from "@wanex/workspace";
import { WorkspaceReadTextTool } from "@wanex/workspace/tools/read";
import { WorkspaceReadImageTool } from "@wanex/workspace/tools/image";
import { WorkspaceApplyChangeSetTool } from "@wanex/workspace/tools/apply";
import { WorkspaceExecTool, ExactWorkspaceProgramPolicy } from "@wanex/workspace/tools";
import { WorkspaceTaskAttentionError, type WorkspaceTaskContext } from "@wanex/workspace/tasks";
import { openIsolatedTask } from "./isolated-changes/runtime.js";
import {
  loadAuthorizedWorkspaceTaskProfile,
  runWorkspaceTaskProfileStage,
  WorkspaceTaskProfileError,
} from "./isolated-changes/profile.js";
import {
  materializeWorkspaceTaskProfile,
  preflightWorkspaceTaskProfileMaterialization,
} from "./isolated-changes/materialize.js";
import type { WorkspaceToolFactoryOptions } from "./model.js";
import { readOnlyPolicy } from "./model.js";
import { scopedWorkspaceReadContext } from "./context.js";
import { workspaceInput } from "./input.js";
import { presentWorkspaceFiles, readDeliveredFile } from "./present-files.js";
import { searchDirectory, searchWorkspace, WORKSPACE_FIND, WORKSPACE_SEARCH } from "./search.js";
import { readWorkspaceDocument, WORKSPACE_DOCUMENT } from "./document.js";
import { unrestrictedCommandPolicy } from "./tools.js";

const TARGET_TOOLS = new Set([
  "workspace_read_text",
  "workspace_read_image",
  "workspace_present_files",
  "workspace_list_directory",
  WORKSPACE_FIND,
  WORKSPACE_SEARCH,
  WORKSPACE_DOCUMENT,
  "workspace_apply_changeset",
  "workspace_exec",
]);

/** One owned WorkspaceTaskRuntime invocation surrounds the existing model runner. */
export async function openChildWorkspace(
  options: WorkspaceToolFactoryOptions,
  binding: AgentTaskWorkspaceBinding,
  request: ResolveSessionTurnAgentContextRequest,
  admitted: ToolRegistry,
  programs: readonly string[],
) {
  if (request.phase !== "execution")
    throw new Error("Child workspace can only start during execution");
  const entry = options.generation.roots.find(
    (entry) => entry.root.id === binding.rootIdentity.rootId,
  );
  const root = entry?.root;
  if (
    !root ||
    binding.workspaceId !== `${options.generationKey}:${root.id}` ||
    binding.rootIdentity.hostId !== options.generation.hostId ||
    binding.rootIdentity.generationKey !== options.generationKey ||
    binding.rootIdentity.device !== root.device ||
    binding.rootIdentity.inode !== root.inode ||
    options.generation.permissions?.preset === "read_only" ||
    !["read", "write", "create", "remove"].every((effect) =>
      root.effects.includes(effect as (typeof root.effects)[number]),
    )
  )
    throw new Error("Child workspace root is unavailable");
  if (options.environment.capabilities.isolation.enforcement !== "os")
    throw new Error("Persistent child workspaces require OS isolation");
  const turn = await options.coreStore.getSessionTurn(request.turnId);
  if (
    !turn ||
    turn.sessionId !== request.sessionId ||
    turn.executionBinding.digest !== request.executionBinding.digest
  )
    throw new Error("Child workspace Turn is unavailable");
  const original = await options.workspaceStore.getWorkspaceTaskRun({ runId: binding.taskId });
  if (original)
    throw new Error(
      "Child workspace already executed; recovery cannot replay its model or effects",
    );
  const queue = await options.coreStore.readSessionTurnQueue({
    sessionId: request.sessionId,
    lookupTurnId: request.turnId,
  });
  const principalId = queue.lookup?.input.principalId;
  if (!principalId) throw new Error("Child input principal is unavailable");
  const isolated = await openIsolatedTask(options, root, principalId);
  let finish!: (outcome: string) => void;
  const finished = new Promise<string>((resolve) => {
    finish = resolve;
  });
  let ready!: (context: WorkspaceTaskContext) => void, rejectReady!: (reason: unknown) => void;
  const prepared = new Promise<WorkspaceTaskContext>((resolve, reject) => {
    ready = resolve;
    rejectReady = reject;
  });
  let completed = false;
  const run = isolated.tasks
    .runTask({
      id: binding.taskId,
      workspaceId: binding.workspaceId,
      principalId: principalId,
      strategy: "git_worktree",
      access: "writable",
      jobId: turn.jobId,
      agentId: request.sessionId,
      input: {
        kind: "agent_task_workspace",
        sessionId: request.sessionId,
        turnId: request.turnId,
        bindingDigest: request.executionBinding.digest,
      },
      signal: request.signal,
      handler: async (context) => {
        try {
          await options.assertAuthority();
          const profileScope = await options.environment.bind({
            scopeId: `${binding.taskId}:profile`,
            policy: readOnlyPolicy([root]),
            fileSystemRoots: [{ id: root.id, path: root.path }],
          });
          let profile;
          try {
            profile = await loadAuthorizedWorkspaceTaskProfile({
              taskOptions: options,
              root,
              fileSystem: profileScope.fileSystem,
            });
            await preflightWorkspaceTaskProfileMaterialization({
              profile: profile.profile,
              fileSystem: profileScope.fileSystem,
              sourceRoot: root.path,
              signal: request.signal,
            });
            await materializeWorkspaceTaskProfile({
              profile: profile.profile,
              fileSystem: isolated.fileSystem,
              sourceRoot: root.path,
              targetRoot: context.rootDir,
              signal: request.signal,
            });
          } finally {
            await profileScope.close();
          }
          await options.accessCoordinator.runMutation(request, async () => {
            await options.assertAuthority();
            await runWorkspaceTaskProfileStage({
              profile: profile.profile,
              phase: "prepare",
              taskOptions: options,
              rootDir: context.rootDir,
              process: context.executionScope.process,
              signal: request.signal,
            });
          });
          ready(context);
          const outcome = await finished;
          try {
            await options.assertAuthority();
            await options.accessCoordinator.assertMutation(request);
          } catch {
            throw new WorkspaceTaskAttentionError({
              message: "Child workspace authority is unavailable",
            });
          }
          if (outcome !== "succeeded") {
            if (
              outcome === "abandoned" ||
              outcome === "recovery_required" ||
              outcome === "suspended"
            )
              throw new WorkspaceTaskAttentionError({
                message: "Child execution requires recovery",
              });
            throw new Error(`Child execution ${outcome}`);
          }
          try {
            await options.accessCoordinator.runMutation(request, async () => {
              await options.assertAuthority();
              await runWorkspaceTaskProfileStage({
                profile: profile.profile,
                phase: "verify",
                taskOptions: options,
                rootDir: context.rootDir,
                process: context.executionScope.process,
                signal: request.signal,
              });
            });
          } catch (error) {
            // TaskRuntime's execution guard still proves process cleanup before
            // collecting known partial work after cancellation.
            if (request.signal?.aborted) throw error;
            if (
              !(
                error instanceof WorkspaceTaskProfileError &&
                error.code === "profile_command_failed" &&
                error.cleanupProven
              )
            )
              throw new WorkspaceTaskAttentionError({
                message: "Child verification requires recovery",
              });
            throw error;
          }
          return { summary: "Delegated workspace changes" };
        } catch (error) {
          rejectReady(error);
          throw error;
        }
      },
    })
    .then(
      (receipt) => {
        rejectReady(new Error(receipt.error?.message ?? "Child workspace did not start"));
        return receipt;
      },
      (error) => {
        rejectReady(error);
        throw error;
      },
    );
  // This owner consumes the entire promise, even if preparation or later composition fails.
  let context: WorkspaceTaskContext;
  try {
    context = await prepared;
  } catch (error) {
    finish("failed");
    try {
      await run;
    } finally {
      await isolated.close();
    }
    throw error;
  }
  let completion: ReturnType<ExecutionCompletionResource["complete"]> | undefined;
  const executionResource: ExecutionCompletionResource = {
    complete({ outcome }) {
      completion ??= (async () => {
        completed = true;
        finish(outcome);
        try {
          const receipt = await run;
          const snapshot = await options.workspaceStore.getWorkspaceTaskRun({
            runId: binding.taskId,
          });
          if (snapshot?.run.state !== "released")
            throw new Error("Child workspace requires recovery");
          if (receipt.status !== "succeeded" && outcome === "succeeded" && !request.signal?.aborted)
            return { outcome: "failed" as const };
        } finally {
          await isolated.close();
        }
      })();
      return completion;
    },
  };
  try {
    const worktreeEntry = {
      root: { ...root, path: context.rootDir },
      instructions: {
        ...entry!.instructions,
        sources: entry!.instructions.sources.map((source) => ({
          ...source,
          path: resolve(context.rootDir, relative(root.path, source.path)),
        })),
      },
      skills: {
        ...entry!.skills,
        sources: entry!.skills.sources.map((source) => ({
          ...source,
          path: resolve(context.rootDir, relative(root.path, source.path)),
          directory: resolve(context.rootDir, relative(root.path, source.directory)),
        })),
      },
    };
    const scopeId = binding.taskId;
    const runtime = new WorkspaceRuntime({
      storage: options.workspaceStore,
      rootDir: context.rootDir,
      serviceBin: options.serviceBin,
      executionScope: context.executionScope,
      workspaceId: `isolated:${binding.taskId}`,
      principalId: principalId,
    });
    const read = new WorkspaceReadTextTool({
      scopeId,
      rootDir: context.rootDir,
      fileSystem: context.executionScope.fileSystem,
      maxFileBytes: 4 * 1024 * 1024,
      maxOutputBytes: 65536,
    });
    const image = new WorkspaceReadImageTool({
      scopeId,
      rootDir: context.rootDir,
      fileSystem: context.executionScope.fileSystem,
    });
    const edit = new WorkspaceApplyChangeSetTool({ scopeId, runtime });
    const commandPolicy =
      options.generation.permissions?.preset === "full_access"
        ? unrestrictedCommandPolicy
        : programs.length > 0
          ? new ExactWorkspaceProgramPolicy(
              Object.fromEntries(programs.map((program) => [program, program])),
            )
          : undefined;
    const command =
      admitted.get("workspace_exec") !== undefined && commandPolicy !== undefined
        ? new WorkspaceExecTool({
            scopeId,
            rootDir: context.rootDir,
            fileSystem: context.executionScope.fileSystem,
            executionProcess: context.executionScope.process,
            programPolicy: commandPolicy,
          })
        : undefined;
    const tools = new ToolRegistry();
    for (const descriptor of admitted.list()) {
      if (!TARGET_TOOLS.has(descriptor.name) || descriptor.executionTarget !== "workspace")
        continue;
      if (descriptor.name === "workspace_exec" && command === undefined) continue;
      const source = admitted.get(descriptor.name)!;
      tools.register({
        ...source,
        async invoke(invocation) {
          if (completed || context.signal?.aborted) throw new Error("Child workspace is closed");
          return await options.accessCoordinator.runTool(
            options.generation,
            source,
            invocation,
            async () => {
              await options.assertAuthority();
              if (source.name === "workspace_exec" || source.name === "workspace_apply_changeset")
                await options.accessCoordinator.assertMutation(invocation);
              const input = workspaceInput(invocation.input);
              const target = (value: Record<string, JsonValue>) => {
                if (
                  value.grantId !== undefined ||
                  (value.rootId !== undefined && value.rootId !== root.id)
                )
                  throw new Error("Child tool is outside its selected workspace");
                if (typeof value.path === "string") assertChildPath(value.path);
                const { rootId: _rootId, grantId: _grantId, ...relative } = value;
                return relative;
              };
              let result: import("@wanex/runtime/tools").ToolExecutionResult;
              if (source.name === "workspace_apply_changeset") {
                if (!Array.isArray(input.changes)) throw new Error("Missing child changes");
                const changes = input.changes.map((change) => target(workspaceInput(change)));
                for (const change of changes) {
                  const effect =
                    change.kind === "create"
                      ? "create"
                      : change.kind === "delete"
                        ? "remove"
                        : "write";
                  if (!root.effects.includes(effect))
                    throw new Error("Child change exceeds admitted root effects");
                }
                try {
                  result = await edit.invoke({ ...invocation, input: { ...input, changes } });
                } catch (error) {
                  if (
                    error instanceof WorkspaceTransactionCleanupRequiredError ||
                    error instanceof WorkspaceTransactionRecoveryRequiredError
                  )
                    throw new WorkspaceTaskAttentionError({
                      message: "Child edit requires recovery",
                    });
                  throw error;
                }
              } else if (source.name === "workspace_present_files") {
                result = await presentWorkspaceFiles(invocation, async value => {
                  const relative = target(value);
                  if (typeof relative.path !== "string") throw new Error("Missing file path");
                  const canonical = await context.executionScope.fileSystem.canonicalize(resolve(context.rootDir, relative.path));
                  return { canonical, file: await readDeliveredFile(context.executionScope.fileSystem, canonical, relative.expectedSha256) };
                }, options.assertAuthority);
              } else if (source.name === WORKSPACE_FIND || source.name === WORKSPACE_SEARCH) {
                const value = target(input);
                const fs = context.executionScope.fileSystem;
                const directory = await fs.canonicalize(resolve(context.rootDir, searchDirectory(value)));
                const pathPrefix = relative(context.rootDir, directory).split(sep).join("/");
                searchDirectory({ path: pathPrefix });
                result = {
                  outcome: "succeeded",
                  toolCallId: invocation.toolCallId,
                  content: jsonToolResultContent(await searchWorkspace({
                    fs, directory, rootId: root.id, pathPrefix, name: source.name, input: value, signal: invocation.signal,
                  })),
                };
              } else if (source.name === WORKSPACE_DOCUMENT) {
                const value = target(input);
                if (typeof value.path !== "string") throw new Error("Missing document path");
                const fs = context.executionScope.fileSystem;
                const canonical = await fs.canonicalize(resolve(context.rootDir, value.path));
                assertChildPath(relative(context.rootDir, canonical).split(sep).join("/"));
                result = {
                  outcome: "succeeded",
                  toolCallId: invocation.toolCallId,
                  content: jsonToolResultContent(await readWorkspaceDocument(fs, canonical, value, invocation.signal)),
                };
              } else if (source.name === "workspace_list_directory") {
                const value = target(input),
                  path = value.path;
                if (typeof path !== "string") throw new Error("Missing directory path");
                const entries = (
                  await context.executionScope.fileSystem.list(
                    path === "." ? context.rootDir : `${context.rootDir}/${path}`,
                  )
                )
                  .filter((e) => e.name !== ".git")
                  .slice(0, 257);
                result = {
                  outcome: "succeeded" as const,
                  toolCallId: invocation.toolCallId,
                  content: jsonToolResultContent({
                    entries: entries.slice(0, 256).map(({ name, kind }) => ({ name, kind })),
                    truncated: entries.length > 256,
                  }),
                };
              } else {
                const value = target(input);
                if (source.name === "workspace_exec") {
                  if (command === undefined)
                    throw new Error("Child workspace command execution is unavailable");
                  if (value.cwd !== undefined && value.cwd !== ".") {
                    if (typeof value.cwd !== "string") throw new Error("Invalid command cwd");
                    assertChildPath(value.cwd);
                  }
                  result = await command.invoke({ ...invocation, input: value });
                } else {
                  result = await (source.name === "workspace_read_image" ? image : read).invoke({
                    ...invocation,
                    input: value,
                  });
                  if (source.name === "workspace_read_text" && result.outcome === "succeeded") {
                    const path = await context.executionScope.fileSystem.canonicalize(
                      resolve(context.rootDir, String(value.path)),
                    );
                    const scoped = await scopedWorkspaceReadContext(
                      worktreeEntry,
                      dirname(path),
                      context.executionScope.fileSystem,
                    );
                    result = {
                      ...result,
                      content: [...result.content, ...jsonToolResultContent(scoped)],
                    };
                  }
                }
              }
              await options.assertAuthority();
              return result;
            },
          );
        },
      });
    }
    return { tools, executionResource };
  } catch (error) {
    await executionResource.complete({ outcome: "failed" });
    throw error;
  }
}

function assertChildPath(path: string) {
  if (
    isAbsolute(path) ||
    path.includes("\\") ||
    path
      .split("/")
      .some((part) => part === ".." || /^\.git(?:[ .:]|$)/iu.test(part) || /^git~1$/iu.test(part))
  )
    throw new Error("Child path is outside its workspace or targets Git control data");
}
