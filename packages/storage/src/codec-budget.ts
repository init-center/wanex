import type {
  BudgetGrantRecord,
  BudgetScopeRecord,
  CommitBudgetRequest,
  JsonValue,
  RecordBudgetUsageRequest,
  RecordBudgetUsageReceipt,
  ReserveBudgetRequest
} from "@wanex/protocol"

import {
  budgetAmountToJson,
  expectBudgetAmount,
  expectBudgetGrantState,
  expectBudgetScopeKind,
  expectBudgetScopeState,
  expectBudgetWindowKind,
  isRecord,
  rpcRecord,
  withOptionalFields
} from "./codec-helpers.js"
import type {
  CommitBudgetWire,
  RecordBudgetUsageWire,
  ReserveBudgetWire
} from "./generated/storage-rpc.js"

export function toRpcReserveBudgetRequest(request: ReserveBudgetRequest): ReserveBudgetWire {
  return {
    scope: {
      kind: request.scope.kind,
      owner_id: request.scope.ownerId,
      window_kind: request.scope.windowKind ?? null
    },
    limit: budgetAmountToJson(request.limit),
    requested: budgetAmountToJson(request.requested),
    principal_id: request.principalId,
    reason: request.reason,
    idempotency_key: request.idempotencyKey,
    expires_at: request.expiresAt ?? null
  }
}

export function toRpcCommitBudgetRequest(request: CommitBudgetRequest): CommitBudgetWire {
  return { grant_id: request.grantId }
}

export function toRpcRecordBudgetUsageRequest(
  request: RecordBudgetUsageRequest
): RecordBudgetUsageWire {
  return {
    grant_id: request.grantId,
    usage: budgetAmountToJson(request.usage),
    source: request.source,
    source_id: request.sourceId,
    idempotency_key: request.idempotencyKey
  }
}

export function fromRpcRecordBudgetUsageReceipt(value: JsonValue): RecordBudgetUsageReceipt {
  if (!isRecord(value) || !isRecord(value.entry)) {
    throw new Error("budget usage receipt must contain an entry")
  }
  const e = rpcRecord(value.entry, "budget_usage_entry")
  return {
    entry: {
      id: e.str("id"),
      grantId: e.str("grant_id"),
      usage: expectBudgetAmount(e.raw.usage, "budget_usage_entry.usage"),
      source: e.str("source"),
      sourceId: e.str("source_id"),
      idempotencyKey: e.str("idempotency_key"),
      createdAt: e.num("created_at")
    },
    created: value.created === true
  }
}

export function fromRpcBudgetScopeRecord(value: JsonValue): BudgetScopeRecord {
  const r = rpcRecord(value, "budget_scope", "budget scope")
  return {
    id: r.str("id"),
    kind: expectBudgetScopeKind(r.raw.kind),
    ownerId: r.str("owner_id"),
    limit: expectBudgetAmount(r.raw.limit, "budget_scope.limit"),
    usage: expectBudgetAmount(r.raw.usage, "budget_scope.usage"),
    windowKind: expectBudgetWindowKind(r.raw.window_kind),
    state: expectBudgetScopeState(r.raw.state),
    createdAt: r.num("created_at"),
    updatedAt: r.num("updated_at")
  }
}

export function fromRpcBudgetGrantRecord(value: JsonValue): BudgetGrantRecord {
  const r = rpcRecord(value, "budget_grant", "budget grant")
  return withOptionalFields(
    {
      id: r.str("id"),
      scopeId: r.str("scope_id"),
      principalId: r.str("principal_id"),
      reason: r.str("reason"),
      requested: expectBudgetAmount(r.raw.requested, "budget_grant.requested"),
      state: expectBudgetGrantState(r.raw.state),
      idempotencyKey: r.str("idempotency_key"),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    {
      committed: r.optField("committed", (amount) =>
        expectBudgetAmount(amount, "budget_grant.committed")
      ),
      expiresAt: r.optNum("expires_at")
    }
  )
}
