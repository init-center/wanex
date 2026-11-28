import type {
  BeginToolExecutionRequest,
  FinishToolExecutionRequest,
  JsonValue,
  ListToolActivitiesRequest,
  ListToolExecutionAttemptsRequest,
  ListToolExecutionsRequest,
  ToolExecutionAttemptRecord,
  ToolExecutionAttemptState,
  ToolExecutionApprovalDecision,
  ToolExecutionApprovalDecisionRecord,
  ToolExecutionRecord,
  ToolExecutionRecoveryDecision,
  ToolExecutionRecoveryDecisionRecord,
  ToolExecutionRecoveryEvidence,
  ToolExecutionState,
  ToolActivityEvidence,
  ToolActivityPresentation,
  ToolActivityRecord,
  ToolResultContentPart
} from "@wanex/protocol"
import { normalizeToolActivityPresentation } from "@wanex/protocol"
import {
  expectString,
  isRecord,
  rpcRecord,
  toRpcJsonValue,
  withOptionalFields
} from "./codec-helpers.js"
import type {
  BeginToolExecutionWire,
  FinishToolExecutionWire,
  ListToolExecutionAttemptsWire,
  ListToolExecutionsWire,
  ListToolActivitiesWire,
  RequireToolExecutionRecoveryWire,
  ResolveToolExecutionApprovalWire,
  ResolveToolExecutionRecoveryWire,
  ToolResultContentPartWire,
  ToolActivityPresentationWire
} from "./generated/storage-rpc.js"
import { canonicalJson, digestCanonicalJson } from "./codec-canonical.js"
import {
  fromRpcResourceInputEvidence,
  resourceInputEvidenceJson,
  toRpcResourceInputEvidence
} from "./codec-resource.js"

const TOOL_EXECUTION_STATES = [
  "running",
  "waiting",
  "retry_ready",
  "approved",
  "denied",
  "approval_required",
  "succeeded",
  "failed",
  "cancelled",
  "recovery_required"
] as const satisfies readonly ToolExecutionState[]
const TOOL_APPROVAL_DECISIONS = [
  "approve_once",
  "deny"
] as const satisfies readonly ToolExecutionApprovalDecision[]
const TOOL_ATTEMPT_STATES = [
  "running",
  "suspended",
  "succeeded",
  "failed",
  "cancelled",
  "interrupted",
  "recovery_required"
] as const satisfies readonly ToolExecutionAttemptState[]
const TOOL_RECOVERY_DECISIONS = [
  "confirm_succeeded",
  "confirm_failed",
  "retry",
  "abandon_turn"
] as const satisfies readonly ToolExecutionRecoveryDecision[]
const TOOL_RECOVERY_ACTIONS = [
  "waiting_for_other_recovery",
  "turn_requeued",
  "turn_abandoned"
] as const satisfies readonly ToolExecutionRecoveryDecisionRecord["action"][]

function expectListed<const T extends string>(
  value: JsonValue | undefined,
  allowed: readonly T[],
  errorMessage: string
): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw new Error(errorMessage)
  }
  return value as T
}

