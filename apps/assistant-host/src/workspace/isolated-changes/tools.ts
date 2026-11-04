import type { JsonValue } from "@wanex/protocol"
import { createToolRuntimeBinding, jsonToolResultContent, type ToolDefinition } from "@wanex/runtime/tools"
import { WorkspaceRuntime, WorkspaceTransactionCleanupRequiredError, WorkspaceTransactionRecoveryRequiredError } from "@wanex/workspace"
import { WorkspaceTaskAttentionError } from "@wanex/workspace/tasks"
import { parseChangeSet, WORKSPACE_CHANGESET_INPUT_SCHEMA } from "@wanex/workspace/tools/apply"
import { readOnlyPolicy, type WorkspaceToolFactoryOptions } from "../model.js"
import { workspaceInput, requiredWorkspaceString } from "../input.js"
import { digest } from "../store.js"
import { openIsolatedTask } from "./runtime.js"
import { isolatedChangeRuntimeBinding, isolatedChangeTaskId } from "./identity.js"
import {
  failedWorkspaceTaskMaterializationStage,
  failedWorkspaceTaskPreviewStage,
  loadAuthorizedWorkspaceTaskProfile,
  runWorkspaceTaskProfileStage,
  WorkspaceTaskProfileError,
  type WorkspaceTaskMaterializationStage,
  type WorkspaceTaskProfileErrorCode,
  type WorkspaceTaskPreviewStage,
  type WorkspaceTaskProfileStage
} from "./profile.js"
import {
  materializeWorkspaceTaskProfile,
  preflightWorkspaceTaskProfileMaterialization
} from "./materialize.js"
import {
  launchWorkspaceTaskPreview,
  type RunningWorkspacePreview
} from "./preview.js"

