import { initializeProviderConnectionCatalog, initializeProviderModelConfigurations } from "./provider-connections.js"
import { createWanexAppCommands } from "./commands.js"
import { createWanexAppExtensionContributionManager } from "./app-extension.js"
import { WanexAppAgentContextRefreshMonitor } from "./context-monitor.js"
import { createWanexAppAgentContextProfileManager } from "./context-profile.js"
import { WanexAppConversationOperationController } from "./conversation-operation.js"
import { WanexAppMediaGenerationOperationController } from "./media-generation-operation.js"
import { WanexAppConversationEventHub } from "./conversation-events.js"
import { composeWanexAppAgentContext } from "./agent-context-composition.js"
import {
  readWanexAppActiveModelEndpointId,
  requireWanexAppActiveModelEndpointId,
  upsertWanexAppModelEndpoint
} from "./model-endpoint.js"
import { bootstrapWanexAppRuntime } from "./runtime.js"
import type {
  WanexApp,
  WanexAppOptions,
  WanexAppStatus
} from "./types-app.js"
import type { WanexAppCommandContext } from "./command-context.js"
import { PlanWorkflow } from "./workflows/plan/runtime.js"
import { WanexAppGoalCoordinator } from "./goal-coordinator.js"
import { prepareWanexAppModelCapabilityContext } from "./model-capability-context.js"

