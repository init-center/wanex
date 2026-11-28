import { createLocalMemoryRanker, type LocalMemoryRanker } from "../assistants/local-memory-ranker.js";
import { createConversationMemoryReadTool, memoryReadPolicy } from "../assistants/memory-read-tool.js";
import { createPlanProgressTool, PLAN_PROGRESS_TOOL } from "@wanex/app/workflows/plan";
import { createContextCompaction } from "../context-compaction.js";
import { readApprovedPlanExecution } from "../context/plan-execution.js";
import { createPlanStore } from "@wanex/storage/plan";
import { prepareMcpWorkingDirectory } from "../mcp/working-directory.js";
import { createMcpOAuthController, type McpOAuthController } from "../mcp/oauth.js";
import { explicitSkillInstructions } from "../skills/explicit.js";
import { parseComposerSkill } from "@wanex/assistant/skills";
import { resolveSkillLibraryContext } from "../skills/context.js";
import { createSkillLibrary, type SkillLibrary } from "../skills/library.js";
import { resolveLocalStore } from "@wanex/storage";
import { resolve } from "node:path";
import { SkillActivationTool, SkillContextCompiler, SemanticContextCompiler } from "@wanex/runtime/context";
import { createSessionTitles } from "../session-titles.js";
import { createComposerPredictions } from "../composer-predictions.js";
import type { ComposerPredictionPort } from "@wanex/assistant";
import { createStoredGroupFolders } from "../assistants/group-folders.js";
import { userMemoryProposalTool } from "../assistants/user-memory-tool.js";
import { createStoredAssistantMemory } from "../assistants/memory.js";
import { createStoredAssistantLibrary } from "../assistants/store.js";
import {
  createConversationAssistants,
  conversationAssistantContext,
  conversationUserMemoryContext,
  scheduledAssistantContext,
} from "../assistants/conversation.js";
import {
  createListSchedulesTool,
  createManageScheduleTool,
  LIST_SCHEDULES_TOOL,
  MANAGE_SCHEDULE_TOOL,
} from "../schedule/tool.js";
import { createRenderUiCardTool, RENDER_UI_CARD_TOOL } from "../ui-cards/tool.js";
import {
  CREATE_HTML_ARTIFACT_TOOL,
  createHtmlArtifactTool,
} from "../ui-cards/html-artifact-tool.js";
import { assistantTools } from "../assistants/tools.js";
import { createDiscussionIntent } from "../team/discussion-intent.js";
import { teamContext, prepareMemberAssistant } from "../team/context.js";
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
  OpenAIResponsesImageAdapter,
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
import { createUtf8DocumentExtractor } from "@wanex/runtime/resources";
import { createOperationDetailPort } from "../operation-details.js";
import { createOperationPresentationPort } from "../operation-presentation.js";
import {
  createResourceDeliveryAuthorizer,
  createResourceDeliveryPort,
  type ResourceDeliveryPort,
} from "../resources/delivery.js";
import { LocalToolPermissionPolicy } from "../provider/tool-permission.js";
import { recordSessionApprovalRule, sessionApprovalPolicy } from "../provider/approval-rules.js";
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
import { createUserInputTool, createAgentDelegateTool } from "@wanex/runtime/tools";
import { createDelegationStore } from "@wanex/storage/delegation";
import { createConversationTasks } from "../agent-tasks/presentation.js";
import {
  childTaskContext,
  childTaskTools,
  hasDelegate,
  agentTaskPolicy,
} from "../agent-tasks/context.js";
import type { WorkspaceController } from "../workspace/controller.js";
import type { WorkspaceHostOptions } from "../workspace/model.js";
import { resolveAssistantContext } from "../context/resolve.js";
import { planningInstructions, planningTools, planningPolicy } from "../context/planning.js";
import { isPublicQuery, publicQueryPolicy, publicQueryTools, queryDeclared } from "../public-query/tools.js";

