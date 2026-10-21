import type { JsonValue } from "@wanex/protocol"
import { createToolRuntimeBinding, jsonToolResultContent, type ToolDefinition } from "@wanex/runtime/tools"
import { WorkspaceRuntime, WorkspaceTransactionCleanupRequiredError, WorkspaceTransactionRecoveryRequiredError } from "@wanex/workspace"
import { WorkspaceTaskAttentionError } from "@wanex/workspace/tasks"
import { parseChangeSet, WORKSPACE_CHANGESET_INPUT_SCHEMA } from "@wanex/workspace/tools/apply"
import { readOnlyPolicy, type WorkspaceToolFactoryOptions } from "../model.js"
import { workspaceInput, requiredWorkspaceString } from "../input.js"
import { digest } from "../store.js"
import { openIsolatedTask } from "./runtime.js"
import {
  loadAuthorizedWorkspaceTaskProfile,
  runWorkspaceTaskProfileStage,
  WorkspaceTaskProfileError,
  type WorkspaceTaskProfileErrorCode,
  type WorkspaceTaskProfileStage
} from "./profile.js"

export function createIsolatedChangeTools(options: WorkspaceToolFactoryOptions): readonly ToolDefinition[] {
  if (
    options.generation.worktreeDirectory === undefined ||
    !options.generation.roots.some(({ root }) =>
      root.effects.some((effect) => effect !== "read")
    )
  ) return []
  return [{
    name: "workspace_prepare_isolated_changes",
    description: "Prepare bounded text changes in an explicitly requested Git worktree. Never edits the original directory. Returns a proposal reference for separate review and application; unavailable Git never falls back to direct editing.",
    inputSchema: {
      ...WORKSPACE_CHANGESET_INPUT_SCHEMA,
      properties: { ...WORKSPACE_CHANGESET_INPUT_SCHEMA.properties, rootId: { type: "string", minLength: 1, maxLength: 128 } },
      required: ["rootId", "changes"]
    },
    runtimeBinding: createToolRuntimeBinding({ implementationId: "wanex.assistant.workspace.prepare-isolated-changes", implementationRevision: "1", configuration: { generationKey: options.generationKey } }),
    risk: "mutating", idempotent: false, concurrency: "exclusive", resultMode: "immediate",
    annotations: { destructiveHint: false, openWorldHint: false },
    async invoke(invocation) {
      await options.assertAuthority()
      if (invocation.signal?.aborted) throw new Error("workspace operation cancelled")
      const input = workspaceInput(invocation.input)
      if (Object.keys(input).some((key) => !["rootId", "title", "changes"].includes(key))) throw new Error("unsupported isolated change field")
      const rootId = requiredWorkspaceString(input, "rootId")
      const root = options.generation.roots.find((entry) => entry.root.id === rootId)?.root
      if (root === undefined) throw new Error("workspace root is not authorized")
      const changeSet = parseChangeSet(input)
      for (const change of changeSet.changes) {
        const segments = change.path.replaceAll("\\", "/").split("/")
        if (segments.some((segment) => {
          const name = segment.split(":")[0]!.replace(/[ .]+$/gu, "").toLowerCase()
          return name === ".git" || name === "git~1"
        })) throw new Error("isolated changes cannot modify Git control paths")
        const effect = change.kind === "create" ? "create" : change.kind === "delete" ? "remove" : "write"
        if (!root.effects.includes(effect)) throw new Error(`workspace root does not allow ${change.kind}`)
      }
      const taskId = `wtsk_${digest([options.generationKey, rootId, invocation.principalId, invocation.sessionId, invocation.turnId, invocation.toolCallId, input])}`
      const profileScope = await options.environment.bind({
        scopeId: `${options.generationKey.replace(/[^A-Za-z0-9_.:-]/gu, "_")}:profile:${root.id}:${invocation.idempotencyKey}`,
        policy: readOnlyPolicy([root]),
        fileSystemRoots: [{ id: root.id, path: root.path }]
      })
      let loadedProfile
      try {
        loadedProfile = await loadAuthorizedWorkspaceTaskProfile({
          taskOptions: options,
          rootId: root.id,
          rootDir: root.path,
          fileSystem: profileScope.fileSystem
        })
      } catch (error) {
        const code = error instanceof WorkspaceTaskProfileError ? error.code : "isolated_change_unavailable"
        return { outcome: "failed", toolCallId: invocation.toolCallId, content: jsonToolResultContent({ rootId, taskId, code }) }
      } finally {
        await profileScope.close()
      }
      let task: Awaited<ReturnType<typeof openIsolatedTask>> | undefined
      let preparationStage: WorkspaceTaskProfileStage = { status: "not_configured", commandCount: 0, optionalFailures: 0 }
      let verificationStage: WorkspaceTaskProfileStage = { status: "not_configured", commandCount: 0, optionalFailures: 0 }
      let profileFailureCode: WorkspaceTaskProfileErrorCode | undefined
      try {
        task = await openIsolatedTask(options, root, invocation.principalId)
        const previous = await options.workspaceStore.getWorkspaceTaskRun({ runId: taskId })
        if (previous !== null && previous.run.state !== "attention" && previous.run.state !== "released" &&
            (previous.activeAttempt?.leaseExpiresAt ?? Infinity) <= Date.now()) {
          await task.tasks.recoverTask({ runId: taskId })
        }
        const receipt = await task.tasks.runTask({
          id: taskId, strategy: "git_worktree", access: "writable", input,
          ...(invocation.signal === undefined ? {} : { signal: invocation.signal }),
          handler: async (context) => {
            await options.assertAuthority()
            try {
              preparationStage = await runWorkspaceTaskProfileStage({
                profile: loadedProfile.profile,
                phase: "prepare",
                taskOptions: options,
                rootDir: context.rootDir,
                process: context.executionScope.process,
                ...(context.signal === undefined ? {} : { signal: context.signal })
              })
            } catch (error) {
              preparationStage = failedProfileStage(loadedProfile.profile, "prepare", error, context.signal?.aborted === true)
              profileFailureCode = profileErrorCode(error)
              if (context.signal?.aborted === true || isAbortError(error)) throw error
              throw profileAttention(error)
            }
            const runtime = new WorkspaceRuntime({
              storage: options.workspaceStore, rootDir: context.rootDir, serviceBin: options.serviceBin,
              executionScope: context.executionScope, workspaceId: `isolated:${digest(taskId)}`, principalId: invocation.principalId
            })
            const applied = await runtime.applyChangeSet({
              changeSet: { ...changeSet, id: `wcs_isolated_${digest(taskId)}` },
              mutation: { sourceKind: "tool", sourceId: taskId, idempotencyKey: taskId, ownerId: invocation.principalId },
              ...(context.signal === undefined ? {} : { signal: context.signal })
            }).catch((error: unknown) => {
              if (error instanceof WorkspaceTransactionCleanupRequiredError || error instanceof WorkspaceTransactionRecoveryRequiredError) {
                throw new WorkspaceTaskAttentionError({ message: "isolated transaction requires recovery", details: { transactionId: error.transactionId } })
              }
              throw error
            })
            if (applied.receipt.status === "conflicted") throw new Error("workspace text baseline conflict")
            try {
              verificationStage = await runWorkspaceTaskProfileStage({
                profile: loadedProfile.profile,
                phase: "verify",
                taskOptions: options,
                rootDir: context.rootDir,
                process: context.executionScope.process,
                ...(context.signal === undefined ? {} : { signal: context.signal })
              })
            } catch (error) {
              verificationStage = failedProfileStage(loadedProfile.profile, "verify", error, context.signal?.aborted === true)
              profileFailureCode = profileErrorCode(error)
              if (context.signal?.aborted === true || isAbortError(error)) throw error
              throw profileAttention(error)
            }
            try { await options.assertAuthority() }
            catch { throw new WorkspaceTaskAttentionError({ message: "workspace authority changed during isolated preparation" }) }
            return { ...(changeSet.title === undefined ? {} : { summary: changeSet.title }) }
          }
        })
        const snapshot = await options.workspaceStore.getWorkspaceTaskRun({ runId: taskId })
        const result: JsonValue = {
          rootId, taskId, status: receipt.status, state: snapshot?.run.state ?? "unknown",
          outcome: snapshot?.run.outcome ?? null,
          ...(loadedProfile.digest === undefined ? {} : { profileDigest: loadedProfile.digest }),
          proposalId: receipt.proposal?.id ?? null,
          changeSetId: receipt.changeSet?.id ?? null,
          profile: {
            preparation: profileStageJson(preparationStage),
            verification: profileStageJson(verificationStage)
          },
          ...(receipt.error === undefined ? {} : { code: profileFailureCode ?? "isolated_change_failed" })
        }
        return { outcome: receipt.status === "succeeded" ? "succeeded" : "failed", toolCallId: invocation.toolCallId, content: jsonToolResultContent(result) }
      } catch (error) {
        // Native diagnostics can contain Host-local paths. Keep them out of the remote tool result.
        const code = error instanceof WorkspaceTaskProfileError ? error.code : "isolated_change_unavailable"
        return { outcome: "failed", toolCallId: invocation.toolCallId, content: jsonToolResultContent({ rootId, taskId, code }) }
      } finally {
        try { await task?.close() }
        catch { throw new Error("workspace isolation scope cleanup failed") }
      }
    }
  }]
}

