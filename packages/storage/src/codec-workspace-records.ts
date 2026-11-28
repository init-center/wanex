import type {
  JsonValue,
  WorkspaceChangeOperationRecord,
  WorkspaceChangeProposalApplyAttemptRecord,
  WorkspaceChangeProposalApplyClaimResult,
  WorkspaceChangeProposalApplySettlement,
  WorkspaceChangeProposalOperationRecord,
  WorkspaceChangeProposalRecord,
  WorkspaceChangeProposalRecoveryResult,
  WorkspaceChangeSetRecord,
  WorkspaceChangeTransactionAttemptRecord,
  WorkspaceChangeTransactionClaimResult,
  WorkspaceChangeTransactionFileRecord,
  WorkspaceChangeTransactionFinalization,
  WorkspaceChangeTransactionReconciliation,
  WorkspaceChangeTransactionRecord,
  WorkspaceChangeTransactionSnapshot,
} from "@wanex/protocol";

import { isRecord, rpcRecord, withOptionalFields } from "./codec-common.js";
import {
  expectWorkspaceChangeApplyStatus,
  expectWorkspaceChangeOperationKind,
  expectWorkspaceChangeProposalOperationKind,
  expectWorkspaceChangeProposalState,
  expectWorkspaceChangeSetState,
  expectWorkspaceChangeTransactionAttemptState,
  expectWorkspaceChangeTransactionFileState,
  expectWorkspaceChangeTransactionRecoveryDecision,
  expectWorkspaceChangeTransactionState,
  workspaceChangeReceiptFromJson,
  workspaceChangeSetFromJson,
} from "./codec-workspace-values.js";

const PROPOSAL_APPLY_ATTEMPT_STATES = ["active", "applied", "failed", "recovery_required"] as const;
const PROPOSAL_APPLY_CLAIM_STATUSES = [
  "claimed",
  "busy",
  "recovery_required",
  "not_ready",
  "already_terminal",
] as const;
const PROPOSAL_RECOVERY_STATUSES = ["marked", "not_due", "unchanged"] as const;
const TRANSACTION_OPERATIONS = ["apply", "undo"] as const;
const TRANSACTION_SOURCE_KINDS = ["proposal", "tool", "host"] as const;
const TRANSACTION_ATTEMPT_KINDS = ["execution", "recovery"] as const;
const TRANSACTION_CLAIM_STATUSES = [
  "claimed",
  "busy",
  "recovery_required",
  "already_terminal",
] as const;

export function fromRpcWorkspaceChangeSetRecord(value: JsonValue): WorkspaceChangeSetRecord {
  const r = rpcRecord(value, "workspace_changeset", "workspace changeset");
  return withOptionalFields(
    {
      id: r.str("id"),
      workspaceId: r.str("workspace_id"),
      principalId: r.str("principal_id"),
      changeSet: r.field("changeset", workspaceChangeSetFromJson),
      currentState: expectWorkspaceChangeSetState(r.raw.current_state, "workspace_changeset.current_state"),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at"),
    },
    { title: r.optStr("title"), baseRevision: r.optStr("base_revision") },
  );
}

export function fromRpcWorkspaceChangeOperationRecord(
  value: JsonValue,
): WorkspaceChangeOperationRecord {
  const r = rpcRecord(value, "workspace_change_operation", "workspace change operation");
  return {
    id: r.str("id"),
    changeSetId: r.str("changeset_id"),
    operation: expectWorkspaceChangeOperationKind(r.raw.operation, "workspace_change_operation.operation"),
    status: expectWorkspaceChangeApplyStatus(r.raw.status, "workspace_change_operation.status"),
    receipt: r.field("receipt", workspaceChangeReceiptFromJson),
    createdAt: r.num("created_at"),
  };
}

export function fromRpcWorkspaceChangeProposalRecord(
  value: JsonValue,
): WorkspaceChangeProposalRecord {
  const r = rpcRecord(value, "workspace_change_proposal", "workspace change proposal");
  return withOptionalFields(
    {
      id: r.str("id"),
      workspaceId: r.str("workspace_id"),
      changeSetId: r.str("changeset_id"),
      principalId: r.str("principal_id"),
      state: expectWorkspaceChangeProposalState(r.raw.state, "workspace_change_proposal.state"),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at"),
    },
    {
      title: r.optStr("title"),
      summary: r.optStr("summary"),
      metadata: r.optJson("metadata"),
      closedAt: r.optNum("closed_at"),
    },
  );
}

