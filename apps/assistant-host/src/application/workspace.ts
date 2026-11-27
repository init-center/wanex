import type { AssistantHost, StartAssistantHostOptions } from "../model.js"
import { resolve } from "node:path"
import { resolveLocalStore } from "@wanex/storage"
import { createWorkspaceStore } from "@wanex/storage/workspace"
import { createDelegationStore } from "@wanex/storage/delegation"
import { createWorkspaceController } from "../workspace/controller.js"
import { createIsolatedChangeTools } from "../workspace/isolated-changes/tools.js"
import { createWorkspaceMutationTools } from "../workspace/mutation-tools.js"
import { createHostDocumentExtractor } from "../resources/document-extractor.js"
import {
  createAssistantHostHandle,
  startAssistantHostInternal,
  type StartedAssistantHost,
} from "./assistant.js"

/** Trusted application composition for a Host that owns a Workspace. */
export async function startWorkspaceAssistantHost(
  options: StartAssistantHostOptions,
): Promise<AssistantHost> {
  return createAssistantHostHandle(await startWorkspaceAssistantHostInternal(options))
}

export async function startWorkspaceAssistantHostInternal(
  options: StartAssistantHostOptions,
): Promise<StartedAssistantHost> {
  if (options.workspace === undefined) {
    throw new Error("Workspace Assistant Host requires a configured workspace")
  }
  return await startAssistantHostInternal({
    ...options,
    documentExtractor: options.documentExtractor ?? createHostDocumentExtractor(),
    workspace: {
      ...defaultWorkspaceDirectories(options),
      ...options.workspace,
    },
  }, {
    create: async ({ runtime, workspace, serviceBin }) =>
      await createWorkspaceController(runtime.storage, workspace, {
        serviceBin,
        workspaceStore: createWorkspaceStore(runtime.transport),
        delegationStore: createDelegationStore(runtime.transport),
        ...(workspace.taskProfilePolicy === undefined ? {} : { taskProfilePolicy: workspace.taskProfilePolicy }),
        createMutationTools: (context) => [
          ...createWorkspaceMutationTools(context),
          ...(context.generation.roots.some(({ root }) =>
            root.effects.some((effect) => effect !== "read")
          )
            ? createIsolatedChangeTools(context)
            : []),
        ],
      }),
  })
}

function defaultWorkspaceDirectories(options: StartAssistantHostOptions): { worktreeDirectory?: string; taskDirectory?: string } {
  if (options.storage.kind === "injected") return {}
  const storeDir = options.storage.kind === "store-dir"
    ? options.storage.storeDir
    : resolveLocalStore(options.storage).storeDir
  return { worktreeDirectory: resolve(storeDir, "workspace-worktrees"), taskDirectory: resolve(storeDir, "workspace-tasks") }
}
