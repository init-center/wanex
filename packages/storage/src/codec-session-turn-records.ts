import type {
  JsonValue,
  ModelCapabilityRouteExecutionBinding,
  RequestSessionTurnCancelReceipt,
  SessionAttemptRecord,
  SessionTurnExecutionBinding,
  SessionTurnContextEvidence,
  SessionTurnRecoveryBinding,
  SessionTurnRecord,
  SettleSessionTurnReceipt,
  StartSessionTurnAttemptReceipt
} from "@wanex/protocol"
import {
  expectArray,
  expectNumber,
  expectString,
  isRecord,
  rpcRecord,
  withOptionalFields
} from "./codec-helpers.js"
import {
  assertModelSupportsRequirement,
  digestJson,
  expectSha256,
  readModelCapabilityRequirement,
  readModelEndpointExecutionBinding,
  readResourceInputEvidenceList,
  requireExactKeys
} from "./codec-model-evidence.js"
import { fromRpcSchedulerJobRecord } from "./codec-scheduler.js"
import { fromRpcSessionMessageRecord } from "./codec-session-message-records.js"
import {
  readApplicationScopeBinding,
  readExecutionEnvironmentBinding
} from "./codec-execution-environment.js"

const TURN_STATES = [
  "queued",
  "running",
  "waiting",
  "cancel_requested",
  "succeeded",
  "failed",
  "cancelled",
  "interrupted",
  "recovery_required"
] as const satisfies readonly SessionTurnRecord["state"][]
const ATTEMPT_STATES = [
  "running",
  "suspended",
  "succeeded",
  "failed",
  "cancelled",
  "interrupted",
  "recovery_required"
] as const satisfies readonly SessionAttemptRecord["state"][]
const TURN_CANCEL_STATUSES = [
  "cancelled",
  "cancel_requested",
  "already_terminal",
  "missing"
] as const