export function fromRpcWorkspaceChangeProposalOperationRecord(
  value: JsonValue,
): WorkspaceChangeProposalOperationRecord {
  const r = rpcRecord(
    value,
    "workspace_change_proposal_operation",
    "workspace change proposal operation",
  );
  return withOptionalFields(
    {
      id: r.str("id"),
      proposalId: r.str("proposal_id"),
      operation: expectWorkspaceChangeProposalOperationKind(
        r.raw.operation,
        "workspace_change_proposal_operation.operation",
      ),
      actorId: r.str("actor_id"),
      fromState: expectWorkspaceChangeProposalState(
        r.raw.from_state,
        "workspace_change_proposal_operation.from_state",
      ),
      toState: expectWorkspaceChangeProposalState(
        r.raw.to_state,
        "workspace_change_proposal_operation.to_state",
      ),
      createdAt: r.num("created_at"),
    },
    { reason: r.optStr("reason"), metadata: r.optJson("metadata") },
  );
}

export function fromRpcWorkspaceChangeProposalApplyAttemptRecord(
  value: JsonValue,
): WorkspaceChangeProposalApplyAttemptRecord {
  const r = rpcRecord(
    value,
    "workspace_change_proposal_apply_attempt",
    "workspace change proposal apply attempt",
  );
  return withOptionalFields(
    {
      id: r.str("id"),
      proposalId: r.str("proposal_id"),
      ownerId: r.str("owner_id"),
      state: r.oneOf("state", "workspace proposal apply attempt state", PROPOSAL_APPLY_ATTEMPT_STATES),
      leaseExpiresAt: r.num("lease_expires_at"),
      claimedAt: r.num("claimed_at"),
      updatedAt: r.num("updated_at"),
    },
    {
      workspaceOperationId: r.optStr("workspace_operation_id"),
      metadata: r.optJson("metadata"),
      failure: r.optJson("failure"),
      finishedAt: r.optNum("finished_at"),
    },
  );
}

export function fromRpcWorkspaceChangeProposalApplyClaimResult(
  value: JsonValue,
): WorkspaceChangeProposalApplyClaimResult {
  const r = rpcRecord(value, "workspace_apply_claim", "workspace proposal apply claim result");
  return withOptionalFields(
    {
      status: r.oneOf("status", "workspace proposal apply claim status", PROPOSAL_APPLY_CLAIM_STATUSES),
      proposal: r.field("proposal", fromRpcWorkspaceChangeProposalRecord),
    },
    { attempt: r.optField("attempt", fromRpcWorkspaceChangeProposalApplyAttemptRecord) },
  );
}

export function fromRpcWorkspaceChangeProposalApplySettlement(
  value: JsonValue,
): WorkspaceChangeProposalApplySettlement {
  const r = rpcRecord(value, "workspace_apply_settlement", "workspace proposal apply settlement");
  return {
    proposal: r.field("proposal", fromRpcWorkspaceChangeProposalRecord),
    attempt: r.field("attempt", fromRpcWorkspaceChangeProposalApplyAttemptRecord),
  };
}

export function fromRpcWorkspaceChangeProposalRecoveryResult(
  value: JsonValue,
): WorkspaceChangeProposalRecoveryResult {
  const r = rpcRecord(value, "workspace_apply_recovery", "workspace proposal recovery result");
  return withOptionalFields(
    {
      status: r.oneOf("status", "workspace proposal recovery status", PROPOSAL_RECOVERY_STATUSES),
      proposal: r.field("proposal", fromRpcWorkspaceChangeProposalRecord),
    },
    { attempt: r.optField("attempt", fromRpcWorkspaceChangeProposalApplyAttemptRecord) },
  );
}

export function fromRpcWorkspaceChangeTransactionRecord(
  value: JsonValue,
): WorkspaceChangeTransactionRecord {
  const r = rpcRecord(value, "workspace_transaction", "workspace transaction");
  return withOptionalFields(
    {
      id: r.str("id"),
      workspaceId: r.str("workspace_id"),
      changeSetId: r.str("changeset_id"),
      operation: r.oneOf("operation", "workspace transaction operation", TRANSACTION_OPERATIONS),
      sourceKind: r.oneOf("source_kind", "workspace transaction source kind", TRANSACTION_SOURCE_KINDS),
      sourceId: r.str("source_id"),
      idempotencyKey: r.str("idempotency_key"),
      rootIdentitySha256: r.str("root_identity_sha256"),
      state: expectWorkspaceChangeTransactionState(r.raw.state, "workspace_transaction.state"),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at"),
    },
    {
      undoSourceOperationId: r.optStr("undo_source_operation_id"),
      proposalApplyAttemptId: r.optStr("proposal_apply_attempt_id"),
      planDigest: r.optStr("plan_digest"),
      recoveryDecision: r.optField("recovery_decision", (v) =>
        expectWorkspaceChangeTransactionRecoveryDecision(v, "workspace_transaction.recovery_decision"),
      ),
      workspaceOperationId: r.optStr("workspace_operation_id"),
      failure: r.optJson("failure"),
      finishedAt: r.optNum("finished_at"),
    },
  );
}