function failedProfileStage(
  profile: Awaited<ReturnType<typeof loadAuthorizedWorkspaceTaskProfile>>["profile"],
  phase: "prepare" | "verify",
  error: unknown,
  cancelled: boolean
): WorkspaceTaskProfileStage {
  const progress = error instanceof WorkspaceTaskProfileError ? error.progress : undefined
  const commandCount = progress?.commandCount ?? profile?.[phase]?.length ?? 0
  const failureCode = profileErrorCode(error)
  return {
    status: cancelled || isAbortError(error) ? "cancelled" : "failed",
    commandCount,
    optionalFailures: progress?.optionalFailures ?? 0,
    ...(failureCode === undefined ? {} : { failureCode })
  }
}

function profileErrorCode(error: unknown): WorkspaceTaskProfileErrorCode | undefined {
  return error instanceof WorkspaceTaskProfileError ? error.code : undefined
}

function profileStageJson(stage: WorkspaceTaskProfileStage): JsonValue {
  return {
    status: stage.status,
    commandCount: stage.commandCount,
    optionalFailures: stage.optionalFailures,
    ...(stage.failureCode === undefined ? {} : { failureCode: stage.failureCode })
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError"
}

function profileAttention(error: unknown): WorkspaceTaskAttentionError {
  if (error instanceof WorkspaceTaskProfileError) {
    return new WorkspaceTaskAttentionError({ message: error.message, details: { code: error.code } })
  }
  return new WorkspaceTaskAttentionError({ message: "workspace task profile failed" })
}
