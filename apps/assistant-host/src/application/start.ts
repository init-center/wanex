import { createController, type Controller } from "@wanex/assistant-ui"
import { createHostSurfaceClient } from "@wanex/assistant-ui/host"
import { createWanexAppProviderMutationCoordinator } from "@wanex/app/provider-mutation"
import { wanexLocalCredentialPolicy } from "@wanex/local-credential-store"
import {
  listenWebNodeHost,
  type WebNodeHostServer,
} from "../web-host/index.js"
import {
  createLocalMobileAccessPort,
  type LocalMobileAccessPort,
} from "../web-host/mobile-access.js"
import {
  createLocalChannelManager,
  type LocalChannelPort,
} from "../channels/index.js"
import type {
  LocalConfigurationPort,
  LocalSettingsCommands,
  AssistantHostSnapshot,
  AssistantWebApp,
  StartAssistantWebAppOptions,
} from "../model.js"
import { createLocalProviderCommands } from "../provider/management.js"
import { projectLocalModelEndpoints } from "../provider/model-read-model.js"
import { createLocalCapabilitySetupCommands } from "../provider/capability.js"
import { createLocalAudioTranscriptionPort } from "../provider/audio-transcription.js"
import { createLocalAudioSpeechPort } from "../provider/audio-speech.js"
import { createLocalModelCatalogService } from "../provider/catalog/index.js"
import { createHostDocumentExtractor } from "../resources/document-extractor.js"
import {
  closeStartedAssistantHost,
  startAssistantHostInternal,
  type StartedAssistantHost,
} from "./assistant.js"
import { startWorkspaceAssistantHostInternal } from "./workspace.js"
import { preservePrimaryError } from "./errors.js"