export function fromRpcWorkspaceChangeTransactionFileRecord(
  value: JsonValue,
): WorkspaceChangeTransactionFileRecord {
  const r = rpcRecord(value, "workspace_transaction_file", "workspace transaction file");
  return withOptionalFields(
    {
      transactionId: r.str("transaction_id"),
      ordinal: r.num("ordinal"),
      path: r.str("path"),
      state: expectWorkspaceChangeTransactionFileState(r.raw.state, "workspace_transaction_file.state"),
      updatedAt: r.num("updated_at"),
    },
    {
      beforeText: r.optStr("before_text"),
      beforeSha256: r.optStr("before_sha256"),
      afterText: r.optStr("after_text"),
      afterSha256: r.optStr("after_sha256"),
    },
  );
}

export function fromRpcWorkspaceChangeTransactionAttemptRecord(
  value: JsonValue,
): WorkspaceChangeTransactionAttemptRecord {
  const r = rpcRecord(value, "workspace_transaction_attempt", "workspace transaction attempt");
  return withOptionalFields(
    {
      id: r.str("id"),
      transactionId: r.str("transaction_id"),
      ownerId: r.str("owner_id"),
      kind: r.oneOf("kind", "workspace transaction attempt kind", TRANSACTION_ATTEMPT_KINDS),
      state: expectWorkspaceChangeTransactionAttemptState(
        r.raw.state,
        "workspace_transaction_attempt.state",
      ),
      leaseExpiresAt: r.num("lease_expires_at"),
      startedAt: r.num("started_at"),
      updatedAt: r.num("updated_at"),
    },
    { failure: r.optJson("failure"), finishedAt: r.optNum("finished_at") },
  );
}

export function fromRpcWorkspaceChangeTransactionSnapshot(
  value: JsonValue,
): WorkspaceChangeTransactionSnapshot {
  if (!isRecord(value) || !Array.isArray(value.files)) {
    throw new Error("workspace transaction snapshot must contain a file array");
  }
  const r = rpcRecord(value, "workspace_transaction_snapshot");
  return withOptionalFields(
    {
      transaction: r.field("transaction", fromRpcWorkspaceChangeTransactionRecord),
      files: value.files.map(fromRpcWorkspaceChangeTransactionFileRecord),
    },
    { activeAttempt: r.optField("active_attempt", fromRpcWorkspaceChangeTransactionAttemptRecord) },
  );
}

export function fromRpcWorkspaceChangeTransactionClaimResult(
  value: JsonValue,
): WorkspaceChangeTransactionClaimResult {
  const r = rpcRecord(value, "workspace_transaction_claim", "workspace transaction claim result");
  return {
    status: r.oneOf("status", "workspace transaction claim status", TRANSACTION_CLAIM_STATUSES),
    snapshot: r.field("snapshot", fromRpcWorkspaceChangeTransactionSnapshot),
  };
}

export function fromRpcWorkspaceChangeTransactionReconciliation(
  value: JsonValue,
): WorkspaceChangeTransactionReconciliation {
  const r = rpcRecord(
    value,
    "workspace_transaction_reconciliation",
    "workspace transaction reconciliation",
  );
  return {
    decision: expectWorkspaceChangeTransactionRecoveryDecision(
      r.raw.decision,
      "workspace_transaction_reconciliation.decision",
    ),
    snapshot: r.field("snapshot", fromRpcWorkspaceChangeTransactionSnapshot),
  };
}

export function fromRpcWorkspaceChangeTransactionFinalization(
  value: JsonValue,
): WorkspaceChangeTransactionFinalization {
  const r = rpcRecord(
    value,
    "workspace_transaction_finalization",
    "workspace transaction finalization",
  );
  return withOptionalFields(
    { snapshot: r.field("snapshot", fromRpcWorkspaceChangeTransactionSnapshot) },
    {
      operation: r.optField("operation", fromRpcWorkspaceChangeOperationRecord),
      proposal: r.optField("proposal", fromRpcWorkspaceChangeProposalRecord),
      proposalAttempt: r.optField("proposal_attempt", fromRpcWorkspaceChangeProposalApplyAttemptRecord),
    },
  );
}
