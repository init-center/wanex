import type {
  WorkspaceChangeOperationRecord,
  WorkspaceChangeProposalOperationRecord,
  WorkspaceChangeProposalRecord,
  WorkspaceChangeSetRecord,
  WorkspaceChangeSetReceipt,
  WorkspaceChangeTransactionAttemptRecord,
  WorkspaceChangeTransactionFileRecord,
  WorkspaceChangeTransactionRecord,
  WorkspaceChangeTransactionRecoveryDecision,
  WorkspaceTaskAttemptRecord,
  WorkspaceTaskRunRecord,
} from "@wanex/protocol";
import { expectOneOf } from "./codec-common.js";

export const expectWorkspaceChangeSetState = (value: unknown, name: string): WorkspaceChangeSetRecord["currentState"] =>
  expectOneOf(value, name, "workspace changeset state", [
    "submitted", "applied", "already_applied", "conflicted", "undone", "undo_conflicted",
  ]);

export const expectWorkspaceTaskRunState = (value: unknown, name: string): WorkspaceTaskRunRecord["state"] =>
  expectOneOf(value, name, "workspace task run state", [
    "preparing", "active", "collecting", "proposed", "releasing", "released", "attention",
  ]);

export const expectWorkspaceTaskAttemptState = (value: unknown, name: string): WorkspaceTaskAttemptRecord["state"] =>
  expectOneOf(value, name, "workspace task attempt state", ["active", "completed", "failed", "expired"]);

export const expectWorkspaceChangeOperationKind = (value: unknown, name: string): WorkspaceChangeOperationRecord["operation"] =>
  expectOneOf(value, name, "workspace change operation", ["apply", "undo"]);

export const expectWorkspaceChangeProposalState = (value: unknown, name: string): WorkspaceChangeProposalRecord["state"] =>
  expectOneOf(value, name, "workspace change proposal state", [
    "open", "approved", "rejected", "withdrawn", "apply_requested", "applying", "applied", "apply_failed", "recovery_required",
  ]);

export const expectWorkspaceChangeProposalOperationKind = (value: unknown, name: string): WorkspaceChangeProposalOperationRecord["operation"] =>
  expectOneOf(value, name, "workspace change proposal operation", ["approve", "reject", "withdraw", "request_apply"]);

export const expectWorkspaceChangeApplyStatus = (value: unknown, name: string): WorkspaceChangeSetReceipt["status"] =>
  expectOneOf(value, name, "workspace change status", ["applied", "already_applied", "conflicted"]);

export const expectWorkspaceChangeTransactionState = (value: unknown, name: string): WorkspaceChangeTransactionRecord["state"] =>
  expectOneOf(value, name, "workspace transaction state", [
    "planning", "prepared", "committing", "applied", "rolled_back", "recovery_required",
  ]);

export const expectWorkspaceChangeTransactionFileState = (value: unknown, name: string): WorkspaceChangeTransactionFileRecord["state"] =>
  expectOneOf(value, name, "workspace transaction file state", ["pending", "prepared", "committed"]);

export const expectWorkspaceChangeTransactionAttemptState = (value: unknown, name: string): WorkspaceChangeTransactionAttemptRecord["state"] =>
  expectOneOf(value, name, "workspace transaction attempt state", ["active", "completed", "failed"]);

export const expectWorkspaceChangeTransactionRecoveryDecision = (value: unknown, name: string): WorkspaceChangeTransactionRecoveryDecision =>
  expectOneOf(value, name, "workspace transaction recovery decision", [
    "rollback_noop", "finish_forward", "finalize", "attention",
  ]);
