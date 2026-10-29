import { createStoredProjects } from "../assistants/projects.js";
import { createStoredAssistantMemory } from "../assistants/memory.js";
import { createStoredAssistantLibrary } from "../assistants/store.js";
import { teamContext, memberTools, prepareMemberAssistant } from "../team/context.js";
import {
  bootstrapWanexStorage,
  type BootstrappedWanexStorage,
  type WanexBootstrapStorageConfig,
} from "@wanex/runtime/bootstrap";
import {
  createShell,
  createSurfaceAdapter,
  type Shell,
  type SurfaceAdapter,
} from "@wanex/assistant";
import { OpenAIImagesAdapter } from "@wanex/runtime/media-generation/openai-images";
import {
  createMediaGenerationCapability,
  GeminiImageAdapter,
  OpenRouterImagesAdapter,
  VolcengineSeedreamAdapter,
} from "@wanex/runtime/media-generation";
import { wanexLocalCredentialPolicy } from "@wanex/local-credential-store";
import {
  NativeChildSupervisor,
  NativeExecutionEnvironment,
  type ExecutionEnvironment,
} from "@wanex/runtime/execution";
import { createTeamStore } from "@wanex/storage/team";
import {
  createTeamConversationExecutionHost,
  createTeamDeliveryAgentContextResolver,
  TeamConversationRuntime,
  type TeamConversationExecutionHost,
} from "@wanex/team/conversation";
import type {
  AssistantHostStorageConfig,
  AssistantHost,
  StartAssistantHostOptions,
} from "../model.js";
import { resolveLocalModelEndpoints, seedLocalModelEndpoints } from "../provider/endpoints.js";
import { composeLocalSecretStore } from "../provider/secrets.js";
import { createStorageStateStore } from "../state/storage.js";
import { createLocalAttachmentUploadPort } from "../resources/attachment.js";
import { createOperationDetailPort } from "../operation-details.js";
import { createOperationPresentationPort } from "../operation-presentation.js";
import {
  createResourceDeliveryAuthorizer,
  createResourceDeliveryPort,
  type ResourceDeliveryPort,
} from "../resources/delivery.js";
import { LocalToolPermissionPolicy } from "../provider/tool-permission.js";
import {
  createLocalTeamConversationAdapter,
  type LocalTeamConversationAdapter,
} from "../team/adapter.js";
import type { LocalPluginCompositionBinding } from "./plugin.js";
import { createLocalScheduleAdapter } from "../schedule/adapter.js";
import type { LocalScheduleAdapter } from "../schedule/model.js";
import {
  createLocalScheduleController,
  type LocalScheduleController,
} from "../schedule/controller.js";
import { preservePrimaryError } from "./errors.js";
import {
  createLocalMcpGenerationController,
  createLocalMcpManagement,
  createLocalMcpSettings,
  type LocalMcpGenerationController,
  type LocalMcpManagementPort,
  type LocalMcpSettingsPort,
} from "../mcp/index.js";
import { ToolRegistry } from "@wanex/runtime/tools";
import type { WorkspaceController } from "../workspace/controller.js";
import type { WorkspaceHostOptions } from "../workspace/model.js";
import { resolveAssistantContext } from "../context/resolve.js";

export interface StartedAssistantHost {
  readonly workspace?: WorkspaceController;
  readonly runtime: BootstrappedWanexStorage;
  readonly shell: Shell;
  readonly surface: SurfaceAdapter;
  readonly secrets: Awaited<ReturnType<typeof composeLocalSecretStore>>;
  readonly teamAdapter: LocalTeamConversationAdapter;
  readonly scheduleAdapter: LocalScheduleAdapter;
  readonly scheduleController: LocalScheduleController;
  readonly teamHost: TeamConversationExecutionHost;
  readonly attachments: ReturnType<typeof createLocalAttachmentUploadPort>;
  readonly resourceDeliveries: ReturnType<typeof createResourceDeliveryPort>;
  readonly pluginComposition?: LocalPluginCompositionBinding;
  readonly pluginExecutionEnvironment?: ExecutionEnvironment;
  readonly mcpController: LocalMcpGenerationController;
  readonly mcpManagement: LocalMcpManagementPort;
  readonly mcpSettings: LocalMcpSettingsPort;
}

export interface AssistantHostWorkspaceFactory {
  create(options: {
    readonly runtime: BootstrappedWanexStorage;
    readonly workspace: WorkspaceHostOptions;
    readonly serviceBin: string;
  }): Promise<WorkspaceController>;
}

