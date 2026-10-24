import type {
  WanexAppProviderMutationCoordinator
} from "@wanex/app/provider-mutation"
import type {
  ConversationModelResolver,
  ModelEndpointReadModel,
  Shell
} from "@wanex/assistant"
import {
  inferProviderPresetId,
  resolveCredentialEndpoints
} from "@wanex/assistant"
import type {
  LocalConfiguredProviderListReadModel,
  LocalConfiguredProviderReadModel,
  LocalProviderCommands
} from "../model.js"
import { normalizeReasoningTemplate } from "@wanex/app/provider-mutation"
import { captureReasoningEndpoints, commitReasoningRefresh, templateReasoning, type ReasoningStorage } from "./reasoning-refresh.js"
import { ReasoningDiscoveryCache, reasoningDiscoveryScope } from "./reasoning-discovery.js"
import { resolveModelDiscoveryIdentity } from "./model-discovery-connection.js"
import { parseProviderModelDiscoveryRequest } from "./model-discovery-input.js"
import { normalizeLocalModelEndpoint } from "./endpoints.js"
import { createProviderModelDiscovery } from "./model-discovery.js"
import type { ProviderModelDiscoveryIdentityOwner } from "./model-discovery-connection.js"
import type { LocalModelCatalogResolver } from "./catalog/resolver.js"