export async function startAssistantWebApp(
  options: StartAssistantWebAppOptions,
): Promise<AssistantWebApp> {
  const hostOptions = {
    ...options,
    documentExtractor: options.documentExtractor ?? createHostDocumentExtractor(),
  }
  const assistant = hostOptions.workspace === undefined
    ? await startAssistantHostInternal(hostOptions)
    : await startWorkspaceAssistantHostInternal(hostOptions)
  let controller: Controller | undefined
  let host: WebNodeHostServer | undefined
  let mobileAccess: LocalMobileAccessPort | undefined
  let channels: LocalChannelPort | undefined
  let unsubscribeSchedulePush: (() => void) | undefined

  try {
    const catalogService = await createLocalModelCatalogService({
      storage: assistant.runtime.storage,
    })
    const modelCatalog = { ...catalogService, async refresh() {
      const result = await catalogService.refresh()
      if (result.kind === "assistant-host.model-catalog.refreshed") await providers.refreshCatalog?.()
      return result
    } }
    const credentialPolicy = wanexLocalCredentialPolicy({
      namespace: assistant.secrets.namespace,
      scheme: assistant.secrets.credentialStore.scheme,
    })
    const providerMutation = createWanexAppProviderMutationCoordinator({
      credentialStore: assistant.secrets.credentialStore,
      credentialPolicy,
      modelEndpoints: assistant.shell.modelEndpoints,
      storage: assistant.runtime.storage,
    })
    try {
      await providerMutation.reconcilePending()
    } catch {
      // Durable intent remains for a strict retry before the next mutation.
    }
    const providers = createLocalProviderCommands({
      shell: assistant.shell,
      modelResolver: modelCatalog.resolver,
      mutationCoordinator: providerMutation,
      discovery: {
        storage: assistant.runtime.storage,
        secretResolver: assistant.secrets.secretResolver,
      },
    })
    await providers.refreshCatalog?.()
    const capabilitySetup = createLocalCapabilitySetupCommands({
      shell: assistant.shell,
    })
    const audioTranscription = createLocalAudioTranscriptionPort({
      shell: assistant.shell,
      secretResolver: assistant.secrets.secretResolver,
      storage: assistant.runtime.storage,
      credentialStore: assistant.secrets.credentialStore,
      createCredentialRef: (revisionId) =>
        credentialPolicy.createRef({
          connectionId: "voice-transcription",
          revisionId,
        }),
      ...(options.defaultTranscriptionModelId
        ? { defaultModelId: options.defaultTranscriptionModelId }
        : {}),
    })
    const audioSpeech = createLocalAudioSpeechPort({
      shell: assistant.shell,
      secretResolver: assistant.secrets.secretResolver,
      storage: assistant.runtime.storage,
      credentialStore: assistant.secrets.credentialStore,
      createCredentialRef: (revisionId) =>
        credentialPolicy.createRef({
          connectionId: "voice-speech",
          revisionId,
        }),
    })
    const client = createHostSurfaceClient({ surface: assistant.surface })
    controller = await createController({ client })
    channels = createLocalChannelManager({
      shell: assistant.shell,
      storage: assistant.runtime.storage,
      credentialStore: assistant.secrets.credentialStore,
      secretResolver: assistant.secrets.secretResolver,
      audioTranscription,
      createCredentialRef: (channelId, revisionId) =>
        credentialPolicy.createRef({
          connectionId: `channel-${channelId}`,
          revisionId,
        }),
    })
    await channels.restore()
    const channelManager = channels
    unsubscribeSchedulePush = assistant.subscribeScheduleTurnLifecycle((notice) => {
      void channelManager.handleScheduleTurnTerminal(notice).catch(() => {})
    })
    host = await listenWebNodeHost({
      controller,
      surfaceEvents: client,
      attachments: assistant.attachments,
      resourceDeliveries: assistant.resourceDeliveries,
      providers,
      modelCatalog,
      capabilitySetup,
      mcpSettings: assistant.mcpSettings,
      audioTranscription,
      audioSpeech,
      channels,
      ...(assistant.skillLibrary === undefined ? {} : { skillLibrary: assistant.skillLibrary }),
      ...(options.web ?? {}),
      browserAssets: options.browserAssets,
    })
    mobileAccess = createLocalMobileAccessPort({
      controller,
      surfaceEvents: client,
      attachments: assistant.attachments,
      resourceDeliveries: assistant.resourceDeliveries,
      audioTranscription,
      audioSpeech,
      storage: assistant.runtime.storage,
      browserAssets: options.browserAssets,
      ...(options.web?.maxBodyBytes === undefined ? {} : { maxBodyBytes: options.web.maxBodyBytes }),
      ...(options.web?.maxAttachmentBytes === undefined
        ? {}
        : { maxAttachmentBytes: options.web.maxAttachmentBytes }),
    })
    await mobileAccess.restore()

    return createAssistantWebAppHandle({
      assistant,
      controller,
      host,
      mobileAccess,
      channels,
      unsubscribeSchedulePush,
      providers,
      modelCatalog,
      capabilitySetup,
    })
  } catch (error) {
    try {
      await closeStartedAssistantWebApp({
        assistant,
        host,
        mobileAccess,
        channels,
        unsubscribeSchedulePush,
      })
    } catch (cleanupError) {
      throw preservePrimaryError(error, cleanupError)
    }
    throw error
  }
}

