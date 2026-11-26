import {
  type ForkSessionReceipt,
  type JsonValue,
  type SessionForkChildSummary,
  type SessionForkProvenance,
  type SessionRecord,
  type SessionSearchHit,
  type UsageDayBreakdown,
  type UsageModelBreakdown,
  type UsageSummaryReadModel
} from "@wanex/protocol"

import {
  expectBoolean,
  expectNumber,
  expectSessionKind,
  expectSessionStatus,
  expectString,
  isRecord,
  optionalString,
  withOptionalFields
} from "./codec-helpers.js"

export function fromRpcSessionRecord(value: JsonValue): SessionRecord {
  if (!isRecord(value)) {
    throw new Error("session record must be an object")
  }
  const record = {
    id: expectString(value.id, "session.id"),
    kind: expectSessionKind(value.kind),
    status: expectSessionStatus(value.status),
    revision: expectNumber(value.revision, "session.revision"),
    createdAt: expectNumber(value.created_at, "session.created_at"),
    updatedAt: expectNumber(value.updated_at, "session.updated_at")
  }
  return withOptionalFields(record, {
    title: optionalString(value.title, "session.title"),
    scope: sessionScope(value.scope),
    archivedAt:
      value.archived_at === null || value.archived_at === undefined
        ? undefined
        : expectNumber(value.archived_at, "session.archived_at"),
    forkedFromSessionId: optionalString(value.forked_from_session_id, "session.forked_from_session_id")
  })
}

export function fromRpcSessionForkProvenance(value: JsonValue): SessionForkProvenance {
  if (!isRecord(value)) {
    throw new Error("session fork provenance must be an object")
  }
  const sourceStatus = optionalString(value.source_session_status, "fork.source_session_status")
  const siblings: readonly SessionForkChildSummary[] | undefined = Array.isArray(value.siblings) && value.siblings.length > 0
    ? value.siblings.map((item) => {
        if (!isRecord(item)) throw new Error("fork sibling must be an object")
        return withOptionalFields(
          {
            sessionId: expectString(item.session_id, "fork.sibling.session_id"),
            status: expectSessionStatus(item.status),
            sourceMessageId: expectString(item.source_message_id, "fork.sibling.source_message_id"),
            sourceSequence: expectNumber(item.source_sequence, "fork.sibling.source_sequence"),
            createdAt: expectNumber(item.created_at, "fork.sibling.created_at")
          },
          { title: optionalString(item.title, "fork.sibling.title") }
        )
      })
    : undefined
  return withOptionalFields(
    {
      sourceSessionId: expectString(value.source_session_id, "fork.source_session_id"),
      sourceDeleted: expectBoolean(value.source_deleted, "fork.source_deleted"),
      sourceMessageId: expectString(value.source_message_id, "fork.source_message_id"),
      sourceSequence: expectNumber(value.source_sequence, "fork.source_sequence"),
      forkedMessageCount: expectNumber(value.forked_message_count, "fork.forked_message_count"),
      forkedAt: expectNumber(value.forked_at, "fork.forked_at")
    },
    {
      sourceSessionTitle: optionalString(value.source_session_title, "fork.source_session_title"),
      sourceSessionStatus: sourceStatus === undefined ? undefined : expectSessionStatus(sourceStatus),
      siblings
    }
  )
}

export function fromRpcForkSessionReceipt(value: JsonValue): ForkSessionReceipt {
  if (!isRecord(value)) {
    throw new Error("fork session receipt must be an object")
  }
  return {
    session: fromRpcSessionRecord(value.session ?? null),
    fork: fromRpcSessionForkProvenance(value.fork ?? null),
    copiedMessageCount: expectNumber(value.copied_message_count, "fork.copied_message_count"),
    repeated: expectBoolean(value.repeated, "fork.repeated")
  }
}

function sessionScope(value: JsonValue | undefined): SessionRecord["scope"] {
  if (value === null || value === undefined) return undefined
  if (!isRecord(value)) {
    throw new Error("session.scope must be an object")
  }
  return {
    kind: expectString(value.kind, "session.scope.kind"),
    id: expectString(value.id, "session.scope.id")
  }
}

