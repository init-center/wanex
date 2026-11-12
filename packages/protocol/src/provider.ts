import type { ModelReasoning } from "./model-reasoning.js"
import type { JsonValue } from "./json.js"
import type { ModelOptionDescriptor } from "./model-options.js"
import type { RuntimeEventScope } from "./event-types.js"

/** Inclusive, provider-reported counts. Cache is part of input; reasoning is part of output. */
export interface ProviderTokenCounts {
  readonly inputTokens?: number
  readonly outputTokens?: number
  readonly reasoningTokens?: number
  readonly cacheReadTokens?: number
  readonly cacheWriteTokens?: number
}

/** Accounting ownership does not add these messages to an auxiliary call's prompt. */
export interface ProviderCallAttribution {
  readonly scope: RuntimeEventScope
  readonly purpose: string
  readonly operationId?: string
}

export interface ProviderCallRecord extends ProviderCallAttribution {
  readonly callId: string
  readonly protocolId: string
  readonly providerId: string
  readonly modelId: string
  readonly state: "started" | "completed" | "failed"
  readonly startedAt: number
  readonly finishedAt?: number
  readonly counts: ProviderTokenCounts
  readonly finishReason?: string
}

export interface ProviderState {
  readonly providerId: string
  readonly modelId: string
  readonly stateKind:
    | "reasoning"
    | "thinking"
    | "tool_replay"
    | "response_id"
    | "opaque"
  readonly replayPolicy: "required" | "optional" | "forbidden"
  readonly payload: JsonValue
}

export interface ProviderConnection {
  readonly id: string
  readonly providerId: string
  readonly baseUrl?: string
  readonly secretRef?: string
}

export interface ProviderProtocolDescriptor {
  readonly id: string
  readonly version?: string
}

export type ModelOperation =
  | "conversation"
  | "image.generate"
  | "video.generate"
  | "audio.transcribe"
  | "audio.synthesize"

export type ModelInputModality =
  | "text"
  | "image"
  | "audio"
  | "video"
  | "document"

export type ModelOutputModality = "text" | "image" | "audio" | "video"

export type ModelFeature =
  | "tool_calling"
  | "parallel_tool_calls"
  | "reasoning"

export interface ModelLimits {
  readonly contextWindowTokens?: number
  readonly maxInputTokens?: number
  readonly maxOutputTokens?: number
  readonly maxInputResources?: number
}

export interface ModelBehavior {
  readonly reasoningReplay?: "optional" | "required" | "forbidden"
}

export interface ModelCatalogProvenance {
  readonly source: "builtin" | "provider" | "custom"
  readonly catalogId: string
  readonly revision: string
}

export interface ModelDescriptor {
  readonly id: string
  readonly operations: readonly ModelOperation[]
  readonly inputModalities: readonly ModelInputModality[]
  readonly outputModalities: readonly ModelOutputModality[]
  readonly features: readonly ModelFeature[]
  readonly reasoning?: ModelReasoning
  readonly generationOptions?: readonly ModelOptionDescriptor[]
  readonly limits?: ModelLimits
  readonly behavior?: ModelBehavior
  readonly catalog: ModelCatalogProvenance
}

export interface ModelCapabilityRequirement {
  readonly operation: ModelOperation
  readonly inputModalities: readonly ModelInputModality[]
  readonly outputModalities: readonly ModelOutputModality[]
  readonly features: readonly ModelFeature[]
}

export interface ModelEndpoint {
  readonly reasoningOptionId?: string
  readonly id: string
  readonly connection: ProviderConnection
  readonly protocol: ProviderProtocolDescriptor
  readonly model: ModelDescriptor
}
