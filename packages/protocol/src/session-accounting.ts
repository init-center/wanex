import type { JsonValue } from "./json.js"

/** A derived read model never grants execution authority. Its source clock is
 * maintained in the same transactions as the underlying session records. */
export interface ReadSessionAccountingRequest {
  readonly sessionId: string
  readonly version: number
  readonly changes?: boolean
  readonly afterRevision?: number
  readonly expectedRevision?: number
}

export interface SessionAccountingCheckpoint {
  readonly revision: number
  readonly contextRevision: number
  readonly summary: JsonValue
  readonly state?: JsonValue
}

/** Compact source evidence, never message bodies, tool arguments or credentials.
 * The domain owning a read model validates and folds these source values. */
export interface SessionAccountingChange {
  readonly revision: number
  readonly kind: "turn" | "invocation" | "tool" | "call"
  readonly id: string
  readonly value: JsonValue
}

export interface SessionAccountingSnapshot {
  readonly sessionId: string
  readonly revision: number
  readonly contextRevision: number
  readonly resetRevision: number
  readonly hasUsage: boolean
  readonly checkpoint?: SessionAccountingCheckpoint
  /** Absent for a summary-only read or a changed expected revision. */
  readonly changes?: readonly SessionAccountingChange[]
  readonly throughRevision?: number
  readonly hasMore?: boolean
}

export interface CheckpointSessionAccountingRequest {
  readonly sessionId: string
  readonly version: number
  readonly expectedRevision: number
  readonly contextRevision: number
  readonly summary: JsonValue
  readonly state: JsonValue
}

export interface ReadUsageSummaryRequest {
  readonly sinceMs?: number
  readonly untilMs?: number
}

export interface UsageTotals {
  readonly requests: number
  readonly sessions: number
  readonly inputTokens: number
  readonly outputTokens: number
  readonly totalTokens: number
  readonly cacheReadTokens: number
  readonly cacheWriteTokens: number
  readonly reasoningTokens: number
}

export interface UsageModelBreakdown {
  readonly providerId: string
  readonly modelId: string
  readonly requests: number
  readonly inputTokens: number
  readonly outputTokens: number
  readonly totalTokens: number
  readonly cacheReadTokens: number
  readonly cacheWriteTokens: number
  readonly reasoningTokens: number
}

export interface UsageDayBreakdown {
  readonly day: string
  readonly requests: number
  readonly inputTokens: number
  readonly outputTokens: number
  readonly totalTokens: number
}

export interface UsageSummaryReadModel {
  readonly sinceMs?: number
  readonly untilMs?: number
  readonly totals: UsageTotals
  readonly byModel: readonly UsageModelBreakdown[]
  readonly byDay: readonly UsageDayBreakdown[]
}
