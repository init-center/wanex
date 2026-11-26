import type {
  ModelReasoning,
  ModelBehavior,
  ModelFeature,
  ModelInputModality,
  ModelLimits,
  ModelOutputModality
} from "@wanex/protocol"

export const LOCAL_MODEL_CATALOG_ID = "models.dev" as const
export const LOCAL_MODEL_CATALOG_CONFIG_KEY =
  "assistant-host.model-catalog" as const

export const LOCAL_CATALOG_PROVIDER_IDS = [
  "openai",
  "anthropic",
  "deepseek",
  "google",
  "volcengine",
  "openrouter"
] as const

export type LocalCatalogProviderId =
  typeof LOCAL_CATALOG_PROVIDER_IDS[number]

export interface LocalModelCandidateMetadata {
  readonly purpose?: "non-conversation"
  readonly lifecycle?: "deprecated" | "retired"
}

export interface LocalModelCatalogEntry {
  readonly reasoningKnown?: boolean
  readonly reasoning?: ModelReasoning
  readonly id: string
  readonly inputModalities: readonly ModelInputModality[]
  readonly outputModalities: readonly ModelOutputModality[]
  readonly features: readonly ModelFeature[]
  readonly limits?: ModelLimits
  readonly behavior?: ModelBehavior
  readonly candidate?: LocalModelCandidateMetadata
}

export interface LocalModelCatalog {
  readonly kind: "assistant-host.model-catalog"
  readonly catalogId: typeof LOCAL_MODEL_CATALOG_ID
  readonly source: "builtin" | "provider"
  readonly revision: string
  readonly providers: Readonly<
    Partial<Record<
      LocalCatalogProviderId,
      Readonly<Record<string, LocalModelCatalogEntry>>
    >> & Record<"openai" | "anthropic" | "deepseek", Readonly<Record<string, LocalModelCatalogEntry>>>
  >
}