export async function startAssistantHost(
  options: StartAssistantHostOptions,
): Promise<AssistantHost> {
  return createAssistantHostHandle(await startAssistantHostInternal(options));
}

/**
 * Trusted application composition for a Host that owns a Workspace.
 *
 * The base Host intentionally stays capability-minimal. Web and Server are
 * trusted application owners, so they opt into the concrete Workspace tool
 * set through this single composition path instead of injecting factories.
 */
export async function startAssistantHostInternal(
  options: StartAssistantHostOptions,
  workspaceFactory?: AssistantHostWorkspaceFactory,
): Promise<StartedAssistantHost> {
  if (options.modelEndpoint !== undefined && options.modelEndpoints !== undefined) {
    throw new Error("Assistant Host accepts either modelEndpoint or modelEndpoints");
  }
  if (options.workspace !== undefined && workspaceFactory === undefined) {
    throw new Error("Workspace Assistant Host requires the workspace application composition");
  }
  const modelEndpoints = resolveLocalModelEndpoints(options.modelEndpoints);
  const secrets = await composeLocalSecretStore({
    storage: options.storage,
    ...(options.credentialStore === undefined ? {} : { credentialStore: options.credentialStore }),
    ...(options.secretResolver === undefined
      ? {}
      : { fallbackSecretResolver: options.secretResolver }),
  });
  const runtime = await bootstrapWanexStorage({
    storage: toBootstrapStorage(options.storage, options.serviceBin),
  });
  const teamStorage = createTeamStore(runtime.transport);
  const scheduleAdapter = createLocalScheduleAdapter({ storage: runtime.storage });
  let shell: Shell | undefined;
  let surface: SurfaceAdapter | undefined;
  let teamHost: TeamConversationExecutionHost | undefined;
  let scheduleController: LocalScheduleController | undefined;
  let pluginComposition: LocalPluginCompositionBinding | undefined;
  let pluginExecutionEnvironment: ExecutionEnvironment | undefined;
  let mcpController: LocalMcpGenerationController | undefined;
  let mcpManagement: LocalMcpManagementPort | undefined;
  let mcpSettings: LocalMcpSettingsPort | undefined;
  let resourceDeliveries: ResourceDeliveryPort | undefined;
  let workspace: WorkspaceController | undefined;
  const teamConversations = new TeamConversationRuntime({
    storage: teamStorage,
    principalId: "assistant-host-team",
    notifyWorkAvailable: () => teamHost?.wake(),
  });
  const teamAdapter = createLocalTeamConversationAdapter({
    runtime: teamConversations,
    storage: runtime.storage,
    teamStorage,
    readWork: async (sessionId) => {
      if (shell === undefined) throw new Error("Assistant shell is not ready");
      const [operation, transcript] = await Promise.all([
        shell.readTrackedConversationOperation({ sessionId }),
        shell.readSessionTranscript({ sessionId, limit: 30 }),
      ]);
      return { operation, transcript };
    },
  });
  const resolveTeamContext = createTeamDeliveryAgentContextResolver({
    storage: teamStorage,
    prepareDelegatedExecutionBinding: async ({
      sessionId,
      inputId,
      turnId,
      content,
      origin,
      inheritedContextBinding,
      inheritedContextIdentity,
    }) => {
      if (shell === undefined) {
        throw new Error("Assistant shell is not ready for Team delegation");
      }
      const member = await prepareMemberAssistant(
        runtime.storage,
        teamStorage,
        sessionId,
        turnId,
        origin,
      );
      return await shell.trustedExecution.prepareExecutionBinding({
        ...(member?.assistant.modelEndpointId === undefined
          ? {}
          : { modelEndpointId: member.assistant.modelEndpointId }),
        ...(member?.assistant.reasoningOptionId === undefined
          ? {}
          : { reasoningOptionId: member.assistant.reasoningOptionId }),
        sessionId,
        inputId,
        turnId,
        content,
        origin,
        inheritedContextBinding,
        ...(inheritedContextIdentity === undefined ? {} : { inheritedContextIdentity }),
      });
    },
  });

  try {
    if (options.workspace !== undefined) {
      const serviceBin = runtime.artifacts.systemService?.path ?? options.serviceBin;
      if (serviceBin === undefined) {
        throw new Error("Assistant Workspace requires the system service binary");
      }
      workspace = await workspaceFactory!.create({
        runtime,
        workspace: options.workspace,
        serviceBin,
      });
      // Restore Host-owned Workspace grants before createShell starts the
      // Runtime worker loop. A persisted approval can wake a waiting Turn
      // immediately after restart, so the grant must be reconciled first.
      await workspace.reconcile();
    }
    mcpController = await createLocalMcpGenerationController({
      storage: runtime.storage,
      secretResolver: secrets.secretResolver,
      ...(runtime.artifacts.systemService?.path === undefined && options.serviceBin === undefined
        ? {}
        : {
            serviceBin: runtime.artifacts.systemService?.path ?? options.serviceBin!,
          }),
    });
    mcpManagement = createLocalMcpManagement({
      storage: runtime.storage,
      controller: mcpController,
    });
    mcpSettings = createLocalMcpSettings({
      storage: runtime.storage,
      management: mcpManagement,
      credentialStore: secrets.credentialStore,
      credentialPolicy: wanexLocalCredentialPolicy({
        namespace: secrets.namespace,
        scheme: secrets.credentialStore.scheme,
      }),
    });
    await mcpSettings.reconcileCredentials();
    if (options.pluginComposition !== undefined) {
      const serviceBin = runtime.artifacts.systemService?.path ?? options.serviceBin;
      if (serviceBin === undefined) {
        throw new Error("Assistant Plugin composition requires a supervised execution environment");
      }
      pluginExecutionEnvironment = new NativeExecutionEnvironment({
        environmentId: "native_assistant_plugins",
        strategy: {
          kind: "supervised",
          childSupervisor: new NativeChildSupervisor({ serviceBin }),
        },
      });
    }
    pluginComposition = await options.pluginComposition?.prepare({
      handle: {
        core: runtime.storage,
        transport: runtime.transport,
      },
      executionEnvironment: pluginExecutionEnvironment!,
    });
    const startedMcpController = mcpController;
    const detailWorkspace = workspace;
    shell = await createShell({
      storage: {
        kind: "injected",
        handle: {
          core: runtime.storage,
          transport: runtime.transport,
        },
      },
      secretResolver: secrets.secretResolver,
      mediaGeneration: createMediaGenerationCapability({
        adapters: [
          new OpenAIImagesAdapter({ secretResolver: secrets.secretResolver }),
          new GeminiImageAdapter({ secretResolver: secrets.secretResolver }),
          new OpenRouterImagesAdapter({ secretResolver: secrets.secretResolver }),
          new VolcengineSeedreamAdapter({ secretResolver: secrets.secretResolver }),
        ],
      }),
      ...(workspace === undefined
        ? {}
        : { toolApprovalContinuation: workspace.toolApprovalContinuation }),
      runtimeContext: {
        toolPermissionPolicy: workspace?.toolPermissionPolicy ?? new LocalToolPermissionPolicy(),
      },
      runtimeContextResolver: async (request, defaultContext) => {
        const mcp = startedMcpController.resolve(request);
        try {
          const team = await resolveTeamContext(
            request.phase === "admission" || mcp?.contextIdentity === undefined
              ? request
              : { ...request, contextIdentity: mcp.contextIdentity },
          );
          const memberContext = await teamContext(runtime.storage, teamStorage, request);
          // Only a verified, isolated Team member can provision a fresh agent
          // workspace. Ordinary background origins retain their original boundary.
          const workspaceContext = await workspace?.resolve(request, defaultContext, {
            allowFreshWorkspace: memberContext !== undefined,
          });
          const base = workspaceContext?.context ?? defaultContext;
          const mergedTools = mergeToolRegistries(
            base?.tools,
            mergeToolRegistries(mcp?.context?.tools, team?.tools),
          );
          const tools =
            memberContext === undefined
              ? mergedTools
              : memberTools(
                  mergedTools,
                  memberContext.definition.access,
                  memberContext.definition.toolPreferences,
                  memberContext.historyTool,
                );
          if (memberContext?.proposalTool) tools!.register(memberContext.proposalTool);
          const product = await resolveAssistantContext({
            ...(memberContext === undefined
              ? {}
              : { teamText: memberContext.text, beforeCompile: memberContext.verify }),
            storage: runtime.storage,
            request,
            base: { ...base, ...(tools === undefined ? {} : { tools }) },
            ...(workspaceContext === undefined
              ? {}
              : { workspace: workspaceContext.environmentContext }),
          });
          const conditions = [
            ...(workspaceContext?.admissionConditions ?? []).filter(
              ({ key }) =>
                !key.startsWith("assistant.memory.usage.") &&
                !key.startsWith("assistant.library.version.") &&
                !key.startsWith("assistant.library.admission.") &&
                (product.condition === undefined || !key.startsWith("assistant.context.")),
            ),
            ...(product.condition === undefined ? [] : [product.condition]),
            ...(memberContext === undefined
              ? []
              : [
                  memberContext.condition,
                  memberContext.selectionCondition,
                  memberContext.memoryCondition,
                ]),
          ];
          return {
            ...workspaceContext,
            ...(product.context === undefined ? {} : { context: product.context }),
            ...(conditions.length === 0 ? {} : { admissionConditions: conditions }),
            ...(mcp?.contextIdentity === undefined ? {} : { contextIdentity: mcp.contextIdentity }),
            ...(mcp?.lease === undefined ? {} : { lease: mcp.lease }),
          };
        } catch (error) {
          mcp?.lease?.rollback();
          throw error;
        }
      },
      observeSessionTurnLifecycle(signal) {
        startedMcpController.observeTurnLifecycle(signal);
        teamHost?.wake();
      },
      stateStore: createStorageStateStore({ storage: runtime.storage }),
      projects: createStoredProjects(
        runtime.storage,
        teamStorage,
        options.workspace?.selectProjectDirectory,
      ),
      assistants: createStoredAssistantLibrary(runtime.storage),
      memory: createStoredAssistantMemory(runtime.storage, teamStorage),
      teamConversations: teamAdapter.port,
      schedules: scheduleAdapter.port,
      ...(options.modelEndpoint === undefined ? {} : { modelEndpoint: options.modelEndpoint }),
      ...(options.agentContextProfile === undefined
        ? {}
        : { agentContextProfile: options.agentContextProfile }),
      ...(options.trustedProviderHost === undefined
        ? {}
        : { trustedProviderHost: options.trustedProviderHost }),
      ...(workspace === undefined
        ? {}
        : { workspaceReview: workspace.review, workspaceFolders: workspace.folders }),
      operationDetails: createOperationDetailPort({
        storage: runtime.storage,
        ...(detailWorkspace === undefined
          ? {}
          : {
              workspaceReview: detailWorkspace.review,
              assertWorkspaceRead: (execution) => detailWorkspace.assertDetailRead(execution),
            }),
      }),
      activityPresentation: createOperationPresentationPort({
        storage: runtime.storage,
        ...(detailWorkspace === undefined
          ? {}
          : {
              assertWorkspaceRead: (execution) => detailWorkspace.assertDetailRead(execution),
              assertWorkspaceReads: (executions) => detailWorkspace.assertDetailReads(executions),
            }),
      }),
      ...(options.initialState === undefined ? {} : { state: options.initialState }),
      ...(pluginComposition === undefined ? {} : pluginComposition.assistantBinding),
    });
    const startedShell = shell;
    await seedLocalModelEndpoints({ shell, modelEndpoints });
    teamHost = createTeamConversationExecutionHost({
      storage: runtime.storage,
      teamStorage,
      prepareExecutionBinding: async ({ plan, content, origin }) => {
        const member = await prepareMemberAssistant(
          runtime.storage,
          teamStorage,
          plan.sessionId,
          plan.turnId,
          origin,
        );
        return await startedShell.trustedExecution.prepareExecutionBinding({
          ...(member?.assistant.modelEndpointId === undefined
            ? {}
            : { modelEndpointId: member.assistant.modelEndpointId }),
          ...(member?.assistant.reasoningOptionId === undefined
            ? {}
            : { reasoningOptionId: member.assistant.reasoningOptionId }),
          sessionId: plan.sessionId,
          inputId: plan.inputId,
          turnId: plan.turnId,
          content,
          origin,
        });
      },
      wakeAgentHost: () => startedShell.trustedExecution.wake(),
      notifyTeamChanged: (event) => teamAdapter.notify(event),
    });
    teamHost.start();
    surface = createSurfaceAdapter(shell);
    const attachments = createLocalAttachmentUploadPort(shell);
    resourceDeliveries = createResourceDeliveryPort(shell.trustedResources, {
      authorizer: createResourceDeliveryAuthorizer(shell),
    });
    await pluginComposition?.start();
    scheduleController = createLocalScheduleController({
      adapter: scheduleAdapter,
      storage: runtime.storage,
      submitScheduledTick: startedShell.trustedExecution.submitScheduledTick,
    });
    await scheduleController.start();
    return {
      runtime,
      ...(workspace === undefined ? {} : { workspace }),
      shell,
      surface,
      secrets,
      teamAdapter,
      scheduleAdapter,
      scheduleController,
      teamHost,
      attachments,
      resourceDeliveries,
      mcpController,
      mcpManagement,
      mcpSettings,
      ...(pluginComposition === undefined ? {} : { pluginComposition }),
      ...(pluginExecutionEnvironment === undefined ? {} : { pluginExecutionEnvironment }),
    };
  } catch (error) {
    try {
      await closeStartedAssistantHost({
        runtime,
        ...(workspace === undefined ? {} : { workspace }),
        shell,
        surface,
        teamHost,
        teamAdapter,
        scheduleAdapter,
        ...(scheduleController === undefined ? {} : { scheduleController }),
        ...(pluginComposition === undefined ? {} : { pluginComposition }),
        ...(pluginExecutionEnvironment === undefined ? {} : { pluginExecutionEnvironment }),
        ...(mcpController === undefined ? {} : { mcpController }),
        ...(resourceDeliveries === undefined ? {} : { resourceDeliveries }),
      });
    } catch (cleanupError) {
      throw preservePrimaryError(error, cleanupError);
    }
    throw error;
  }
}