export interface StartedAssistantHost {
  readonly memoryRanker?: LocalMemoryRanker;
  readonly contextCompaction: ReturnType<typeof createContextCompaction>;
  readonly sessionTitles: ReturnType<typeof createSessionTitles>;
  readonly composerPredictions: ComposerPredictionPort;
  readonly workspace?: WorkspaceController;
  readonly runtime: BootstrappedWanexStorage;
  readonly shell: Shell;
  readonly surface: SurfaceAdapter;
  readonly secrets: Awaited<ReturnType<typeof composeLocalSecretStore>>;
  readonly teamAdapter: LocalTeamConversationAdapter;
  readonly scheduleAdapter: LocalScheduleAdapter;
  readonly scheduleController: LocalScheduleController;
  readonly subscribeScheduleTurnLifecycle: (
    listener: (notice: {
      readonly sessionId: string;
      readonly turnId: string;
      readonly jobId: string;
    }) => void,
  ) => () => void;
  readonly teamHost: TeamConversationExecutionHost;
  readonly attachments: ReturnType<typeof createLocalAttachmentUploadPort>;
  readonly resourceDeliveries: ReturnType<typeof createResourceDeliveryPort>;
  readonly pluginComposition?: LocalPluginCompositionBinding;
  readonly pluginExecutionEnvironment?: ExecutionEnvironment;
  readonly mcpOAuth: McpOAuthController;
  readonly mcpController: LocalMcpGenerationController;
  readonly mcpManagement: LocalMcpManagementPort;
  readonly mcpSettings: LocalMcpSettingsPort;
  readonly skillLibrary?: SkillLibrary;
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
  const memoryRanker = options.memoryEmbedding === undefined ? undefined : createLocalMemoryRanker(options.memoryEmbedding);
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
  const storageDir =
    options.storage.kind === "injected"
      ? options.storage.storeDir
      : options.storage.kind === "store-dir"
        ? options.storage.storeDir
        : resolveLocalStore(options.storage).storeDir;
  let workspace: WorkspaceController | undefined;
  const skillLibrary = storageDir === undefined ? undefined : createSkillLibrary({
    storage: runtime.storage,
    ...(options.userSkillsDirectory === undefined ? {} : { userSkillsDirectory: options.userSkillsDirectory }),
    selectedPaths: async sessionId => (await workspace?.selectedSkillFolders(sessionId))?.paths ?? [],
    readFolderSkills: paths => workspace?.readFolderSkills(paths) ?? Promise.resolve([]),
    directory: resolve(storageDir, "skill-packages"),
  });
  const documentExtractor = options.documentExtractor ?? createUtf8DocumentExtractor();
  const teamStorage = createTeamStore(runtime.transport);
  const planStorage = createPlanStore(runtime.transport);
  const delegationStorage = createDelegationStore(runtime.transport);
  const scheduleAdapter = createLocalScheduleAdapter({ storage: runtime.storage });
  const scheduleTurnLifecycleListeners = new Set<
    (notice: { readonly sessionId: string; readonly turnId: string; readonly jobId: string }) => void
  >();
  let shell: Shell | undefined;
  let surface: SurfaceAdapter | undefined;
  let teamHost: TeamConversationExecutionHost | undefined;
  let scheduleController: LocalScheduleController | undefined;
  let pluginComposition: LocalPluginCompositionBinding | undefined;
  let pluginExecutionEnvironment: ExecutionEnvironment | undefined;
  let mcpController: LocalMcpGenerationController | undefined;
  let mcpOAuth: McpOAuthController | undefined;
  let mcpManagement: LocalMcpManagementPort | undefined;
  let mcpSettings: LocalMcpSettingsPort | undefined;
  let resourceDeliveries: ResourceDeliveryPort | undefined;
  const sessionTitles = createSessionTitles({ storage: runtime.storage, secretResolver: secrets.secretResolver,
    language: () => {
      const language = shell?.status().state.preferences.language;
      return language === "zh-CN" || ((language === undefined || language === "system") && Intl.DateTimeFormat().resolvedOptions().locale.startsWith("zh")) ? "zh-CN" : "en";
    },
  });
  const composerPredictions = createComposerPredictions({
    storage: runtime.storage,
    secretResolver: secrets.secretResolver,
    enabled: () => shell?.status().state.preferences.composerPredictions === true,
  });
  const contextCompaction = createContextCompaction({ storage: runtime.storage, secretResolver: secrets.secretResolver });
  const teamConversations = new TeamConversationRuntime({
    storage: teamStorage,
    principalId: "assistant-host-team",
    notifyWorkAvailable: () => teamHost?.wake(),
  });
  const teamAdapter = createLocalTeamConversationAdapter({
    runtime: teamConversations,
    ...(skillLibrary?.composer ? { composerSkills: skillLibrary.composer } : {}),
    classifyDiscussion: createDiscussionIntent(runtime.storage, secrets.secretResolver),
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
        memoryRanker,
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
    mcpOAuth = createMcpOAuthController({ storage: runtime.storage, secrets: secrets.credentialStore, policy: wanexLocalCredentialPolicy({ namespace: secrets.namespace, scheme: secrets.credentialStore.scheme }), reload: async () => mcpController?.reload({ force: true }) });
    mcpController = await createLocalMcpGenerationController({
      oauthProvider: definition => mcpOAuth!.provider(definition),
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
      ...(storageDir === undefined ? {} : {
        defaultWorkingDirectory: serverId => prepareMcpWorkingDirectory(
          resolve(storageDir, "mcp-workdirs"), serverId),
      }),
      controller: mcpController,
      oauth: mcpOAuth,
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
      observeConversationSubmitted(reference) { void sessionTitles.request(reference); },
      workerCount: 2,
      readAttentionTarget: async (sessionId) => {
        const session = await runtime.storage.getSession(sessionId);
        if (!session) return undefined;
        if (!session.scope) return { kind: "session" as const };
        if (session.scope.kind !== "team") return undefined;
        const group = await teamStorage.getTeamConversation(session.scope.id);
        if (group?.principalId !== "assistant-host-team" || group.state !== "open")
          return undefined;
        return { kind: "group" as const, conversationId: group.id };
      },
      contextCompaction,
      sessionTitles,
      composerPredictions,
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
          new OpenAIResponsesImageAdapter({ secretResolver: secrets.secretResolver }),
          new GeminiImageAdapter({ secretResolver: secrets.secretResolver }),
          new OpenRouterImagesAdapter({ secretResolver: secrets.secretResolver }),
          new VolcengineSeedreamAdapter({ secretResolver: secrets.secretResolver }),
        ],
      }),
      ...(workspace === undefined
        ? {}
        : { toolApprovalContinuation: workspace.toolApprovalContinuation }),
      runtimeContext: {
        toolPermissionPolicy: sessionApprovalPolicy(
          workspace?.toolPermissionPolicy ?? new LocalToolPermissionPolicy(),
          runtime.storage,
        ),
      },
      runtimeContextResolver: async (request, defaultContext) => {
        const sessionCache = new Map<string, ReturnType<typeof runtime.storage.getSession>>();
        const getSessionOnce = (sessionId: string) => {
          let cached = sessionCache.get(sessionId);
          if (cached === undefined) {
            cached = runtime.storage.getSession(sessionId);
            sessionCache.set(sessionId, cached);
          }
          return cached;
        };
        const turnCache = new Map<string, ReturnType<typeof runtime.storage.getSessionTurn>>();
        const getSessionTurnOnce = (turnId: string) => {
          let cached = turnCache.get(turnId);
          if (cached === undefined) {
            cached = runtime.storage.getSessionTurn(turnId);
            turnCache.set(turnId, cached);
          }
          return cached;
        };
        const child = await childTaskContext(runtime.storage, delegationStorage, request);
        const planProposal = child === undefined ? await readApprovedPlanExecution(planStorage, request) : undefined;
        const planExecution = planProposal !== undefined;
        const planning = (child?.sourceRequest ?? request).origin?.metadata?.conversationMode === "plan";
        // The waiting parent retains its MCP generation until all children settle.
        // A child is a narrowed projection, not a new full-generation owner.
        const mcp = startedMcpController.resolve(child?.sourceRequest ?? request);
        let ownedExecutionResource: import("@wanex/runtime/execution").ExecutionCompletionResource | undefined;
        try {
          const team = await resolveTeamContext(
            request.phase === "admission" || mcp?.contextIdentity === undefined
              ? request
              : { ...request, contextIdentity: mcp.contextIdentity },
          );
          const memberContext = await teamContext(runtime.storage, teamStorage, child?.sourceRequest ?? request);
          const conversationContext =
            memberContext === undefined
              ? await conversationAssistantContext(runtime.storage, child?.sourceRequest ?? request,
                  child === undefined && request.origin?.kind === "interactive" && !planning)
              : undefined;
          const scheduledContext =
            memberContext === undefined && conversationContext === undefined && child === undefined
              ? await scheduledAssistantContext(
                  runtime.storage,
                  (scheduleId) => scheduleAdapter.port.readDefinition(scheduleId),
                  request,
                )
              : undefined;
          const userMemoryContext = memberContext === undefined && conversationContext === undefined && scheduledContext === undefined && child === undefined ? await conversationUserMemoryContext(runtime.storage, request) : undefined;
          const profileContext = memberContext ?? conversationContext ?? scheduledContext;
          // Verified Team members, approved Plans and user-submitted Goals can provision a fresh
          // workspace. Other background origins retain their original boundary.
          const skillRequest = child?.sourceRequest ?? request;
          const existingBinding = skillRequest.executionBinding ??
            (skillRequest.phase === "admission" ? (await getSessionTurnOnce(skillRequest.turnId))?.executionBinding : undefined);
          const selectedSkillFolders = workspace && skillRequest.phase === "admission" && !existingBinding
            ? await workspace.selectedSkillFolders(skillRequest.sessionId) : undefined;
          const skillAdmission = await resolveSkillLibraryContext(runtime.storage, skillLibrary, skillRequest.phase, existingBinding, profileContext?.definition.skills, selectedSkillFolders);
          const skillBase = skillAdmission === undefined ? defaultContext : {
            ...defaultContext, skillSnapshot: { ...skillAdmission.snapshot, sources: [...(defaultContext?.skillSnapshot?.sources ?? []), ...skillAdmission.snapshot.sources] },
            contextCompiler: new SkillContextCompiler({ snapshot: skillAdmission.snapshot, downstream: defaultContext?.contextCompiler ?? new SemanticContextCompiler({ epochStore: runtime.storage }) }),
          };
          const explicit = memberContext ? memberContext.selectedSkill : request.origin?.metadata?.selectedSkill;
          const selectedSkill = child === undefined && request.phase === "admission" && !existingBinding && explicit !== undefined
            ? parseComposerSkill(explicit) : undefined;
          const workspaceContext = await workspace?.resolve(request, skillBase, {
            ...(selectedSkill ? { selectedSkill, allowSelectedFolderSkill: profileContext?.definition.toolPreferences?.workspaceRead !== false } : {}),
            ...(skillAdmission === undefined ? {} : { skillFilter: skillAdmission.include, skillConditions: skillAdmission.conditions }),
            allowFreshWorkspace: child === undefined && (planExecution || memberContext !== undefined || (request.origin?.kind === "objective" && request.origin.metadata?.conversationGoal === true)),
            ...(child?.workspace === undefined ? {} : { isolatedWorkspace: child.workspace }),
          });
          ownedExecutionResource = workspaceContext?.executionResource;
          const base = workspaceContext?.context ?? skillBase;
          if (!workspaceContext && skillAdmission?.snapshot.sources.length) {
            const registry = new ToolRegistry();
            for (const descriptor of base?.tools?.list() ?? []) {
              if (descriptor.name !== "activate_skill") registry.register(base!.tools!.get(descriptor.name)!);
            }
            registry.register(new SkillActivationTool({ snapshot: skillBase!.skillSnapshot! }));
            (base as { tools?: ToolRegistry }).tools = registry;
          }
          const scheduledTurn =
            skillRequest.origin?.kind === "scheduler" &&
            typeof skillRequest.origin.sourceRef === "string" &&
            skillRequest.origin.sourceRef.trim().length > 0;
          const queryTools =
            workspace &&
            (skillRequest.origin?.kind === "interactive" || memberContext !== undefined || scheduledTurn)
            ? publicQueryTools({
                frozenSnapshot: existingBinding?.toolSnapshot,
                weatherProxyEnvironment: options.weatherProxyEnvironment,
                tavilyApiKey: options.tavilyApiKey,
                searchExecutions: async () => (await runtime.storage.listToolExecutions({
                  sessionId: skillRequest.sessionId, turnId: skillRequest.turnId,
                })).filter(record => record.inputId === skillRequest.inputId),
                sourceTexts: async () => {
                  const source = await runtime.storage.readSessionTurnQueue({
                    sessionId: skillRequest.sessionId, lookupTurnId: skillRequest.turnId,
                  });
                  const input = source.lookup?.input;
                  if (!input || input.id !== skillRequest.inputId || input.inputType !== "user") return [];
                  return input.content.flatMap(part => part.type === "text" ? [part.text] : []);
                },
                include: name => existingBinding === undefined
                  ? skillRequest.phase === "admission"
                  : queryDeclared(existingBinding.toolSnapshot, name),
              })
            : undefined;
          const mergedTools = mergeToolRegistries(base?.tools, mcp?.context?.tools, team?.tools,
            queryTools?.list().length ? queryTools : undefined);
          let tools =
            profileContext === undefined
              ? mergedTools
              : assistantTools(
                  mergedTools,
                  profileContext.definition.access,
                  profileContext.definition.toolPreferences,
                  memberContext?.historyTool,
                  profileContext.definition.mcpServerIds,
                );
          if (memberContext?.proposalTool) tools!.register(memberContext.proposalTool);
          let ordinaryMemoryPolicy: string | undefined;
          if (child === undefined && memberContext === undefined && !planning && (request.origin?.kind === "interactive")) {
            const candidate = await userMemoryProposalTool(runtime.storage, request);
            if (candidate) { tools ??= new ToolRegistry(); tools.register(candidate); }
            const readMemory = await createConversationMemoryReadTool(runtime.storage, request, memoryRanker);
            if (readMemory) {
              tools ??= new ToolRegistry();
              tools.register(readMemory);
              ordinaryMemoryPolicy = memoryReadPolicy(readMemory);
            }
            if ((await getSessionOnce(request.sessionId))?.scope === undefined) {
              if (request.phase === "admission" || hasToolNamed(request.executionBinding, LIST_SCHEDULES_TOOL)) {
                tools ??= new ToolRegistry();
                tools.register(createListSchedulesTool({ getSchedules: () => shell?.schedules }));
              }
              if (
                profileContext?.definition.access !== "read_only" &&
                (request.phase === "admission" || hasToolNamed(request.executionBinding, MANAGE_SCHEDULE_TOOL))
              ) {
                tools ??= new ToolRegistry();
                tools.register(
                  createManageScheduleTool({
                    getSchedules: () => shell?.schedules,
                    storage: runtime.storage,
                    sessionId: request.sessionId,
                    turnId: request.turnId,
                  }),
                );
              }
            }
          }
          if (
            child === undefined &&
            memberContext === undefined &&
            !planning &&
            (request.origin?.kind === "interactive" || scheduledTurn) &&
            (await getSessionOnce(request.sessionId))?.scope === undefined
          ) {
            if (request.phase === "admission" || hasToolNamed(request.executionBinding, RENDER_UI_CARD_TOOL)) {
              tools ??= new ToolRegistry();
              tools.register(createRenderUiCardTool());
            }
            if (request.phase === "admission" || hasToolNamed(request.executionBinding, CREATE_HTML_ARTIFACT_TOOL)) {
              tools ??= new ToolRegistry();
              tools.register(createHtmlArtifactTool());
            }
          }
          const workspaceRoots = profileContext?.definition.access === "read_only" ||
            tools?.get("workspace_apply_changeset") === undefined ||
            (child !== undefined && child.access !== "isolated_workspace")
            ? [] : workspaceContext?.workspaceRoots ?? [];
          if (child !== undefined) {
            tools = childTaskTools(tools, child.binding, child.access, name =>
              name !== "web_search" && (request.phase === "inheritance"
                ? Array.isArray(request.origin?.metadata?.agentTaskQueryTools) &&
                  request.origin.metadata.agentTaskQueryTools.includes(name)
                : queryDeclared(request.executionBinding?.toolSnapshot, name)),
            );
          }
          else if (
            !planning &&
            (planExecution || memberContext !== undefined || request.origin === undefined || request.origin.kind === "interactive" || (request.origin.kind === "objective" && request.origin.metadata?.conversationGoal === true)) &&
            profileContext?.definition.toolPreferences?.delegation !== false &&
            (request.phase === "admission" || hasDelegate(request.executionBinding))
          ) {
            tools ??= new ToolRegistry();
            const queryNames = tools.list().filter(descriptor =>
              descriptor.name !== "web_search" && isPublicQuery(tools?.get(descriptor.name)),
            ).map(descriptor => descriptor.name);
            tools.register(
              createAgentDelegateTool({
                workspaceRoots,
                ...(queryNames.length ? { queryTools: queryNames } : {}),
                allowIsolated: tools.list().some((d) => d.effectScope === "isolated"),
                ...(request.phase === "admission" ? {} : { binding: request.executionBinding }),
                ...(request.phase === "admission" || request.contextIdentity === undefined
                  ? {}
                  : { contextIdentity: request.contextIdentity }),
                prepare: async (childRequest) => {
                  if (!shell) throw new Error("Assistant shell is not ready for child tasks");
                  return shell.trustedExecution.prepareExecutionBinding(childRequest);
                },
              }),
            );
          }
          const queryPolicy = queryTools?.list().length
            ? publicQueryPolicy(base?.toolPermissionPolicy ?? workspace?.toolPermissionPolicy ?? new LocalToolPermissionPolicy(), queryTools)
            : base?.toolPermissionPolicy;
          const taskPolicy =
            (child !== undefined || tools?.get("agent_delegate") !== undefined) &&
            queryPolicy !== undefined
              ? agentTaskPolicy(queryPolicy)
              : undefined;
          if (child === undefined && memberContext === undefined &&
            ((request.origin === undefined || request.origin.kind === "interactive") || planExecution) &&
            (await getSessionOnce(request.sessionId))?.scope === undefined &&
            (request.phase === "admission" || hasUserInput(request.executionBinding))) {
            tools ??= new ToolRegistry();
            tools.register(createUserInputTool());
          }
          if (planProposal && (request.phase === "admission" || hasPlanProgress(request.executionBinding))) {
            tools ??= new ToolRegistry();
            tools.register(createPlanProgressTool({ storage: {
              getSessionTurn: turnId => getSessionTurnOnce(turnId),
              getPlanProposal: request => planStorage.getPlanProposal(request),
            }, proposal: planProposal,
              sessionId: request.sessionId, inputId: request.inputId, turnId: request.turnId }));
          }
          if (planning) tools = planningTools(tools);
          const rawPermissionPolicy = taskPolicy ?? queryPolicy;
          const permissionPolicy =
            rawPermissionPolicy === undefined
              ? undefined
              : sessionApprovalPolicy(rawPermissionPolicy, runtime.storage);
          const skillText = workspaceContext?.skillInstructions ?? (selectedSkill
            ? await explicitSkillInstructions(selectedSkill, skillAdmission?.snapshot.sources ?? []) : undefined);
          const identityText = child !== undefined && memberContext !== undefined
            ? memberContext.childText : profileContext?.text ?? userMemoryContext?.text;
          const assistantText = [identityText, planning ? planningInstructions : ordinaryMemoryPolicy, skillText].filter(Boolean).join("\n\n");
          const verifyContext = profileContext ?? userMemoryContext;
          const beforeCompile =
            verifyContext !== undefined && "verify" in verifyContext ? verifyContext.verify : undefined;
          const product = await resolveAssistantContext({
            ...(assistantText ? { assistantText } : {}),
            ...(beforeCompile ? { beforeCompile } : {}),
            storage: runtime.storage,
            request,
            base: {
              ...base,
              ...(tools === undefined ? {} : { tools }),
              ...(permissionPolicy === undefined ? {} : { toolPermissionPolicy: permissionPolicy }),
              ...(planning ? { toolPermissionPolicy: planningPolicy(permissionPolicy, tools) } : {}),
            },
            ...(workspaceContext === undefined
              ? {}
              : { workspace: workspaceContext.environmentContext }),
          });
          const conditions = [
            ...(skillAdmission === undefined ? [] : skillAdmission.conditions),
            ...(workspaceContext?.admissionConditions ?? []).filter(
              ({ key }) =>
                !key.startsWith("assistant.memory.usage.") &&
                !key.startsWith("assistant.conversation-memory.") &&
                !key.startsWith("assistant.library.version.") &&
                !key.startsWith("assistant.library.admission.") &&
                (product.condition === undefined || !key.startsWith("assistant.context.")),
            ),
            ...(product.condition === undefined ? [] : [product.condition]),
            ...(conversationContext === undefined
              ? []
              : [conversationContext.condition, conversationContext.memoryCondition]),
            ...(scheduledContext === undefined ? [] : [scheduledContext.condition]),
            ...(userMemoryContext === undefined ? [] : [userMemoryContext.condition]),
            ...(memberContext === undefined
              ? []
              : [
                  memberContext.condition,
                  memberContext.selectionCondition,
                  memberContext.memoryCondition,
                ]),
          ];
          const uniqueConditions = new Map<string, typeof conditions[number]>();
          for (const condition of conditions) {
            const previous = uniqueConditions.get(condition.key);
            if (previous && (previous.expectedRevision !== condition.expectedRevision || previous.expectedValueDigest !== condition.expectedValueDigest)) throw new Error("Admission context changed during preparation");
            uniqueConditions.set(condition.key, condition);
          }
          return {
            ...workspaceContext,
            workspaceRoots,
            ...(child === undefined && !planning ? {} : { toolComposition: "closed" as const }),
            ...(product.context === undefined ? {} : { context: product.context }),
            ...(uniqueConditions.size === 0 ? {} : { admissionConditions: [...uniqueConditions.values()] }),
            ...(mcp?.contextIdentity === undefined ? {} : { contextIdentity: mcp.contextIdentity }),
            ...(mcp?.lease === undefined ? {} : { lease: mcp.lease }),
          };
        } catch (error) {
          await ownedExecutionResource?.complete({ outcome: "failed" });
          mcp?.lease?.rollback();
          throw error;
        }
      },
      observeSessionTurnLifecycle(signal) {
        startedMcpController.observeTurnLifecycle(signal);
        teamHost?.wake();
        if (
          signal.reference.turnId.startsWith("turn_schedule_") ||
          signal.reference.sessionId.startsWith("ses_schedule_")
        ) {
          scheduleAdapter.notifyExecutionChanged();
          if (signal.phase === "terminal") {
            for (const listener of scheduleTurnLifecycleListeners) {
              try {
                listener(signal.reference);
              } catch {
                // Non-fatal observer errors never interrupt runtime settlement.
              }
            }
          }
        }
      },
      stateStore: createStorageStateStore({ storage: runtime.storage }),
      documentExtractor,
      groupFolders: createStoredGroupFolders(
        runtime.storage,
        teamStorage,
        options.workspace?.selectDirectory,
      ),
      assistants: createStoredAssistantLibrary(runtime.storage),
      conversationAssistants: createConversationAssistants(runtime.storage, memoryRanker),
      conversationTasks: createConversationTasks(runtime.storage, delegationStorage),
      rememberApprovalRule: async (request) => {
        await recordSessionApprovalRule(runtime.storage, request);
      },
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
          memoryRanker,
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
    const attachments = createLocalAttachmentUploadPort(shell, { documentExtractor });
    resourceDeliveries = createResourceDeliveryPort(shell.trustedResources, {
      authorizer: createResourceDeliveryAuthorizer(shell),
    });
    await pluginComposition?.start();
    scheduleAdapter.bindSubmitScheduledTick(
      startedShell.trustedExecution.submitScheduledTick,
    );
    scheduleController = createLocalScheduleController({
      adapter: scheduleAdapter,
      storage: runtime.storage,
      submitScheduledTick: startedShell.trustedExecution.submitScheduledTick,
    });
    await scheduleController.start();
    return {
      contextCompaction,
      sessionTitles,
      composerPredictions,
      ...(memoryRanker === undefined ? {} : { memoryRanker }),
      runtime,
      ...(workspace === undefined ? {} : { workspace }),
      shell,
      surface,
      secrets,
      teamAdapter,
      scheduleAdapter,
      scheduleController,
      subscribeScheduleTurnLifecycle(listener) {
        scheduleTurnLifecycleListeners.add(listener);
        return () => {
          scheduleTurnLifecycleListeners.delete(listener);
        };
      },
      teamHost,
      attachments,
      resourceDeliveries,
      mcpController,
      mcpOAuth,
      mcpManagement,
      mcpSettings,
      ...(skillLibrary === undefined ? {} : { skillLibrary }),
      ...(pluginComposition === undefined ? {} : { pluginComposition }),
      ...(pluginExecutionEnvironment === undefined ? {} : { pluginExecutionEnvironment }),
    };
  } catch (error) {
    try {
      await closeStartedAssistantHost({
        contextCompaction,
        sessionTitles,
        composerPredictions,
        ...(memoryRanker === undefined ? {} : { memoryRanker }),
        ...(skillLibrary === undefined ? {} : { skillLibrary }),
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
        ...(mcpOAuth === undefined ? {} : { mcpOAuth }),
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
    ...(started.skillLibrary === undefined ? {} : { skillLibrary: started.skillLibrary }),
    attachments: started.attachments,
    resourceDeliveries: started.resourceDeliveries,
    async close() {
      closePromise ??= closeStartedAssistantHost(started);
      return await closePromise;
    },
  };
}

export async function closeStartedAssistantHost(request: {
  readonly memoryRanker?: LocalMemoryRanker;
  readonly sessionTitles?: ReturnType<typeof createSessionTitles>;
  readonly contextCompaction?: ReturnType<typeof createContextCompaction>;
  readonly composerPredictions?: ComposerPredictionPort;
  readonly skillLibrary?: SkillLibrary;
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
  readonly mcpOAuth?: McpOAuthController;
  readonly resourceDeliveries?: ResourceDeliveryPort;
}): Promise<void> {
  let firstError: unknown;
  for (const close of [
    async () => request.memoryRanker?.close(),
    async () => await request.sessionTitles?.close(),
    async () => await request.contextCompaction?.close(),
    async () => request.composerPredictions?.dispose(),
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
    async () => await request.mcpOAuth?.dispose(),
    async () => await request.mcpController?.dispose(),
    async () => await request.skillLibrary?.dispose(),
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
  ...registries: readonly (ToolRegistry | undefined)[]
): ToolRegistry | undefined {
  if (registries.every((registry) => registry === undefined)) return undefined;
  // Per-turn tools belong to this composition, never to a borrowed generation.
  const merged = new ToolRegistry();
  for (const registry of new Set(registries)) {
    if (registry === undefined) continue;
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

function hasUserInput(binding: import("@wanex/protocol").SessionTurnExecutionBinding | undefined): boolean {
  return hasToolNamed(binding, "request_user_input");
}

function hasToolNamed(
  binding: import("@wanex/protocol").SessionTurnExecutionBinding | undefined,
  name: string,
): boolean {
  const snapshot = binding?.toolSnapshot as { tools?: { descriptor?: { name?: string } }[] } | undefined;
  return snapshot?.tools?.some(item => item.descriptor?.name === name) === true;
}

function hasPlanProgress(binding: import("@wanex/protocol").SessionTurnExecutionBinding): boolean {
  const snapshot = binding.toolSnapshot as { tools?: { descriptor?: { name?: string }; runtimeBinding?: { implementationId?: string } }[] } | undefined;
  return snapshot?.tools?.some(tool => tool.descriptor?.name === PLAN_PROGRESS_TOOL && tool.runtimeBinding?.implementationId === "wanex.app.plan-progress") === true;
}
