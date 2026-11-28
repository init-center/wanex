import type {
  JsonValue,
  WorkspaceTaskAttemptRecord,
  WorkspaceTaskClaimResult,
  WorkspaceTaskRunRecord,
  WorkspaceTaskRunSnapshot,
} from "@wanex/protocol";
import { expectString, isRecord, rpcRecord, withOptionalFields } from "./codec-common.js";
import {
  expectWorkspaceTaskAttemptState,
  expectWorkspaceTaskRunState,
} from "./codec-workspace-value-enums.js";
import { readExecutionEnvironmentBinding } from "./codec-execution-environment.js";
import { requireExactKeys } from "./codec-model-evidence.js";

const TASK_ACCESS = ["read_only", "writable"] as const;
const TASK_STRATEGIES = ["direct", "git_worktree"] as const;
const ISOLATION_KINDS = ["fixed", "git_worktree"] as const;
const EXECUTION_OUTCOMES = ["completed", "failed", "cancelled"] as const;
const TASK_OUTCOMES = [
  "read_only_completed",
  "no_changes",
  "proposed",
  "execution_failed",
  "cancelled",
] as const;
const TASK_ATTEMPT_KINDS = ["execution", "recovery", "continuation"] as const;
const TASK_CLAIM_STATUSES = ["claimed", "busy", "already_terminal"] as const;

export function fromRpcWorkspaceTaskRunRecord(value: JsonValue): WorkspaceTaskRunRecord {
  const r = rpcRecord(value, "workspace_task_run", "workspace task run");
  const access = r.oneOf("access", "workspace task access", TASK_ACCESS);
  const strategy = r.oneOf("strategy", "workspace task strategy", TASK_STRATEGIES);
  const rootIdentity = r.json("root_identity");
  const isolationIdentity = r.json("isolation_identity");
  if (!isRecord(rootIdentity) || !isRecord(isolationIdentity)) {
    throw new Error("workspace task identities must be objects");
  }
  requireExactKeys(
    rootIdentity,
    ["host_id", "generation_key", "root_id", "device", "inode"],
    "workspace task root identity",
  );
  requireExactKeys(
    isolationIdentity,
    ["id", "kind", "repository_id", "base_revision", "runtime_ref"],
    "workspace task isolation identity",
  );
  for (const key of ["host_id", "generation_key", "root_id"] as const) {
    if (!/^[A-Za-z0-9_.:-]{1,256}$/u.test(expectString(rootIdentity[key], key))) {
      throw new Error(`workspace task root ${key} must be an opaque identifier`);
    }
  }
  for (const key of ["device", "inode"] as const) {
    if (!/^[0-9]{1,128}$/u.test(expectString(rootIdentity[key], key))) {
      throw new Error(`workspace task root ${key} must be a decimal identity`);
    }
  }
  const iso = rpcRecord(isolationIdentity, "workspace_task_run.isolation_identity");
  const isolationKind = iso.oneOf("kind", "workspace task isolation kind", ISOLATION_KINDS);
  const repositoryId = iso.optStr("repository_id");
  const baseRevision = iso.optStr("base_revision");
  const runtimeRef = iso.optStr("runtime_ref");
  const state = expectWorkspaceTaskRunState(r.raw.state, "workspace_task_run.state");
  if (
    (baseRevision === undefined) !== (runtimeRef === undefined) ||
    (strategy === "direct" &&
      (access !== "read_only" ||
        isolationKind !== "fixed" ||
        repositoryId !== undefined ||
        baseRevision !== undefined)) ||
    (strategy === "git_worktree" &&
      (access !== "writable" ||
        isolationKind !== "git_worktree" ||
        repositoryId === undefined ||
        !/^[A-Za-z0-9_.:-]{1,256}$/u.test(repositoryId) ||
        (["active", "collecting", "proposed"].includes(state) && baseRevision === undefined)))
  ) {
    throw new Error("workspace task strategy and isolation evidence are inconsistent");
  }
  const root = rpcRecord(rootIdentity, "workspace_task_run.root_identity");
  return withOptionalFields(
    {
      id: r.str("id"),
      workspaceId: r.str("workspace_id"),
      principalId: r.str("principal_id"),
      access,
      strategy,
      rootIdentity: {
        hostId: root.str("host_id"),
        generationKey: root.str("generation_key"),
        rootId: root.str("root_id"),
        device: root.str("device"),
        inode: root.str("inode"),
      },
      isolationIdentity: withOptionalFields(
        { id: iso.str("id"), kind: isolationKind },
        { repositoryId, baseRevision, runtimeRef },
      ),
      executionEnvironment: readExecutionEnvironmentBinding(
        r.raw.execution_environment,
        "workspace_task_run.execution_environment",
      ),
      state,
      resourceIds: r.strs("resource_ids"),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at"),
    },
    {
      jobId: r.optStr("job_id"),
      agentId: r.optStr("agent_id"),
      executionOutcome: r.optOneOf(
        "execution_outcome",
        "workspace task execution outcome",
        EXECUTION_OUTCOMES,
      ),
      outcome: r.optOneOf("outcome", "workspace task outcome", TASK_OUTCOMES),
      summary: r.optStr("summary"),
      changeSetId: r.optStr("changeset_id"),
      proposalId: r.optStr("proposal_id"),
      failure: r.optJson("failure"),
      finishedAt: r.optNum("finished_at"),
    },
  );
}

export function fromRpcWorkspaceTaskAttemptRecord(value: JsonValue): WorkspaceTaskAttemptRecord {
  const r = rpcRecord(value, "workspace_task_attempt", "workspace task attempt");
  return withOptionalFields(
    {
      id: r.str("id"),
      runId: r.str("run_id"),
      ownerId: r.str("owner_id"),
      kind: r.oneOf("kind", "workspace task attempt kind", TASK_ATTEMPT_KINDS),
      state: expectWorkspaceTaskAttemptState(r.raw.state, "workspace_task_attempt.state"),
      leaseExpiresAt: r.num("lease_expires_at"),
      startedAt: r.num("started_at"),
      updatedAt: r.num("updated_at"),
    },
    { failure: r.optJson("failure"), finishedAt: r.optNum("finished_at") },
  );
}

export function fromRpcWorkspaceTaskRunSnapshot(value: JsonValue): WorkspaceTaskRunSnapshot {
  const r = rpcRecord(value, "workspace_task_snapshot", "workspace task snapshot");
  return withOptionalFields(
    { run: r.field("run", fromRpcWorkspaceTaskRunRecord) },
    { activeAttempt: r.optField("active_attempt", fromRpcWorkspaceTaskAttemptRecord) },
  );
}

export function fromRpcWorkspaceTaskClaimResult(value: JsonValue): WorkspaceTaskClaimResult {
  const r = rpcRecord(value, "workspace_task_claim", "workspace task claim result");
  return {
    status: r.oneOf("status", "workspace task claim status", TASK_CLAIM_STATUSES),
    snapshot: r.field("snapshot", fromRpcWorkspaceTaskRunSnapshot),
  };
}