export function createAssistantHostHandle(started: StartedAssistantHost): AssistantHost {
  let closePromise: Promise<void> | undefined;
  return {
    ...(started.workspace === undefined ? {} : { workspace: started.workspace.port }),
    shell: started.shell,
    surface: started.surface,
    teamConversations: started.shell.teamConversations,
    schedules: started.shell.schedules,
    modelEndpoints: started.shell.modelEndpoints,
    secretResolver: started.secrets.secretResolver,
    mcpSettings: started.mcpSettings,
    attachments: started.attachments,
    resourceDeliveries: started.resourceDeliveries,
    async close() {
      closePromise ??= closeStartedAssistantHost(started);
      return await closePromise;
    },
  };
}

export async function closeStartedAssistantHost(request: {
  readonly workspace?: WorkspaceController;
  readonly runtime: BootstrappedWanexStorage;
  readonly shell: Shell | undefined;
  readonly surface: SurfaceAdapter | undefined;
  readonly teamHost: TeamConversationExecutionHost | undefined;
  readonly teamAdapter: LocalTeamConversationAdapter;
  readonly scheduleAdapter: LocalScheduleAdapter;
  readonly scheduleController?: LocalScheduleController;
  readonly pluginComposition?: LocalPluginCompositionBinding;
  readonly pluginExecutionEnvironment?: ExecutionEnvironment;
  readonly mcpController?: LocalMcpGenerationController;
  readonly resourceDeliveries?: ResourceDeliveryPort;
}): Promise<void> {
  let firstError: unknown;
  for (const close of [
    async () => request.resourceDeliveries?.close(),
    async () => await request.scheduleController?.dispose(),
    async () => await request.pluginComposition?.stop(),
    async () => await request.teamHost?.dispose(),
    async () => await request.surface?.dispose(),
    async () => await request.shell?.dispose(),
    async () => request.teamAdapter.dispose(),
    async () => request.scheduleAdapter.dispose(),
    async () => await request.pluginComposition?.dispose(),
    async () => await request.pluginExecutionEnvironment?.close(),
    async () => await request.mcpController?.dispose(),
    async () => await request.workspace?.close(),
    async () => await request.runtime.dispose(),
  ]) {
    try {
      await close();
    } catch (error) {
      firstError ??= error;
    }
  }
  if (firstError !== undefined) throw firstError;
}