export function fromRpcSessionSearchHit(value: JsonValue): SessionSearchHit {
  if (!isRecord(value)) {
    throw new Error("session search hit must be an object")
  }
  const matchedIn = expectString(value.matched_in, "session_search_hit.matched_in")
  if (matchedIn !== "title" && matchedIn !== "message" && matchedIn !== "both") {
    throw new Error(`invalid session search hit matched_in: ${matchedIn}`)
  }
  const messageRole = optionalString(value.message_role, "session_search_hit.message_role")
  if (messageRole !== undefined && messageRole !== "user" && messageRole !== "assistant") {
    throw new Error(`invalid session search hit message_role: ${messageRole}`)
  }
  const sourceKind = optionalString(value.source_kind, "session_search_hit.source_kind")
  if (sourceKind !== undefined && sourceKind !== "desktop" && sourceKind !== "channel") {
    throw new Error(`invalid session search hit source_kind: ${sourceKind}`)
  }
  return withOptionalFields(
    {
      sessionId: expectString(value.session_id, "session_search_hit.session_id"),
      title: expectString(value.title, "session_search_hit.title"),
      status: expectSessionStatus(value.status),
      revision: expectNumber(value.revision, "session_search_hit.revision"),
      updatedAt: expectNumber(value.updated_at, "session_search_hit.updated_at"),
      matchedIn
    },
    {
      snippet: optionalString(value.snippet, "session_search_hit.snippet"),
      messageId: optionalString(value.message_id, "session_search_hit.message_id"),
      messageRole,
      messageSequence:
        value.message_sequence === null || value.message_sequence === undefined
          ? undefined
          : expectNumber(value.message_sequence, "session_search_hit.message_sequence"),
      messageCreatedAt:
        value.message_created_at === null || value.message_created_at === undefined
          ? undefined
          : expectNumber(value.message_created_at, "session_search_hit.message_created_at"),
      assistantId: optionalString(value.assistant_id, "session_search_hit.assistant_id"),
      sourceKind,
      channelId: optionalString(value.channel_id, "session_search_hit.channel_id"),
      matchCount:
        value.match_count === null || value.match_count === undefined
          ? undefined
          : expectNumber(value.match_count, "session_search_hit.match_count")
    }
  )
}

export function fromRpcUsageSummary(value: JsonValue): UsageSummaryReadModel {
  if (!isRecord(value) || !isRecord(value.totals) || !Array.isArray(value.by_model) || !Array.isArray(value.by_day)) {
    throw new Error("usage summary must be an object")
  }
  const totals = {
    requests: expectNumber(value.totals.requests, "usage.totals.requests"),
    sessions: expectNumber(value.totals.sessions, "usage.totals.sessions"),
    inputTokens: expectNumber(value.totals.input_tokens, "usage.totals.input_tokens"),
    outputTokens: expectNumber(value.totals.output_tokens, "usage.totals.output_tokens"),
    totalTokens: expectNumber(value.totals.total_tokens, "usage.totals.total_tokens"),
    cacheReadTokens: expectNumber(value.totals.cache_read_tokens, "usage.totals.cache_read_tokens"),
    cacheWriteTokens: expectNumber(value.totals.cache_write_tokens, "usage.totals.cache_write_tokens"),
    reasoningTokens: expectNumber(value.totals.reasoning_tokens, "usage.totals.reasoning_tokens")
  }
  const byModel: UsageModelBreakdown[] = value.by_model.map((row) => {
    if (!isRecord(row)) throw new Error("usage.by_model item must be an object")
    return {
      providerId: expectString(row.provider_id, "usage.by_model.provider_id"),
      modelId: expectString(row.model_id, "usage.by_model.model_id"),
      requests: expectNumber(row.requests, "usage.by_model.requests"),
      inputTokens: expectNumber(row.input_tokens, "usage.by_model.input_tokens"),
      outputTokens: expectNumber(row.output_tokens, "usage.by_model.output_tokens"),
      totalTokens: expectNumber(row.total_tokens, "usage.by_model.total_tokens"),
      cacheReadTokens: expectNumber(row.cache_read_tokens, "usage.by_model.cache_read_tokens"),
      cacheWriteTokens: expectNumber(row.cache_write_tokens, "usage.by_model.cache_write_tokens"),
      reasoningTokens: expectNumber(row.reasoning_tokens, "usage.by_model.reasoning_tokens")
    }
  })
  const byDay: UsageDayBreakdown[] = value.by_day.map((row) => {
    if (!isRecord(row)) throw new Error("usage.by_day item must be an object")
    return {
      day: expectString(row.day, "usage.by_day.day"),
      requests: expectNumber(row.requests, "usage.by_day.requests"),
      inputTokens: expectNumber(row.input_tokens, "usage.by_day.input_tokens"),
      outputTokens: expectNumber(row.output_tokens, "usage.by_day.output_tokens"),
      totalTokens: expectNumber(row.total_tokens, "usage.by_day.total_tokens")
    }
  })
  return withOptionalFields(
    { totals, byModel, byDay },
    {
      sinceMs: value.since_ms === null || value.since_ms === undefined ? undefined : expectNumber(value.since_ms, "usage.since_ms"),
      untilMs: value.until_ms === null || value.until_ms === undefined ? undefined : expectNumber(value.until_ms, "usage.until_ms")
    }
  )
}