export function fromRpcSessionTurnRecord(value: JsonValue): SessionTurnRecord {
  const r = rpcRecord(value, "turn", "session turn")
  const executionBinding = readExecutionBinding(r.raw.execution_binding)
  if (executionBinding.digest !== r.str("execution_binding_digest")) {
    throw new Error("turn execution binding digest does not match")
  }
  return withOptionalFields(
    {
      id: r.str("id"),
      sessionId: r.str("session_id"),
      primaryInputId: r.str("primary_input_id"),
      jobId: r.str("job_id"),
      state: r.oneOf("state", "session turn state", TURN_STATES),
      executionBinding,
      maxSteps: r.num("max_steps"),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    {
      currentAttemptId: r.optStr("current_attempt_id"),
      regeneratesTurnId: r.optStr("regenerates_turn_id"),
      cancelRequestedAt: r.optNum("cancel_requested_at"),
      cancelReason: r.optStr("cancel_reason"),
      result: r.optJson("result"),
      error: r.optJson("error"),
      finishedAt: r.optNum("finished_at")
    }
  )
}

export function fromRpcSessionAttemptRecord(value: JsonValue): SessionAttemptRecord {
  const r = rpcRecord(value, "attempt", "session attempt")
  return withOptionalFields(
    {
      id: r.str("id"),
      sessionId: r.str("session_id"),
      turnId: r.str("turn_id"),
      inputId: r.str("input_id"),
      jobId: r.str("job_id"),
      attemptNumber: r.num("attempt_number"),
      workerId: r.str("worker_id"),
      leaseToken: r.str("lease_token"),
      state: r.oneOf("state", "session attempt state", ATTEMPT_STATES),
      startedAt: r.num("started_at"),
      updatedAt: r.num("updated_at")
    },
    { error: r.optJson("error"), finishedAt: r.optNum("finished_at") }
  )
}

export function fromRpcStartSessionTurnAttemptReceipt(
  value: JsonValue
): StartSessionTurnAttemptReceipt {
  const r = rpcRecord(value, "start session turn attempt receipt")
  return {
    turn: r.field("turn", fromRpcSessionTurnRecord, "started turn"),
    attempt: r.field("attempt", fromRpcSessionAttemptRecord, "started attempt"),
    inputMessage: r.field("input_message", fromRpcSessionMessageRecord, "promoted input message")
  }
}

export function fromRpcSettleSessionTurnReceipt(value: JsonValue): SettleSessionTurnReceipt {
  const r = rpcRecord(value, "settle session turn receipt")
  return withOptionalFields(
    {
      turn: r.field("turn", fromRpcSessionTurnRecord, "settled turn"),
      attempt: r.field("attempt", fromRpcSessionAttemptRecord, "settled attempt"),
      job: r.field("job", fromRpcSchedulerJobRecord, "settled job")
    },
    { assistantMessage: r.optField("assistant_message", fromRpcSessionMessageRecord) }
  )
}

export function fromRpcRequestSessionTurnCancelReceipt(
  value: JsonValue
): RequestSessionTurnCancelReceipt {
  const r = rpcRecord(value, "turn_cancel", "session turn cancel receipt")
  return withOptionalFields(
    {
      status: r.oneOf("status", "session turn cancel status", TURN_CANCEL_STATUSES),
      cascadeJobIds: r.strs("cascade_job_ids")
    },
    {
      turn: r.optField("turn", fromRpcSessionTurnRecord),
      job: r.optField("job", fromRpcSchedulerJobRecord)
    }
  ) as RequestSessionTurnCancelReceipt
}

function readAdmissionConditions(
  value: JsonValue | undefined
): SessionTurnExecutionBinding["admissionConditions"] {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length === 0 || value.length > 16) {
    throw new Error("execution_binding.admissionConditions must contain 1 to 16 entries")
  }
  const keys = new Set<string>()
  return value.map((item) => {
    if (!isRecord(item)) throw new Error("admission condition must be an object")
    requireExactKeys(item, ["key", "expectedRevision", "expectedValueDigest"], "admission condition")
    const key = expectString(item.key, "admission condition.key")
    const revision = item.expectedRevision
    if (
      Buffer.byteLength(key) === 0 ||
      Buffer.byteLength(key) > 512 ||
      keys.has(key) ||
      (revision !== null &&
        (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision <= 0))
    ) {
      throw new Error("admission condition key or revision is invalid")
    }
    keys.add(key)
    if (revision === null && item.expectedValueDigest !== null) {
      throw new Error("absent admission condition must have a null value digest")
    }
    return {
      key,
      expectedRevision: revision,
      expectedValueDigest:
        revision === null ? null : expectSha256(item.expectedValueDigest, "admission condition digest")
    }
  })
}

export function readExecutionBinding(value: JsonValue | undefined): SessionTurnExecutionBinding {
  if (!isRecord(value)) {
    throw new Error("turn.execution_binding must be an object")
  }
  requireExactKeys(
    value,
    [
      "digest",
      "createdAt",
      "modelEndpoint",
      "completion",
      "capabilityRoutes",
      "resources",
      "recovery",
      ...("contextEvidence" in value ? ["contextEvidence"] : []),
      ...("admissionConditions" in value ? ["admissionConditions"] : []),
      ...("toolSnapshot" in value ? ["toolSnapshot"] : []),
      ...("permissionSnapshot" in value ? ["permissionSnapshot"] : []),
      ...("executionEnvironment" in value ? ["executionEnvironment"] : []),
      ...("workspaceRoots" in value ? ["workspaceRoots"] : []),
      ...("applicationScope" in value ? ["applicationScope"] : [])
    ],
    "execution_binding"
  )
  const modelEndpoint = readModelEndpointExecutionBinding(
    value.modelEndpoint,
    "execution_binding.modelEndpoint"
  )
  if (
    !modelEndpoint.model.operations.includes("conversation") ||
    !modelEndpoint.model.inputModalities.includes("text") ||
    !modelEndpoint.model.outputModalities.includes("text")
  ) {
    throw new Error("execution_binding.modelEndpoint must support text conversation")
  }
  const capabilityRoutes = readCapabilityRoutes(value.capabilityRoutes)
  const completion = readCompletionBinding(value.completion)
  const resources = readResourceInputEvidenceList(value.resources, "execution_binding.resources")
  const recovery = readRecoveryBinding(value.recovery)
  const digest = expectSha256(value.digest, "execution_binding.digest")
  const binding = withOptionalFields(
    {
      digest,
      createdAt: expectNumber(value.createdAt, "execution_binding.createdAt"),
      modelEndpoint,
      completion,
      capabilityRoutes,
      resources,
      recovery
    },
    {
      workspaceRoots: readWorkspaceRoots(value.workspaceRoots),
      contextEvidence: readContextEvidence(value.contextEvidence),
      admissionConditions: readAdmissionConditions(value.admissionConditions),
      toolSnapshot: value.toolSnapshot,
      permissionSnapshot: value.permissionSnapshot,
      executionEnvironment:
        value.executionEnvironment === undefined
          ? undefined
          : readExecutionEnvironmentBinding(
              value.executionEnvironment,
              "execution_binding.executionEnvironment"
            ),
      applicationScope:
        value.applicationScope === undefined
          ? undefined
          : readApplicationScopeBinding(value.applicationScope, "execution_binding.applicationScope")
    }
  ) as SessionTurnExecutionBinding
  const { digest: _digest, ...unsigned } = binding
  if (digestJson(unsigned) !== digest) {
    throw new Error("execution_binding.digest does not match its content")
  }
  return binding
}