function mergeToolRegistries(
  first: ToolRegistry | undefined,
  second: ToolRegistry | undefined,
): ToolRegistry | undefined {
  if (first === undefined) return second;
  if (second === undefined || first === second) return first;
  const merged = new ToolRegistry();
  for (const registry of [first, second]) {
    for (const descriptor of registry.list()) {
      const definition = registry.get(descriptor.name);
      if (definition === undefined) {
        throw new Error(`tool registry changed during composition: ${descriptor.name}`);
      }
      merged.register(definition);
    }
  }
  return merged;
}

function toBootstrapStorage(
  storage: AssistantHostStorageConfig,
  serviceBin: string | undefined,
): WanexBootstrapStorageConfig {
  if (storage.kind === "injected") {
    return {
      kind: "injected",
      handle: storage.handle,
    };
  }
  const artifact = serviceBin === undefined ? {} : { serviceBin };
  if (storage.kind === "profile") {
    return {
      kind: "local-profile",
      ...(storage.mode === undefined ? {} : { mode: storage.mode }),
      rootDir: storage.rootDir,
      ...(storage.profileId === undefined ? {} : { profileId: storage.profileId }),
      ...artifact,
    };
  }
  return {
    kind: "local-system-service",
    ...(storage.mode === undefined ? {} : { mode: storage.mode }),
    storeDir: storage.storeDir,
    ...artifact,
  };
}