function createAssistantWebAppHandle(request: {
  readonly assistant: StartedAssistantHost
  readonly controller: Controller
  readonly host: WebNodeHostServer
  readonly mobileAccess: LocalMobileAccessPort
  readonly channels: LocalChannelPort
  readonly unsubscribeSchedulePush?: (() => void) | undefined
  readonly providers: ReturnType<typeof createLocalProviderCommands>
  readonly modelCatalog: Awaited<ReturnType<typeof createLocalModelCatalogService>>
  readonly capabilitySetup: ReturnType<typeof createLocalCapabilitySetupCommands>
}): AssistantWebApp {
  let closePromise: Promise<void> | undefined
  return {
    ...(request.assistant.workspace === undefined ? {} : { workspace: request.assistant.workspace.port }),
    shell: request.assistant.shell,
    teamConversations: request.assistant.shell.teamConversations,
    modelEndpoints: request.assistant.shell.modelEndpoints,
    mcpSettings: request.assistant.mcpSettings,
    ...(request.assistant.skillLibrary === undefined ? {} : { skillLibrary: request.assistant.skillLibrary }),
    providers: request.providers,
    modelCatalog: request.modelCatalog,
    capabilitySetup: request.capabilitySetup,
    settings: createLocalSettingsCommands(request.assistant.shell),
    secretResolver: request.assistant.secrets.secretResolver,
    configuration: createLocalConfigurationPort(request.assistant.runtime.storage),
    attachments: request.assistant.attachments,
    resourceDeliveries: request.assistant.resourceDeliveries,
    controller: request.controller,
    host: request.host,
    mobileAccess: request.mobileAccess,
    channels: request.channels,
    url: request.host.url,
    wakeSchedules() {
      request.assistant.scheduleController.wake()
    },
    async readSnapshot() {
      const web = await request.controller.refresh()
      return {
        kind: "assistant-host.snapshot",
        url: request.host.url,
        settings: request.assistant.shell.readSettings(),
        modelEndpoints: projectLocalModelEndpoints(
          await request.assistant.shell.modelEndpoints.listModelEndpoints(),
        ),
        web,
        privacy: {
          exposesStorePath: false,
          exposesServiceBinaryPath: false,
          exposesSecrets: false,
          exposesRawStorageClient: false,
          exposesRendererMutationApi: false,
        },
      } satisfies AssistantHostSnapshot
    },
    async close() {
      closePromise ??= closeStartedAssistantWebApp({
        assistant: request.assistant,
        host: request.host,
        mobileAccess: request.mobileAccess,
        channels: request.channels,
        unsubscribeSchedulePush: request.unsubscribeSchedulePush,
      })
      return await closePromise
    },
  }
}

function createLocalConfigurationPort(
  storage: StartedAssistantHost["runtime"]["storage"],
): LocalConfigurationPort {
  return {
    getConfig: async (key) => await storage.getConfig(key),
    getConfigEntry: async (key) => await storage.getConfigEntry(key),
    listConfigEntries: async (request) =>
      await storage.listConfigEntries(request),
    compareAndApplyConfigMutations: async (request) =>
      await storage.compareAndApplyConfigMutations(request),
  }
}

function createLocalSettingsCommands(
  shell: StartedAssistantHost["shell"],
): LocalSettingsCommands {
  return {
    readSettings: () => shell.readSettings(),
    selectSession: async (request) => await shell.selectSession(request),
    setLayout: async (request) => await shell.setLayout(request),
    setMode: async (request) => await shell.setMode(request),
    updatePreferences: async (request) =>
      await shell.updatePreferences(request),
  }
}

async function closeStartedAssistantWebApp(request: {
  readonly assistant: StartedAssistantHost
  readonly host: WebNodeHostServer | undefined
  readonly mobileAccess: LocalMobileAccessPort | undefined
  readonly channels?: LocalChannelPort | undefined
  readonly unsubscribeSchedulePush?: (() => void) | undefined
}): Promise<void> {
  let firstError: unknown
  try {
    request.unsubscribeSchedulePush?.()
  } catch (error) {
    firstError = error
  }
  try {
    await request.channels?.close()
  } catch (error) {
    firstError ??= error
  }
  try {
    await request.mobileAccess?.close()
  } catch (error) {
    firstError ??= error
  }
  try {
    await request.host?.close()
  } catch (error) {
    firstError ??= error
  }
  try {
    await closeStartedAssistantHost(request.assistant)
  } catch (error) {
    firstError ??= error
  }
  if (firstError !== undefined) throw firstError
}