function readContextEvidence(
  value: JsonValue | undefined
): SessionTurnContextEvidence | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value)) {
    throw new Error("execution_binding.contextEvidence must be an object")
  }
  requireExactKeys(
    value,
    [
      "revision",
      ...(value.instructions === undefined ? [] : ["instructions"]),
      ...(value.skills === undefined ? [] : ["skills"])
    ],
    "execution_binding.contextEvidence"
  )
  if (expectNumber(value.revision, "execution_binding.contextEvidence.revision") !== 1) {
    throw new Error("execution_binding.contextEvidence.revision must be 1")
  }
  return withOptionalFields(
    { revision: 1 as const },
    {
      instructions: readContextSourceEvidence(
        value.instructions,
        "execution_binding.contextEvidence.instructions"
      ),
      skills: readContextSourceEvidence(value.skills, "execution_binding.contextEvidence.skills")
    }
  )
}

function readContextSourceEvidence(
  value: JsonValue | undefined,
  label: string
): SessionTurnContextEvidence["instructions"] | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value)) throw new Error(`${label} must be an object`)
  requireExactKeys(value, ["state", "sourceCount", "digest"], label)
  const state = expectString(value.state, `${label}.state`)
  if (state !== "available" && state !== "unavailable") {
    throw new Error(`${label}.state is invalid`)
  }
  const sourceCount = expectNumber(value.sourceCount, `${label}.sourceCount`)
  if (!Number.isSafeInteger(sourceCount) || sourceCount < 0) {
    throw new Error(`${label}.sourceCount must be a non-negative safe integer`)
  }
  if (sourceCount > 4096) {
    throw new Error(`${label}.sourceCount exceeds 4096 entries`)
  }
  return { state, sourceCount, digest: expectSha256(value.digest, `${label}.digest`) }
}

function readCompletionBinding(
  value: JsonValue | undefined
): SessionTurnExecutionBinding["completion"] {
  if (!isRecord(value)) {
    throw new Error("execution_binding.completion must be an object")
  }
  requireExactKeys(
    value,
    value.maxOutputTokens === undefined ? [] : ["maxOutputTokens"],
    "execution_binding.completion"
  )
  if (value.maxOutputTokens === undefined) return {}
  const maxOutputTokens = expectNumber(
    value.maxOutputTokens,
    "execution_binding.completion.maxOutputTokens"
  )
  if (!Number.isSafeInteger(maxOutputTokens) || maxOutputTokens <= 0) {
    throw new Error("execution_binding.completion.maxOutputTokens must be a positive safe integer")
  }
  return { maxOutputTokens }
}

