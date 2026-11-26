import type { ModelDescriptor } from "@wanex/protocol"
import {
  unresolvedConversationModel,
  type ConversationModelResolver
} from "@wanex/assistant"
import { BUNDLED_LOCAL_MODEL_CATALOG } from "./snapshot.generated.js"
import { hasOfficialCandidateExclusion } from "./candidate-evidence.js"
import type {
  LocalCatalogProviderId,
  LocalModelCatalog
} from "./types.js"

export const LOCAL_MODEL_SUGGESTION_LIMIT = 512

export class LocalModelCatalogResolver
  implements ConversationModelResolver {
  private cached: LocalModelCatalog | undefined

  constructor(
    private readonly bundled: LocalModelCatalog =
      BUNDLED_LOCAL_MODEL_CATALOG
  ) {}

  replaceCache(catalog: LocalModelCatalog | undefined): void {
    this.cached = catalog
  }

  resolveConversationModel(
    providerId: LocalCatalogProviderId,
    modelId: string
  ): ModelDescriptor {
    const normalizedModelId = requireModelId(modelId)
    const source = this.cached?.providers[providerId]?.[normalizedModelId] === undefined
      ? this.bundled
      : this.cached
    const entry = source.providers[providerId]?.[normalizedModelId]
    if (entry === undefined) {
      return unresolvedConversationModel(providerId, normalizedModelId)
    }
    const cachedEntry = this.cached?.providers[providerId]?.[normalizedModelId]
    const reasoning = this.cached?.providers[providerId] === undefined ? entry.reasoning : cachedEntry === undefined ? undefined : cachedEntry.reasoningKnown === true || cachedEntry.reasoning !== undefined ? cachedEntry.reasoning : this.bundled.providers[providerId]?.[normalizedModelId]?.reasoning
    return {
      id: entry.id,
      operations: ["conversation"],
      inputModalities: entry.inputModalities,
      outputModalities: entry.outputModalities,
      features: entry.features,
      ...(reasoning === undefined || !entry.features.includes("reasoning") ? {} : { reasoning }),
      ...(entry.limits === undefined ? {} : { limits: entry.limits }),
      ...(entry.behavior === undefined ? {} : { behavior: entry.behavior }),
      catalog: {
        source: source.source,
        catalogId: `${source.catalogId}/${providerId}`,
        revision: source.revision
      }
    }
  }

  listReasoningTemplates(): readonly { readonly providerId: "openai" | "deepseek"; readonly modelId: string }[] {
    return (["openai", "deepseek"] as const).flatMap(providerId => this.listConversationModelIds(providerId).flatMap(modelId => {
      const capability = this.resolveConversationModel(providerId, modelId).reasoning
      return capability !== undefined && ["openai-effort", "deepseek-effort"].includes(capability.kind) ? [{ providerId, modelId }] : []
    }))
  }

  listConversationModelIds(
    providerId: LocalCatalogProviderId
  ): readonly string[] {
    // A validated refresh replaces suggestions, even when its provider is empty.
    // Descriptor resolution above deliberately retains its bundled fallback.
    const source = this.cached ?? this.bundled
    return Object.keys(source.providers[providerId] ?? {}).sort()
      .filter((modelId) => this.isConversationModelCandidate(providerId, modelId))
      .slice(0, LOCAL_MODEL_SUGGESTION_LIMIT)
  }

  isConversationModelCandidate(
    providerId: LocalCatalogProviderId,
    modelId: string
  ): boolean {
    if (hasOfficialCandidateExclusion(providerId, modelId)) return false
    // Missing metadata in an older cache is not evidence against a bundled
    // exclusion. This affects suggestions only, never descriptor precedence.
    return [this.cached, this.bundled].every((catalog) => {
      const candidate = catalog?.providers[providerId]?.[modelId]?.candidate
      return candidate?.purpose === undefined && candidate?.lifecycle === undefined
    })
  }
}

function requireModelId(value: string): string {
  const normalized = value.trim()
  if (normalized.length === 0 || Buffer.byteLength(normalized, "utf8") > 256) {
    throw new Error("conversation model ID must contain 1 to 256 bytes")
  }
  return normalized
}
