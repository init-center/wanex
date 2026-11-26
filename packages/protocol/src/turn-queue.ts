import type { SessionInputRecord, SessionTurnRecord } from "./session.js"

export interface SessionTurnQueueItem {
  readonly input: SessionInputRecord
  readonly turn: SessionTurnRecord
  readonly revision: number
  readonly mutable: boolean
}

export interface SessionTurnQueueSnapshot {
  readonly items: readonly SessionTurnQueueItem[]
  readonly current?: SessionTurnRecord
  readonly lookupRegeneratable?: boolean
  readonly lookup?: SessionTurnQueueItem
  readonly receipt?: {
    readonly fingerprint: string
    readonly value: MutateSessionTurnQueueReceipt
  }
}

export interface ReadSessionTurnQueueRequest {
  readonly sessionId: string
  readonly lookupTurnId?: string
  readonly requestId?: string
}

export interface MutateSessionTurnQueueRequest {
  readonly sessionId: string
  readonly turnId: string
  readonly inputId: string
  readonly jobId: string
  readonly expectedRevision: number
  readonly requestId: string
  readonly requestFingerprint: string
  readonly action: "edit" | "remove" | "steer"
  readonly text?: string
  readonly expectedTurnId?: string
  readonly expectedAttemptId?: string
}

export interface MutateSessionTurnQueueReceipt {
  readonly status:
    | "applied"
    | "not_queued"
    | "revision_conflict"
    | "target_changed"
    | "unsupported_content"
    | "steering_pending"
  readonly item?: SessionTurnQueueItem
}