export async function createWanexApp(
  options: WanexAppOptions
): Promise<WanexApp> {
  const runtime = await bootstrapWanexAppRuntime({
    storage: options.storage,
    ...(options.artifacts === undefined ? {} : { artifacts: options.artifacts }),
    ...(options.secretResolver === undefined
      ? {}
      : { app: { secretResolver: options.secretResolver } })
  })
  try {
    await initializeProviderConnectionCatalog(runtime.storage)
    await initializeProviderModelConfigurations(runtime.storage)
  } catch (error) {
    await runtime.dispose()
    throw error
  }
  let disposed = false
  let disposePromise: Promise<void> | undefined
  let agentContext!: Awaited<ReturnType<typeof createWanexAppAgentContextProfileManager>>
  let agentContextMonitor: WanexAppAgentContextRefreshMonitor | undefined
  let extensions!: ReturnType<typeof createWanexAppExtensionContributionManager>
  let events: WanexAppConversationEventHub | undefined
  let isModelEndpointExecutable!: (endpoint: Parameters<NonNullable<typeof options.mediaGeneration>["supports"]>[0]) => boolean
  let host: ReturnType<typeof runtime.app.createRuntimeHost> | undefined
  let conversationOperations: WanexAppConversationOperationController | undefined
  let mediaGenerationOperations: WanexAppMediaGenerationOperationController | undefined
  let planWorkflow: PlanWorkflow | undefined
  let goalCoordinator: WanexAppGoalCoordinator | undefined
  let activeModelEndpointId: string | undefined
  let releaseTrustedProviderHost: (() => void) | undefined

  const dispose = async (): Promise<void> => {
    if (disposePromise !== undefined) {
      return await disposePromise
    }
    disposed = true
    disposePromise = (async () => {
      let releaseError: unknown
      const release = releaseTrustedProviderHost
      releaseTrustedProviderHost = undefined
      try {
        release?.()
      } catch (error) {
        releaseError = error
      }
      try {
        await agentContextMonitor?.stop()
        await goalCoordinator?.dispose()
        mediaGenerationOperations?.dispose()
        planWorkflow?.dispose()
        await conversationOperations?.dispose()
        events?.dispose()
        await runtime.dispose()
      } catch (error) {
        if (releaseError !== undefined) {
          throw new AggregateError(
            [releaseError, error],
            "trusted Provider host release and App disposal failed"
          )
        }
        throw error
      }
      if (releaseError !== undefined) throw releaseError
    })()
    return await disposePromise
  }

  try {
    agentContext = await createWanexAppAgentContextProfileManager({
      app: runtime.app,
      ...(options.agentContextProfile === undefined
        ? {}
        : { initialProfile: options.agentContextProfile })
    })
    agentContextMonitor = new WanexAppAgentContextRefreshMonitor({
      manager: agentContext
    })
    extensions = createWanexAppExtensionContributionManager(
      options.extensions?.source
    )
    const eventHub = new WanexAppConversationEventHub()
    events = eventHub
    isModelEndpointExecutable = options.mediaGeneration === undefined
      ? () => false
      : options.mediaGeneration.supports.bind(options.mediaGeneration)
    const runtimeHost = runtime.app.createRuntimeHost({
      workerCount: options.workerCount ?? 1,
      ...(options.documentExtractor === undefined
        ? {}
        : { documentExtractor: options.documentExtractor }),
      ...(options.toolApprovalContinuation === undefined
        ? {}
        : { toolApprovalContinuation: options.toolApprovalContinuation }),
      observeProviderEvent: eventHub.observeProviderEvent,
      observeExecutionStage: eventHub.observeExecutionStage,
      observeSessionTurnLifecycle(signal) {
        eventHub.observeSessionTurnLifecycle(signal)
        goalCoordinator?.observeSessionTurnLifecycle(signal)
        options.observeSessionTurnLifecycle?.(signal)
      },
      ...(options.mediaGeneration === undefined ? {} : { mediaGeneration: options.mediaGeneration }),
      async resolveAgentContext(request) {
        const discovered = agentContext.current()
        const configured = composeWanexAppAgentContext({
          ...(discovered === undefined ? {} : { discovered }),
          ...(options.runtimeContext === undefined
            ? {}
            : { runtime: options.runtimeContext })
        })
        const contextualRuntime = await options.runtimeContextResolver?.(
          request,
          configured
        )
        try {
          const resolved = contextualRuntime?.context ?? configured
          const closed = contextualRuntime?.toolComposition === "closed"
          const base = closed ? resolved : await extensions.prepareAgentContext(resolved)
          const context = closed ? {
            ...base,
            ...(request.executionBinding === undefined ? {} : {
              capabilityRoutes: request.executionBinding.capabilityRoutes
            })
          } : await prepareWanexAppModelCapabilityContext({
            storage: runtime.storage,
            isModelEndpointExecutable,
            ...(options.secretResolver === undefined
              ? {}
              : { secretResolver: options.secretResolver }),
            ...(base === undefined ? {} : { base }),
            ...(request.executionBinding === undefined
              ? {}
              : { executionBinding: request.executionBinding })
          })
          return {
            ...(contextualRuntime?.workspaceRoots === undefined ? {} : { workspaceRoots: contextualRuntime.workspaceRoots }),
            ...(contextualRuntime?.executionResource === undefined ? {} : { executionResource: contextualRuntime.executionResource }),
            ...(contextualRuntime?.executionEnvironment === undefined
              ? {} : { executionEnvironment: contextualRuntime.executionEnvironment }),
            ...(contextualRuntime?.admissionConditions === undefined
              ? {} : { admissionConditions: contextualRuntime.admissionConditions }),
            ...(context === undefined ? {} : { context }),
            ...(contextualRuntime?.contextIdentity === undefined
              ? {}
              : { contextIdentity: contextualRuntime.contextIdentity }),
            ...(contextualRuntime?.lease === undefined
              ? {}
              : { lease: contextualRuntime.lease })
          }
        } catch (error) {
          await contextualRuntime?.executionResource?.complete({ outcome: "failed" })
          contextualRuntime?.lease?.rollback()
          throw error
        }
      }
    })
    host = runtimeHost
    conversationOperations = new WanexAppConversationOperationController({
      storage: runtime.app.storage,
      host: runtimeHost,
      events: eventHub,
      ...(options.observeConversationSubmitted === undefined ? {} : { observeSubmitted: options.observeConversationSubmitted })
    })
    mediaGenerationOperations =
      new WanexAppMediaGenerationOperationController({
        host: runtimeHost,
        storage: runtime.storage,
        isModelEndpointExecutable
      })
    planWorkflow = new PlanWorkflow({
      storage: runtime.app.storage,
      runtime: runtimeHost
    })
    goalCoordinator = new WanexAppGoalCoordinator({
      storage: runtime.app.storage,
      host: runtimeHost,
      async resolveActiveModelEndpointId() {
        activeModelEndpointId =
          await readWanexAppActiveModelEndpointId(runtime.storage)
        return activeModelEndpointId
      },
      observeGoalInvalidation: eventHub.observeGoalInvalidation
    })

    if (options.modelEndpoint !== undefined) {
      await upsertWanexAppModelEndpoint({
        storage: runtime.storage,
        modelEndpoint: options.modelEndpoint
      })
    }
    activeModelEndpointId = await readWanexAppActiveModelEndpointId(
      runtime.storage
    )
    conversationOperations.start()
    await goalCoordinator.start()
  } catch (error) {
    await dispose().catch(() => {})
    throw error
  }

  const readyHost = host!
  const readyAgentContextMonitor = agentContextMonitor!
  const readyConversationOperations = conversationOperations!
  const readyMediaGenerationOperations = mediaGenerationOperations!
  const readyPlanWorkflow = planWorkflow!
  const readyGoalCoordinator = goalCoordinator!
  const readyEvents = events!

  const assertActive = (): void => {
    if (disposed) {
      throw new Error("app is disposed")
    }
  }

  const status = (): WanexAppStatus => {
    const processor = readyConversationOperations.status()
    return {
      disposed,
      started: processor.started,
      workerCount: processor.workerCount,
      ...(activeModelEndpointId === undefined
        ? {}
        : { activeModelEndpointId }),
      agentContext: agentContext.status(),
      agentContextMonitor: readyAgentContextMonitor.status(),
      extensions: extensions.status()
    }
  }

  const context: WanexAppCommandContext = {
    runtime,
    agentContext,
    agentContextMonitor: readyAgentContextMonitor,
    extensions,
    conversationOperations: readyConversationOperations,
    mediaGenerationOperations: readyMediaGenerationOperations,
    planWorkflow: readyPlanWorkflow,
    goalCoordinator: readyGoalCoordinator,
    isModelEndpointExecutable,
    assertActive,
    invalidateConversationQueue: readyEvents.observeQueueChange,
    async refreshActiveModelEndpointId() {
      const endpointId =
        await requireWanexAppActiveModelEndpointId(runtime.storage)
      activeModelEndpointId = endpointId
      return endpointId
    },
    setActiveModelEndpointId(endpointId) {
      activeModelEndpointId = endpointId
    },
    dispose
  }
  const commands = createWanexAppCommands({
    context,
    isDisposed: () => disposed
  })

  try {
    if (options.trustedProviderHost !== undefined) {
      const { createWanexAppProviderMutationCoordinator } = await import(
        "@wanex/app/provider-mutation"
      )
      const providerMutation = createWanexAppProviderMutationCoordinator({
        storage: runtime.storage,
        modelEndpoints: commands,
        credentialStore: options.trustedProviderHost.credentialStore,
        credentialPolicy: options.trustedProviderHost.credentialPolicy,
        ...(options.trustedProviderHost.createRevisionId === undefined
          ? {}
          : {
              createRevisionId:
                options.trustedProviderHost.createRevisionId
            })
      })
      await providerMutation.reconcilePending()
      const release = options.trustedProviderHost.bindMutationCoordinator?.(
        providerMutation
      )
      if (release !== undefined) releaseTrustedProviderHost = release
      const replacement = await options.trustedProviderHost
        .requestInitialReplacement(await commands.listModelEndpoints())
      if (replacement !== undefined) {
        await providerMutation.replace(replacement)
        activeModelEndpointId = await readWanexAppActiveModelEndpointId(
          runtime.storage
        )
      }
    }
  } catch (error) {
    try {
      await dispose()
    } catch (disposeError) {
      throw new AggregateError(
        [error, disposeError],
        "trusted Provider host initialization failed and App cleanup failed"
      )
    }
    throw error
  }

  return {
    commands,
    events: readyEvents,
    trustedExecution: {
      async prepareExecutionBinding(request) {
        assertActive()
        const modelEndpointId = request.modelEndpointId ??
          await requireWanexAppActiveModelEndpointId(runtime.storage)
        if (request.modelEndpointId === undefined) activeModelEndpointId = modelEndpointId
        return await readyHost.prepareExecutionBinding({
          ...request,
          modelEndpointId
        })
      },
      async submitScheduledTick(request) {
        assertActive()
        return await commands.submitScheduledTick(request)
      },
      wake() {
        assertActive()
        readyHost.wake()
      }
    },
    status,
    start() {
      assertActive()
      readyConversationOperations.start()
    },
    async stop() {
      if (disposed) {
        return
      }
      await readyConversationOperations.stop()
    },
    dispose
  }
}