export function fromRpcToolExecutionRecord(value: JsonValue): ToolExecutionRecord {
  const r = rpcRecord(value, "tool_execution", "tool execution")
  const content = decodeToolResultContentPair(
    r.raw.content,
    r.raw.content_digest,
    "tool execution"
  )
  return withOptionalFields(
    {
      id: r.str("id"),
      sessionId: r.str("session_id"),
      turnId: r.str("turn_id"),
      inputId: r.str("input_id"),
      sourceMessageId: r.str("source_message_id"),
      principalId: r.str("principal_id"),
      toolCallId: r.str("tool_call_id"),
      toolName: r.str("tool_name"),
      input: r.raw.input ?? null,
      descriptor: r.raw.descriptor ?? null,
      permission: r.raw.permission ?? null,
      state: expectListed(r.raw.state, TOOL_EXECUTION_STATES, "tool_execution.state is invalid"),
      attemptCount: r.num("attempt_count"),
      idempotencyKey: r.str("idempotency_key"),
      approvalRevision: r.num("approval_revision"),
      recoveryRevision: r.num("recovery_revision"),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    {
      currentInvocationAttemptId: r.optStr("current_invocation_attempt_id"),
      activity: r.optField("activity", fromRpcToolActivityEvidence),
      recovery: r.optField("recovery", fromRpcToolExecutionRecoveryEvidence),
      content: content?.content,
      contentDigest: content?.contentDigest,
      isError: r.optBool("is_error"),
      error: r.optJson("error"),
      finishedAt: r.optNum("finished_at")
    }
  )
}

export function fromRpcToolActivityRecord(value: JsonValue): ToolActivityRecord {
  const r = rpcRecord(value, "tool_activity", "tool activity")
  return withOptionalFields(
    {
      sessionId: r.str("session_id"),
      turnId: r.str("turn_id"),
      sourceMessageId: r.str("source_message_id"),
      toolCallId: r.str("tool_call_id"),
      toolName: r.str("tool_name"),
      state: expectListed(r.raw.state, TOOL_EXECUTION_STATES, "tool_execution.state is invalid"),
      updatedAt: r.num("updated_at")
    },
    { activity: r.optField("activity", fromRpcToolActivityEvidence) }
  )
}

export function fromRpcToolActivityEvidence(value: JsonValue): ToolActivityEvidence {
  const r = rpcRecord(value, "tool_activity", "tool activity evidence")
  return withOptionalFields(
    { call: fromRpcToolActivityPresentation(r.raw.call, "tool_activity.call") },
    {
      result: r.optField("result", (result) =>
        fromRpcToolActivityPresentation(result, "tool_activity.result")
      )
    }
  )
}

function fromRpcToolActivityPresentation(
  value: JsonValue | undefined,
  path: string
): ToolActivityPresentation {
  const r = rpcRecord(value, path)
  const details = r.optArr("details", (detail, index) => {
    const d = rpcRecord(detail, `${path}.details[${index}]`)
    return { label: d.str("label"), value: d.str("value") }
  })
  const targets =
    r.raw.targets === null || r.raw.targets === undefined
      ? undefined
      : Array.isArray(r.raw.targets)
        ? r.raw.targets.map((target) => expectString(target, `${path}.target`))
        : (() => {
            throw new Error(`${path}.targets must be an array`)
          })()
  const action = r.optStr("action") as ToolActivityPresentation["action"] | undefined
  return normalizeToolActivityPresentation(
    {
      summary: r.str("summary"),
      ...(action === undefined ? {} : { action }),
      ...(targets === undefined ? {} : { targets }),
      ...(details === undefined ? {} : { details })
    },
    path
  )
}

export function fromRpcToolExecutionRecoveryEvidence(
  value: JsonValue
): ToolExecutionRecoveryEvidence {
  if (!isRecord(value) || value.type !== "ambiguous_tool_outcome") {
    throw new Error("tool execution recovery evidence is invalid")
  }
  const r = rpcRecord(value, "tool recovery evidence")
  return withOptionalFields(
    { type: "ambiguous_tool_outcome" as const, message: r.str("message") },
    {
      reconciliationRef: r.optStr("reconciliationRef"),
      metadata: value.metadata === undefined ? undefined : value.metadata
    }
  )
}

export function fromRpcToolExecutionRecoveryDecisionRecord(
  value: JsonValue
): ToolExecutionRecoveryDecisionRecord {
  const r = rpcRecord(value, "tool recovery decision", "tool execution recovery decision")
  const content = decodeToolResultContentPair(
    r.raw.content,
    r.raw.content_digest,
    "tool recovery decision"
  )
  return withOptionalFields(
    {
      id: r.str("id"),
      executionId: r.str("execution_id"),
      recoveryRevision: r.num("recovery_revision"),
      decision: expectListed(
        r.raw.decision,
        TOOL_RECOVERY_DECISIONS,
        "tool recovery decision is invalid"
      ),
      principalId: r.str("principal_id"),
      reason: r.str("reason"),
      idempotencyKey: r.str("idempotency_key"),
      action: expectListed(
        r.raw.action,
        TOOL_RECOVERY_ACTIONS,
        "tool recovery decision action is invalid"
      ),
      createdAt: r.num("created_at")
    },
    {
      content: content?.content,
      contentDigest: content?.contentDigest,
      error: r.optJson("error")
    }
  )
}

export function fromRpcToolExecutionApprovalDecisionRecord(
  value: JsonValue
): ToolExecutionApprovalDecisionRecord {
  const r = rpcRecord(value, "tool approval decision", "tool execution approval decision")
  const action = r.str("action")
  if (action !== "turn_requeued") {
    throw new Error("tool approval decision action is invalid")
  }
  return {
    id: r.str("id"),
    executionId: r.str("execution_id"),
    approvalRevision: r.num("approval_revision"),
    decision: expectListed(
      r.raw.decision,
      TOOL_APPROVAL_DECISIONS,
      "tool approval decision is invalid"
    ),
    principalId: r.str("principal_id"),
    reason: r.str("reason"),
    idempotencyKey: r.str("idempotency_key"),
    action,
    createdAt: r.num("created_at")
  }
}

export function fromRpcToolExecutionAttemptRecord(
  value: JsonValue
): ToolExecutionAttemptRecord {
  const r = rpcRecord(value, "tool_attempt", "tool execution attempt")
  return withOptionalFields(
    {
      id: r.str("id"),
      executionId: r.str("execution_id"),
      sessionAttemptId: r.str("session_attempt_id"),
      jobId: r.str("job_id"),
      workerId: r.str("worker_id"),
      attemptNumber: r.num("attempt_number"),
      state: expectListed(
        r.raw.state,
        TOOL_ATTEMPT_STATES,
        "tool_execution_attempt.state is invalid"
      ),
      startedAt: r.num("started_at"),
      updatedAt: r.num("updated_at")
    },
    { error: r.optJson("error"), finishedAt: r.optNum("finished_at") }
  )
}

export function toRpcBeginToolExecutionRequest(
  request: BeginToolExecutionRequest
): BeginToolExecutionWire {
  return {
    session_id: request.sessionId,
    turn_id: request.turnId,
    attempt_id: request.attemptId,
    input_id: request.inputId,
    source_message_id: request.sourceMessageId,
    job_id: request.jobId,
    worker_id: request.workerId,
    lease_token: request.leaseToken,
    principal_id: request.principalId,
    tool_call_id: request.toolCallId,
    tool_name: request.toolName,
    input: toRpcJsonValue(request.input),
    descriptor: toRpcJsonValue(request.descriptor),
    permission: toRpcJsonValue(request.permission),
    call_presentation:
      request.callPresentation === undefined
        ? null
        : toRpcToolActivityPresentation(request.callPresentation),
    state: request.state,
    idempotency_key: request.idempotencyKey
  }
}

export function toRpcFinishToolExecutionRequest(
  request: FinishToolExecutionRequest
): FinishToolExecutionWire {
  const content = encodeToolResultContentPair(
    request.content,
    request.contentDigest,
    "tool execution finish"
  )
  return {
    session_id: request.sessionId,
    turn_id: request.turnId,
    session_attempt_id: request.sessionAttemptId,
    input_id: request.inputId,
    job_id: request.jobId,
    worker_id: request.workerId,
    lease_token: request.leaseToken,
    execution_id: request.executionId,
    invocation_attempt_id: request.invocationAttemptId,
    state: request.state,
    content: content.content,
    content_digest: content.contentDigest,
    is_error: request.isError ?? null,
    result_presentation:
      request.resultPresentation === undefined
        ? null
        : toRpcToolActivityPresentation(request.resultPresentation),
    error: request.error === undefined ? null : toRpcJsonValue(request.error)
  }
}

export function toRpcRequireToolExecutionRecoveryRequest(
  request: import("@wanex/protocol").RequireToolExecutionRecoveryRequest
): RequireToolExecutionRecoveryWire {
  return {
    session_id: request.sessionId,
    turn_id: request.turnId,
    session_attempt_id: request.sessionAttemptId,
    input_id: request.inputId,
    job_id: request.jobId,
    worker_id: request.workerId,
    lease_token: request.leaseToken,
    execution_id: request.executionId,
    invocation_attempt_id: request.invocationAttemptId,
    evidence: toRpcJsonValue(request.evidence as unknown as JsonValue)
  }
}

export function toRpcResolveToolExecutionRecoveryRequest(
  request: import("@wanex/protocol").ResolveToolExecutionRecoveryRequest
): ResolveToolExecutionRecoveryWire {
  const content = encodeToolResultContentPair(
    request.content,
    request.contentDigest,
    "tool recovery resolution"
  )
  return {
    execution_id: request.executionId,
    expected_recovery_revision: request.expectedRecoveryRevision,
    decision: request.decision,
    principal_id: request.principalId,
    reason: request.reason,
    idempotency_key: request.idempotencyKey,
    content: content.content,
    content_digest: content.contentDigest,
    error: request.error === undefined ? null : toRpcJsonValue(request.error)
  }
}

export function toRpcResolveToolExecutionApprovalRequest(
  request: import("@wanex/protocol").ResolveToolExecutionApprovalRequest
): ResolveToolExecutionApprovalWire {
  return {
    execution_id: request.executionId,
    expected_approval_revision: request.expectedApprovalRevision,
    decision: request.decision,
    principal_id: request.principalId,
    reason: request.reason,
    idempotency_key: request.idempotencyKey
  }
}

export function toRpcListToolExecutionsRequest(
  request: ListToolExecutionsRequest
): ListToolExecutionsWire {
  return {
    session_id: request.sessionId ?? null,
    turn_id: request.turnId ?? null,
    state: request.state ?? null,
    limit: request.limit ?? null
  }
}

export function toRpcListToolActivitiesRequest(
  request: ListToolActivitiesRequest
): ListToolActivitiesWire {
  if (request.sourceMessageIds.length === 0) {
    throw new Error("tool activity sourceMessageIds must not be empty")
  }
  return {
    session_id: request.sessionId,
    source_message_ids: [...request.sourceMessageIds] as [string, ...string[]]
  }
}

function toRpcToolActivityPresentation(
  value: ToolActivityPresentation
): ToolActivityPresentationWire {
  const normalized = normalizeToolActivityPresentation(value)
  const details =
    normalized.details === undefined
      ? null
      : (normalized.details.map((detail) => ({ ...detail })) as NonNullable<
          ToolActivityPresentationWire["details"]
        >)
  return {
    summary: normalized.summary,
    action: normalized.action ?? null,
    targets:
      normalized.targets === undefined
        ? null
        : ([...normalized.targets] as [string, ...string[]]),
    details
  }
}

export function toRpcListToolExecutionAttemptsRequest(
  request: ListToolExecutionAttemptsRequest
): ListToolExecutionAttemptsWire {
  return { execution_id: request.executionId }
}

const MAX_TOOL_RESULT_PARTS = 64
const MAX_TOOL_RESULT_PART_BYTES = 262_144
const MAX_TOOL_RESULT_INLINE_BYTES = 1_048_576

function encodeToolResultContentPair(
  content: readonly ToolResultContentPart[] | undefined,
  contentDigest: string | undefined,
  name: string
): {
  readonly content: [ToolResultContentPartWire, ...ToolResultContentPartWire[]] | null
  readonly contentDigest: string | null
} {
  if (content === undefined && contentDigest === undefined) {
    return { content: null, contentDigest: null }
  }
  if (content === undefined || contentDigest === undefined) {
    throw new Error(`${name} content and contentDigest must be provided together`)
  }
  const normalized = validateToolResultContent(content, name)
  if (contentDigest !== toolResultContentDigest(normalized)) {
    throw new Error(`${name} contentDigest is invalid`)
  }
  const wire = normalized.map((part): ToolResultContentPartWire => {
    if (part.type === "text") return { type: part.type, text: part.text }
    if (part.type === "json") return { type: part.type, value: toRpcJsonValue(part.value) }
    return { type: part.type, ...toRpcResourceInputEvidence(part) }
  })
  return {
    content: wire as [ToolResultContentPartWire, ...ToolResultContentPartWire[]],
    contentDigest
  }
}

function decodeToolResultContentPair(
  content: JsonValue | undefined,
  contentDigest: JsonValue | undefined,
  name: string
):
  | { readonly content: readonly ToolResultContentPart[]; readonly contentDigest: string }
  | undefined {
  const missingContent = content === null || content === undefined
  const missingDigest = contentDigest === null || contentDigest === undefined
  if (missingContent && missingDigest) return undefined
  if (missingContent || missingDigest) {
    throw new Error(`${name} content and content_digest must be present together`)
  }
  if (!Array.isArray(content)) throw new Error(`${name}.content must be an array`)
  const decoded = content.map((part, index): ToolResultContentPart => {
    if (!isRecord(part)) throw new Error(`${name}.content.${index} must be an object`)
    if (part.type === "text") {
      return { type: part.type, text: expectString(part.text, `${name}.content.${index}.text`) }
    }
    if (part.type === "json") {
      if (!("value" in part)) throw new Error(`${name}.content.${index}.value is required`)
      return { type: part.type, value: part.value as JsonValue }
    }
    if (part.type !== "resource") {
      throw new Error(`${name}.content.${index}.type is invalid`)
    }
    return {
      type: part.type,
      ...fromRpcResourceInputEvidence(part, `${name}.content.${index}`)
    }
  })
  const normalized = validateToolResultContent(decoded, name)
  const digest = expectString(contentDigest, `${name}.content_digest`)
  if (digest !== toolResultContentDigest(normalized)) {
    throw new Error(`${name}.content_digest is invalid`)
  }
  return { content: normalized, contentDigest: digest }
}

function validateToolResultContent(
  content: readonly ToolResultContentPart[],
  name: string
): readonly ToolResultContentPart[] {
  if (content.length === 0 || content.length > MAX_TOOL_RESULT_PARTS) {
    throw new Error(`${name} content must contain 1 to ${MAX_TOOL_RESULT_PARTS} parts`)
  }
  let inlineBytes = 0
  const resources = new Set<string>()
  for (const part of content) {
    if (part.type === "text") {
      const size = Buffer.byteLength(part.text)
      if (size === 0 || size > MAX_TOOL_RESULT_PART_BYTES) {
        throw new Error(`${name} text part has an invalid UTF-8 size`)
      }
      inlineBytes += size
      continue
    }
    if (part.type === "json") {
      const size = Buffer.byteLength(canonicalJson(part.value))
      if (size > MAX_TOOL_RESULT_PART_BYTES) {
        throw new Error(`${name} JSON part exceeds ${MAX_TOOL_RESULT_PART_BYTES} bytes`)
      }
      inlineBytes += size
      continue
    }
    toRpcResourceInputEvidence(part)
    if (resources.has(part.resourceId)) {
      throw new Error(`${name} contains a duplicate resource`)
    }
    resources.add(part.resourceId)
  }
  if (inlineBytes > MAX_TOOL_RESULT_INLINE_BYTES) {
    throw new Error(`${name} inline content exceeds ${MAX_TOOL_RESULT_INLINE_BYTES} bytes`)
  }
  return content
}

function toolResultContentDigest(content: readonly ToolResultContentPart[]): string {
  return digestCanonicalJson(
    content.map((part): JsonValue => {
      if (part.type === "text") return { type: part.type, text: part.text }
      if (part.type === "json") return { type: part.type, value: part.value }
      return { type: part.type, ...resourceInputEvidenceJson(part) }
    })
  )
}