export function createLocalProviderCommands(options: {
  readonly shell: Shell
  readonly modelResolver: ConversationModelResolver &
    Partial<Pick<LocalModelCatalogResolver, "isConversationModelCandidate">>
  readonly reasoningStorage?: ReasoningStorage
  readonly mutationCoordinator: WanexAppProviderMutationCoordinator
  readonly discovery?: Pick<ProviderModelDiscoveryIdentityOwner, "storage" | "secretResolver">
}): LocalProviderCommands {
  const reasoningCache = new ReasoningDiscoveryCache()
  const listProviders = async () => {
    const configured = await readConfiguredProviders(options.shell)
    return {
      ...configured,
      providers: configured.providers.filter((provider) => !isMediaProvider(provider))
    }
  }
  const discoverModels = options.discovery === undefined ? undefined : createProviderModelDiscovery({ ...options.discovery, modelEndpoints: options.shell.modelEndpoints, rememberReasoning: (scope, models) => reasoningCache.remember(scope, models) })
  return {
    ...(options.reasoningStorage === undefined || discoverModels === undefined || options.discovery === undefined ? {} : {
      async refreshReasoning(request: { readonly connectionId: string }) {
        const provider = (await listProviders()).providers.find(provider => provider.connectionId === request.connectionId)
        if (provider?.presetId === undefined) throw new Error("provider reasoning refresh is unavailable")
        const captured = await captureReasoningEndpoints(options.reasoningStorage!, provider.endpoints.filter(endpoint => endpoint.model.operations.includes("conversation")))
        const input = parseProviderModelDiscoveryRequest({ connectionId: request.connectionId, presetId: provider.presetId, ...(provider.presetId === "openai-compatible" ? { baseUrl: provider.baseUrl } : {}) })
        const identity = await resolveModelDiscoveryIdentity({ ...options.discovery!, modelEndpoints: options.shell.modelEndpoints }, input, new AbortController().signal)
        const models = await discoverModels(input)
        await identity.verify()
        const scope = reasoningDiscoveryScope(input.presetId, input.baseUrl, identity.credential)
        const result = await commitReasoningRefresh(options.reasoningStorage!, captured, (endpoint, state) => {
          if (!models.models.some(model => model.id === endpoint.model.id)) return undefined
          const declared = reasoningCache.read(scope, endpoint.model.id)
          if (declared !== undefined) return declared ?? undefined
          return state.template !== undefined ? templateReasoning(options.modelResolver, state) : provider.presetId === "openai-compatible" ? undefined : options.modelResolver.resolveConversationModel(provider.presetId!, endpoint.model.id).reasoning
        })
        return { kind: "assistant-host.reasoning-refreshed" as const, ...result }
      }
    }),
    ...(options.discovery === undefined ? {} : {
      discoverModels: createProviderModelDiscovery({
        ...options.discovery,
        modelEndpoints: options.shell.modelEndpoints,
        rememberReasoning: (scope, models) => reasoningCache.remember(scope, models),
        ...(options.modelResolver.isConversationModelCandidate === undefined ? {} : {
          candidateCatalog: {
            isConversationModelCandidate:
              options.modelResolver.isConversationModelCandidate.bind(options.modelResolver)
          }
        })
      })
    }),
    listProviders,
    async saveProvider(request) {
      const resolved = resolveCredentialEndpoints(
        request,
        options.modelResolver
      )
      const configured = await readConfiguredProviders(options.shell)
      const existing = configured.providers.find(
        (provider) => provider.connectionId === resolved.connectionId
      )
      if (request.connectionId === undefined) {
        if (existing !== undefined) {
          throw new Error("provider connection is already configured")
        }
      } else {
        const connectionId = normalizeConnectionId(request.connectionId)
        if (connectionId !== resolved.connectionId) {
          throw new Error("provider connection identity cannot be changed")
        }
        if (existing === undefined) {
          throw new Error("provider connection is not configured")
        }
      }

      const previous = (await options.shell.modelEndpoints.listModelEndpoints()).endpoints.find(endpoint => endpoint.id === resolved.conversationEndpoint.id && endpoint.model.id === request.conversationModelId)
      const template = request.conversationReasoningTemplate === undefined ? previous?.reasoningTemplate : request.conversationReasoningTemplate === null ? undefined : normalizeReasoningTemplate(request.conversationReasoningTemplate)
      if (request.conversationReasoningTemplate != null && templateReasoning(options.modelResolver, template === undefined ? {} : { template }) === undefined && JSON.stringify(template) !== JSON.stringify(previous?.reasoningTemplate)) throw new Error("reasoning template is unavailable or incompatible")
      let reasoning = template === undefined ? resolved.conversationEndpoint.model.reasoning : templateReasoning(options.modelResolver, { template })
      if ((request.presetId === "openai-compatible" || request.presetId === "deepseek") && options.discovery !== undefined) {
        const discoveryRequest = parseProviderModelDiscoveryRequest({ presetId: request.presetId, ...(request.baseUrl === undefined ? {} : { baseUrl: request.baseUrl }), ...(request.connectionId === undefined ? {} : { connectionId: request.connectionId }), ...(request.credential === undefined ? {} : { credential: request.credential }) })
        const identity = await resolveModelDiscoveryIdentity({ ...options.discovery, modelEndpoints: options.shell.modelEndpoints }, discoveryRequest, new AbortController().signal)
        const scope = reasoningDiscoveryScope(request.presetId, discoveryRequest.baseUrl, identity.credential)
        const declared = reasoningCache.read(scope, request.conversationModelId)
        if (declared !== undefined) reasoning = declared ?? undefined
        await identity.verify()
        // No refresh/credential change: preserve the admitted declaration for the same connection/model.
        const prior = existing?.endpoints.find(endpoint => endpoint.id === resolved.conversationEndpoint.id && endpoint.model.id === request.conversationModelId)
        if (reasoning === undefined && !reasoningCache.has(scope) && request.credential === undefined) reasoning = request.conversationReasoning === "automatic" && prior?.model.reasoning?.source === "custom" ? undefined : prior?.model.reasoning
      }
      if (request.conversationReasoning !== undefined && request.conversationReasoning !== "automatic") reasoning = resolved.conversationEndpoint.model.reasoning
      if (request.conversationReasoning === undefined && request.credential === undefined) {
        const manual = existing?.endpoints.find(endpoint => endpoint.model.id === request.conversationModelId)?.model.reasoning
        if (manual?.source === "custom") reasoning = manual
      }
      const prior = (await options.shell.modelEndpoints.listModelEndpoints()).endpoints.find(endpoint => endpoint.id === resolved.conversationEndpoint.id && endpoint.model.id === request.conversationModelId)
      const selected = prior?.reasoningOptionId
      const conversationEndpoint = normalizeLocalModelEndpoint({
        ...resolved.conversationEndpoint,
        ...(selected === undefined || !reasoning?.options.some(option => option.id === selected) ? {} : { reasoningOptionId: selected }),
        model: { ...resolved.conversationEndpoint.model,
          ...(reasoning === undefined ? {} : { reasoning, features: [...new Set([...resolved.conversationEndpoint.model.features, ...(reasoning.kind === "disabled" ? [] : ["reasoning" as const])])] }) }
      })
      const imageEndpoint = resolved.imageGenerationEndpoint === undefined
        ? undefined
        : normalizeLocalModelEndpoint(
            resolved.imageGenerationEndpoint
          )
      const committed = await options.mutationCoordinator.replace({
        connectionId: resolved.connectionId,
        ...(request.conversationReasoningTemplate === undefined ? {} : { reasoningTemplates: [{ endpointId: conversationEndpoint.id, template: request.conversationReasoningTemplate }] }),
        modelEndpoints: [
          conversationEndpoint,
          ...(imageEndpoint === undefined ? [] : [imageEndpoint])
        ],
        ...(request.credential === undefined
          ? {}
          : { credential: request.credential }),
        ...(request.makeConversationActive === false
          ? { activateByDefault: false }
          : request.makeConversationActive === true
            ? { makeActiveEndpointId: conversationEndpoint.id }
            : { activateByDefault: true })
      })
      const providers = await listProviders()
      const provider = providers.providers.find(
        (candidate) => candidate.connectionId === resolved.connectionId
      )
      if (provider === undefined) {
        throw new Error("saved provider connection is missing")
      }
      return {
        kind: "assistant-host.provider.saved",
        provider,
        readiness: (await options.shell.readHome()).providerReadiness,
        credentialCleanupPending: committed.credentialCleanupPending
      }
    },
    async removeProvider(request) {
      const connectionId = normalizeConnectionId(request.connectionId)
      const configured = await readConfiguredProviders(options.shell)
      const existing = configured.providers.find(
        (provider) => provider.connectionId === connectionId
      )
      if (existing !== undefined && isMediaProvider(existing)) {
        throw new Error("media provider connections must use media provider management")
      }
      const removed = await options.mutationCoordinator.remove({ connectionId })
      return {
        kind: "assistant-host.provider.removed",
        connectionId,
        removedEndpointIds: removed.removedEndpointIds,
        readiness: (await options.shell.readHome()).providerReadiness,
        credentialCleanupPending: removed.credentialCleanupPending
      }
    }
  }
}