export function createIsolatedChangeTools(options: WorkspaceToolFactoryOptions): readonly ToolDefinition[] {
  const previews = options.previews
  if (
    previews === undefined ||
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
    runtimeBinding: isolatedChangeRuntimeBinding(options.generationKey),
    risk: "mutating", effectScope: "isolated", idempotent: false, concurrency: "exclusive", resultMode: "immediate",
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
      const taskId = isolatedChangeTaskId(options.generationKey, rootId, invocation)
      const profileScope = await options.environment.bind({
        scopeId: `${options.generationKey.replace(/[^A-Za-z0-9_.:-]/gu, "_")}:profile:${root.id}:${invocation.idempotencyKey}`,
        policy: profileSourcePolicy(root),
        fileSystemRoots: [{ id: root.id, path: root.path }]
      })
      let loadedProfile
      try {
        loadedProfile = await loadAuthorizedWorkspaceTaskProfile({
          taskOptions: options,
          root,
          fileSystem: profileScope.fileSystem
        })
        await preflightWorkspaceTaskProfileMaterialization({
          profile: loadedProfile.profile,
          fileSystem: profileScope.fileSystem,
          sourceRoot: root.path,
          ...(invocation.signal === undefined ? {} : { signal: invocation.signal })
        })
      } catch (error) {
        const code = error instanceof WorkspaceTaskProfileError ? error.code : "isolated_change_unavailable"
        return { outcome: "failed", toolCallId: invocation.toolCallId, content: jsonToolResultContent({ rootId, taskId, code }) }
      } finally {
        await profileScope.close()
      }
      let task: Awaited<ReturnType<typeof openIsolatedTask>> | undefined
      let materializationStage: WorkspaceTaskMaterializationStage = {
        status: "not_configured",
        configuredPaths: 0,
        matchedPaths: 0,
        materializedEntries: 0,
        copiedFiles: 0,
        reusedFiles: 0,
        skippedFiles: 0,
        bytes: 0
      }
      let preparationStage: WorkspaceTaskProfileStage = { status: "not_configured", commandCount: 0, optionalFailures: 0 }
      let verificationStage: WorkspaceTaskProfileStage = { status: "not_configured", commandCount: 0, optionalFailures: 0 }
      let previewStage: WorkspaceTaskPreviewStage = { status: "not_configured" }
      let profileFailureCode: WorkspaceTaskProfileErrorCode | undefined
      let runningPreview: RunningWorkspacePreview | undefined
      let taskHandedOff = false
      try {
        const isolatedTask = await openIsolatedTask(options, root, invocation.principalId)
        task = isolatedTask
        const previous = await options.workspaceStore.getWorkspaceTaskRun({ runId: taskId })
        if (previous !== null && previous.run.state !== "attention" && previous.run.state !== "released" &&
            (previous.activeAttempt?.leaseExpiresAt ?? Infinity) <= Date.now()) {
          await isolatedTask.tasks.recoverTask({ runId: taskId })
        }
        const receipt = await isolatedTask.tasks.runTask({
          id: taskId, strategy: "git_worktree", access: "writable", input,
          collectionPaths: changeSet.changes.map(({ path }) => path),
          ...(loadedProfile.profile?.preview?.provider === "web" ? { retainProposedTask: true } : {}),
          ...(invocation.signal === undefined ? {} : { signal: invocation.signal }),
          handler: async (context) => {
            await options.assertAuthority()
            try {
              const materialized = await materializeWorkspaceTaskProfile({
                profile: loadedProfile.profile,
                fileSystem: isolatedTask.fileSystem,
                sourceRoot: root.path,
                targetRoot: context.rootDir,
                ...(context.signal === undefined ? {} : { signal: context.signal })
              })
              materializationStage = materialized.stage
              assertNoMaterializationConflicts(materialized.paths, changeSet.changes.map(({ path }) => path), materializationStage)
            } catch (error) {
              materializationStage = failedWorkspaceTaskMaterializationStage(
                loadedProfile.profile,
                error,
                context.signal?.aborted === true
              )
              profileFailureCode = profileErrorCode(error)
              if (context.signal?.aborted === true || isAbortError(error)) throw error
              throw profileAttention(error)
            }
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
            const isolatedChangeSet = { ...changeSet, id: `wcs_isolated_${digest(taskId)}` }
            // Finish read-only content/attribute capture in Task preparation.
            // Once apply starts, cancellation settles its durable transaction.
            await runtime.prepareChangeSet({ changeSet: isolatedChangeSet })
            const applied = await runtime.applyChangeSet({
              changeSet: isolatedChangeSet,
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
              if (error instanceof WorkspaceTaskProfileError && error.code === "profile_command_failed" && error.cleanupProven) {
                try { await options.assertAuthority() }
                catch { throw new WorkspaceTaskAttentionError({ message: "workspace authority changed during isolated verification" }) }
                // A known test failure is reviewable partial work. The existing
                // Task owner collects it only after proving scope cleanup.
                throw error
              }
              throw profileAttention(error)
            }
            try {
              runningPreview = await launchWorkspaceTaskPreview({
                preview: loadedProfile.profile?.preview,
                environment: options.environment,
                rootDir: context.rootDir,
                ...(context.signal === undefined ? {} : { signal: context.signal })
              })
              previewStage = runningPreview === undefined ? { status: "not_configured" } : { status: "ready" }
            } catch (error) {
              previewStage = failedWorkspaceTaskPreviewStage(error, context.signal?.aborted === true)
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
        let preview: JsonValue = previewStageJson(previewStage)
        if (
          runningPreview !== undefined &&
          receipt.status === "succeeded" &&
          snapshot?.run.state === "proposed"
        ) {
          const registered = previews.register({
            id: `wprev_${digest(taskId)}`,
            url: runningPreview.url,
            process: runningPreview.process,
            scope: runningPreview.scope,
            task: isolatedTask,
            runId: taskId,
            sessionId: invocation.sessionId,
            principalId: invocation.principalId
          })
          runningPreview = undefined
          taskHandedOff = true
          preview = {
            status: "ready",
            id: registered.id,
            url: registered.url,
            expiresAt: registered.expiresAt
          }
        }
        const result: JsonValue = {
          rootId, taskId, status: receipt.status, state: snapshot?.run.state ?? "unknown",
          outcome: snapshot?.run.outcome ?? null,
          ...(loadedProfile.digest === undefined ? {} : { profileDigest: loadedProfile.digest }),
          proposalId: receipt.proposal?.id ?? null,
          changeSetId: receipt.changeSet?.id ?? null,
          profile: {
            materialization: materializationStageJson(materializationStage),
            preparation: profileStageJson(preparationStage),
            verification: profileStageJson(verificationStage)
          },
          preview,
          ...(receipt.error === undefined ? {} : { code: profileFailureCode ?? "isolated_change_failed" })
        }
        return { outcome: receipt.status === "succeeded" ? "succeeded" : "failed", toolCallId: invocation.toolCallId, content: jsonToolResultContent(result) }
      } catch (error) {
        // Native diagnostics can contain Host-local paths. Keep them out of the remote tool result.
        const code = error instanceof WorkspaceTaskProfileError ? error.code : "isolated_change_unavailable"
        return { outcome: "failed", toolCallId: invocation.toolCallId, content: jsonToolResultContent({ rootId, taskId, code }) }
      } finally {
        if (runningPreview !== undefined) {
          await runningPreview.process.terminate("cancelled").catch(() => {})
          await runningPreview.process.wait().catch(() => {})
          await runningPreview.scope.close().catch(() => {})
          if (task !== undefined) await task.tasks.releaseRetainedTask(taskId).catch(() => {})
        }
        try { if (!taskHandedOff) await task?.close() }
        catch { throw new Error("workspace isolation scope cleanup failed") }
      }
    }
  }, {
    name: "workspace_stop_preview",
    description: "Stop a Host-managed isolated preview and release its worktree.",
    inputSchema: {
      type: "object",
      properties: { previewId: { type: "string", minLength: 7, maxLength: 128 } },
      required: ["previewId"],
      additionalProperties: false
    },
    runtimeBinding: createToolRuntimeBinding({
      implementationId: "wanex.assistant.workspace.stop-preview",
      implementationRevision: "1",
      configuration: { generationKey: options.generationKey }
    }),
    risk: "mutating", idempotent: true, concurrency: "exclusive", resultMode: "immediate",
    annotations: { destructiveHint: false, openWorldHint: false },
    async invoke(invocation) {
      await options.assertAuthority()
      if (invocation.signal?.aborted) throw new Error("workspace operation cancelled")
      const input = workspaceInput(invocation.input)
      if (Object.keys(input).some((key) => key !== "previewId")) throw new Error("unsupported preview stop field")
      const previewId = requiredWorkspaceString(input, "previewId")
      const stopped = await previews.stop(previewId, {
        sessionId: invocation.sessionId,
        principalId: invocation.principalId
      })
      return {
        outcome: "succeeded",
        toolCallId: invocation.toolCallId,
        content: jsonToolResultContent({ previewId, stopped })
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

function materializationStageJson(stage: WorkspaceTaskMaterializationStage): JsonValue {
  return {
    status: stage.status,
    configuredPaths: stage.configuredPaths,
    matchedPaths: stage.matchedPaths,
    materializedEntries: stage.materializedEntries,
    copiedFiles: stage.copiedFiles,
    reusedFiles: stage.reusedFiles,
    skippedFiles: stage.skippedFiles,
    bytes: stage.bytes,
    ...(stage.failureCode === undefined ? {} : { failureCode: stage.failureCode })
  }
}

function previewStageJson(stage: WorkspaceTaskPreviewStage): JsonValue {
  return {
    status: stage.status,
    ...(stage.failureCode === undefined ? {} : { failureCode: stage.failureCode })
  }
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

function profileSourcePolicy(root: import("../model.js").RootIdentity) {
  const policy = readOnlyPolicy([root])
  return {
    ...policy,
    filesystem: {
      ...policy.filesystem,
      maxDirectoryEntries: 100_000
    }
  }
}

function assertNoMaterializationConflicts(
  materialized: readonly string[],
  changed: readonly string[],
  stage: WorkspaceTaskMaterializationStage
): void {
  if (changed.some((path) => materialized.some((materializedPath) =>
    path === materializedPath ||
    path.startsWith(`${materializedPath}/`) ||
    materializedPath.startsWith(`${path}/`)
  ))) {
    throw new WorkspaceTaskProfileError(
      "profile_materialization_unsafe",
      "isolated changes cannot modify a materialized project path",
      undefined,
      {
        configuredPaths: stage.configuredPaths,
        matchedPaths: stage.matchedPaths,
        materializedEntries: stage.materializedEntries,
        copiedFiles: stage.copiedFiles,
        reusedFiles: stage.reusedFiles,
        skippedFiles: stage.skippedFiles,
        bytes: stage.bytes
      }
    )
  }
}

function profileAttention(error: unknown): WorkspaceTaskAttentionError {
  if (error instanceof WorkspaceTaskProfileError) {
    return new WorkspaceTaskAttentionError({ message: error.message, details: { code: error.code } })
  }
  return new WorkspaceTaskAttentionError({ message: "workspace task profile failed" })
}