function readRecoveryBinding(value: JsonValue | undefined): SessionTurnRecoveryBinding {
  const r = rpcRecord(value, "binding.recovery", "execution_binding.recovery")
  const providerMaxAttempts = r.num("providerMaxAttempts")
  const idempotentToolMaxAttempts = r.num("idempotentToolMaxAttempts")
  if (
    !Number.isSafeInteger(providerMaxAttempts) ||
    providerMaxAttempts <= 0 ||
    !Number.isSafeInteger(idempotentToolMaxAttempts) ||
    idempotentToolMaxAttempts <= 0
  ) {
    throw new Error("turn recovery bounds must be positive integers")
  }
  return { providerMaxAttempts, idempotentToolMaxAttempts }
}

function readCapabilityRoutes(
  value: JsonValue | undefined
): readonly ModelCapabilityRouteExecutionBinding[] {
  const entries = expectArray(value, "execution_binding.capabilityRoutes")
  if (entries.length > 64) {
    throw new Error("execution_binding.capabilityRoutes exceeds 64 entries")
  }
  const keys = new Set<string>()
  let previousKey: string | undefined
  return entries.map((entry, index) => {
    const label = `execution_binding.capabilityRoutes.${index}`
    if (!isRecord(entry)) throw new Error(`${label} must be an object`)
    requireExactKeys(entry, ["requirement", "source", "modelEndpoint"], label)
    const requirement = readModelCapabilityRequirement(entry.requirement, `${label}.requirement`)
    // The only `conversation` route is the auxiliary image-understanding
    // endpoint (text and image in, text out); the System Service enforces the same shape.
    if (
      requirement.operation === "conversation" &&
      JSON.stringify(requirement) !==
        JSON.stringify({
          operation: "conversation",
          inputModalities: ["text", "image"],
          outputModalities: ["text"],
          features: []
        })
    ) {
      throw new Error(`${label}.requirement.operation must not be conversation`)
    }
    const source = expectString(entry.source, `${label}.source`)
    if (source !== "configured" && source !== "single_candidate") {
      throw new Error(`invalid ${label}.source: ${source}`)
    }
    const modelEndpoint = readModelEndpointExecutionBinding(
      entry.modelEndpoint,
      `${label}.modelEndpoint`
    )
    assertModelSupportsRequirement(modelEndpoint.model, requirement, label)
    const key = JSON.stringify(requirement)
    if (keys.has(key)) {
      throw new Error(`duplicate execution binding capability route: ${key}`)
    }
    if (previousKey !== undefined && previousKey.localeCompare(key) >= 0) {
      throw new Error("execution_binding.capabilityRoutes must use canonical order")
    }
    keys.add(key)
    previousKey = key
    return { requirement, source, modelEndpoint }
  })
}

function readWorkspaceRoots(
  value: JsonValue | undefined
): SessionTurnExecutionBinding["workspaceRoots"] {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length > 32) throw new Error("invalid workspace roots")
  const ids = new Set<string>()
  return value.map((item) => {
    if (!isRecord(item) || !isRecord(item.rootIdentity)) throw new Error("invalid workspace root")
    requireExactKeys(item, ["workspaceId", "rootIdentity"], "workspace root")
    requireExactKeys(
      item.rootIdentity,
      ["hostId", "generationKey", "rootId", "device", "inode"],
      "workspace root identity"
    )
    const text = (v: JsonValue | undefined) => {
      const valueText = expectString(v, "workspace root identity")
      if (!valueText || valueText.length > 1024 || /[\u0000-\u001f]/u.test(valueText)) {
        throw new Error("invalid workspace root identity")
      }
      return valueText
    }
    const workspaceId = text(item.workspaceId)
    const root = item.rootIdentity
    if (ids.has(workspaceId)) throw new Error("duplicate workspace root")
    ids.add(workspaceId)
    return {
      workspaceId,
      rootIdentity: {
        hostId: text(root.hostId),
        generationKey: text(root.generationKey),
        rootId: text(root.rootId),
        device: text(root.device),
        inode: text(root.inode)
      }
    }
  })
}