export async function readConfiguredProviders(
  shell: Shell
): Promise<LocalConfiguredProviderListReadModel> {
  const listed = await shell.modelEndpoints.listModelEndpoints()
  const groups = new Map<string, ModelEndpointReadModel[]>()
  for (const endpoint of listed.endpoints) {
    const group = groups.get(endpoint.connection.id) ?? []
    group.push(endpoint)
    groups.set(endpoint.connection.id, group)
  }
  return {
    kind: "assistant-host.configured-provider-list",
    providers: [...groups.entries()]
      .map(([connectionId, endpoints]) => projectConfiguredProvider(
        connectionId,
        endpoints
      ))
      .sort((left, right) => left.connectionId.localeCompare(right.connectionId))
  }
}

export function isMediaProvider(
  provider: LocalConfiguredProviderReadModel
): boolean {
  const mediaProtocols = new Set([
    "openai-images",
    "gemini-image",
    "volcengine-seedream",
    "openrouter-images"
  ])
  return provider.endpoints.length > 0 && provider.endpoints.every(
    (endpoint) => mediaProtocols.has(endpoint.protocol.id) &&
      endpoint.model.operations.length === 1 &&
      endpoint.model.operations[0] === "image.generate"
  )
}

function projectConfiguredProvider(
  connectionId: string,
  endpoints: readonly ModelEndpointReadModel[]
): LocalConfiguredProviderReadModel {
  const first = endpoints[0]
  if (first === undefined) {
    throw new Error("configured provider must contain an endpoint")
  }
  if (endpoints.some(
    (endpoint) =>
      endpoint.connection.id !== connectionId ||
      endpoint.connection.providerId !== first.connection.providerId ||
      endpoint.connection.baseUrl !== first.connection.baseUrl
  )) {
    throw new Error("configured provider connection metadata is inconsistent")
  }
  const presetId = inferProviderPresetId(first.connection)
  return {
    connectionId,
    providerId: first.connection.providerId,
    ...(presetId === undefined ? {} : { presetId }),
    ...(first.connection.baseUrl === undefined
      ? {}
      : { baseUrl: first.connection.baseUrl }),
    credentialConfigured: endpoints.every(
      (endpoint) => endpoint.credentialConfigured
    ),
    active: endpoints.some((endpoint) => endpoint.active),
    endpoints: endpoints
      .map((endpoint) => ({
        id: endpoint.id,
        ...(endpoint.reasoningTemplate === undefined ? {} : { reasoningTemplate: endpoint.reasoningTemplate }),
        protocol: endpoint.protocol,
        model: endpoint.model,
        active: endpoint.active
      }))
      .sort((left, right) => left.id.localeCompare(right.id))
  }
}

function normalizeConnectionId(value: string): string {
  const normalized = value.trim()
  if (normalized.length === 0 || Buffer.byteLength(normalized, "utf8") > 256) {
    throw new Error("provider connection ID must contain 1 to 256 bytes")
  }
  return normalized
}
