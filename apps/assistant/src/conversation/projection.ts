import { createHash } from "node:crypto";
import type {
  BackendConversationOperationReadResult,
  BackendSessionTranscriptPart,
} from "@wanex/assistant/backend";
import type {
  CapabilityRequestInteraction,
  ConversationOperationFoundResult,
  TrustedConversationOperationReference,
} from "./model.js";
import { conversationHistoryRowId, projectProcess } from "./history-row.js";
import { projectConversationTimelineParts } from "./timeline.js";

const terminalStates = new Set([
  "succeeded",
  "failed",
  "cancelled",
  "interrupted",
]);
const cancellableStates = new Set(["queued", "running", "waiting"]);

export function projectConversationOperation(
  source: Extract<
    BackendConversationOperationReadResult,
    { readonly kind: "found" }
  >,
): ConversationOperationFoundResult {
  const operation = source.operation;
  const terminal = terminalStates.has(operation.state);
  // Continuing appends to canonical history; regenerating replaces the response.
  // Completed effects prohibit replacement, not a new instruction to finish work.
  const settled = terminal && operation.error?.code !== "conversation_operation_recovery_required" &&
    (operation.recovery?.items.length ?? 0) === 0 && operation.recovery?.truncated !== true;
  const timelineParts = projectConversationTimelineParts(
    source.reference.sessionId,
    operation.transcript.rows,
    { turnId: source.reference.turnId, state: operation.state },
  );
  const transcriptRows = operation.transcript.rows.flatMap((row, rowIndex) => {
    if (row.role === "user" && row.regeneratesTurnId !== undefined) return [];
    const parts = row.presentation !== undefined ? [] : timelineParts[rowIndex] ?? [];
    const capabilityRequests = projectCapabilityRequests(row.parts);
    if (parts.length === 0 && capabilityRequests.length === 0 && row.presentation === undefined) return [];
    return [{
      ...(row.presentation === undefined ? {} : { presentation: row.presentation }),
      key: conversationHistoryRowId(source.reference.sessionId, row),
      kind: row.kind,
      role: row.role,
      status: row.status,
      parts,
      capabilityRequests,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      ...projectProcess(source.reference.sessionId, row.process),
    }];
  });
  return {
    kind: "assistant.conversation-operation.found",
    operation: {
      kind: "assistant.conversation-operation",
      ...(operation.conversationMode === undefined ? {} : { conversationMode: operation.conversationMode }),
      ...(operation.plan === undefined ? {} : { plan: projectConversationPlan(source.reference.sessionId, operation.plan) }),
      ...(operation.userInputs === undefined ? {} : { userInputs: operation.userInputs.map(item => ({
        ...item, requestId: conversationUserInputId(source.reference, item.requestId),
      })) }),
      operationId: conversationOperationId(source.reference),
      sessionId: source.reference.sessionId,
      state: operation.state,
      ...(operation.statistics === undefined ? {} : { statistics: operation.statistics }),
      ...(operation.statisticsPending === undefined ? {} : { statisticsPending: operation.statisticsPending }),
      ...(operation.statisticsRevision === undefined ? {} : { statisticsRevision: operation.statisticsRevision }),
      ...(operation.restartBlocked === undefined ? {} : { restartBlocked: operation.restartBlocked }),
      createdAt: operation.createdAt,
      updatedAt: operation.updatedAt,
      ...(operation.activeAttemptId === undefined ? {} : {
        activeAttemptId: conversationActivityId(source.reference, "attempt", operation.activeAttemptId),
      }),
      ...(operation.finishedAt === undefined
        ? {}
        : { finishedAt: operation.finishedAt }),
      transcript: {
        rows: transcriptRows,
        totalRows: operation.transcript.totalRows,
        truncated: operation.transcript.truncated,
      },
      ...(operation.result === undefined ? {} : { result: operation.result }),
      ...(operation.error === undefined ? {} : { error: operation.error }),
      ...(operation.approvals === undefined
        ? {}
        : {
            approvals: {
              items: operation.approvals.items.map((item) => ({
                approvalId: conversationApprovalId(
                  source.reference,
                  item.executionId,
                ),
                approvalRevision: item.approvalRevision,
                tool: item.tool,
                presentation: item.presentation,
                attemptCount: item.attemptCount,
                createdAt: item.createdAt,
                updatedAt: item.updatedAt,
                availableDecisions: item.availableDecisions,
              })),
              truncated: operation.approvals.truncated,
            },
          }),
      ...(operation.recovery === undefined
        ? {}
        : {
            recovery: {
              items: operation.recovery.items.map((item) => ({
                recoveryId: conversationRecoveryId(
                  source.reference,
                  item.executionId,
                ),
                recoveryRevision: item.recoveryRevision,
                tool: item.tool,
                evidence: {
                  message: item.evidence.message,
                  messageTruncated: item.evidence.messageTruncated,
                  ...(item.evidence.reconciliationRef === undefined
                    ? {}
                    : {
                        reconciliationRef: stableOpaqueId(
                          "reconciliation",
                          source.reference,
                          `${item.executionId}:${item.evidence.reconciliationRef}`,
                        ),
                      }),
                },
                attemptCount: item.attemptCount,
                attempts: item.attempts,
                attemptsTruncated: item.attemptsTruncated,
                availableDecisions: item.availableDecisions,
              })),
              truncated: operation.recovery.truncated,
            },
          }),
      ...(operation.steering === undefined
        ? {}
        : {
            steering: {
              pending: operation.steering.pending.map((item) => {
                const text = projectSteeringText(item.content);
                return {
                  steeringId: conversationSteeringId(
                    source.reference,
                    item.controlId,
                  ),
                  text: text.value,
                  textTruncated: text.truncated,
                  createdAt: item.createdAt,
                  updatedAt: item.updatedAt,
                };
              }),
              truncated: operation.steering.truncated,
            },
          }),
      capabilities: {
        cancellable: cancellableStates.has(operation.state),
        regeneratable: settled && operation.restartBlocked !== true,
        continuable: settled && operation.state !== "succeeded",
        steerable:
          operation.state === "running" &&
          operation.activeAttemptId !== undefined &&
          (operation.steering?.pending.length ?? 0) === 0,
        terminal,
      },
    },
  };
}

export function projectCapabilityRequests(
  parts: readonly BackendSessionTranscriptPart[],
): readonly CapabilityRequestInteraction[] {
  return parts.flatMap((part) =>
    part.type !== "capability_request"
      ? []
      : [
          {
            kind: "assistant.capability-request" as const,
            operation: part.operation,
            requirements: part.requirements,
            setupRequired: part.setupRequired,
          },
        ],
  );
}

export function conversationOperationId(
  reference: TrustedConversationOperationReference,
): string {
  return stableOpaqueId("operation", reference);
}

export function conversationActivityId(
  reference: TrustedConversationOperationReference,
  kind: "attempt" | "invocation",
  id: string,
): string {
  return stableOpaqueId(kind, reference, id);
}

export function conversationRecoveryId(
  reference: TrustedConversationOperationReference,
  executionId: string,
): string {
  return stableOpaqueId("recovery", reference, executionId);
}

export function conversationApprovalId(
  reference: TrustedConversationOperationReference,
  executionId: string,
): string {
  return stableOpaqueId("approval", reference, executionId);
}

export function conversationSteeringId(
  reference: TrustedConversationOperationReference,
  controlId: string,
): string {
  return stableOpaqueId("steering", reference, controlId);
}

function stableOpaqueId(
  kind:
    | "operation"
    | "attempt"
    | "invocation"
    | "row"
    | "approval"
    | "recovery"
    | "reconciliation"
    | "user_input"
    | "steering",
  reference: TrustedConversationOperationReference,
  suffix = "",
): string {
  const digest = createHash("sha256")
    .update(
      [
        reference.sessionId,
        reference.inputId,
        reference.turnId,
        reference.jobId,
        suffix,
      ].join("\u0000"),
      "utf8",
    )
    .digest("hex")
    .slice(0, 24);
  return `assistant_conversation_${kind}_${digest}`;
}

function projectSteeringText(
  content: readonly { readonly type: string; readonly text?: string }[],
): { readonly value: string; readonly truncated: boolean } {
  const value = content
    .filter(
      (part): part is { readonly type: string; readonly text: string } =>
        part.type === "text" && typeof part.text === "string",
    )
    .map((part) => part.text)
    .join("\n");
  const maximum = 16_384;
  return value.length <= maximum
    ? { value, truncated: false }
    : { value: value.slice(0, maximum), truncated: true };
}

export function conversationUserInputId(reference: TrustedConversationOperationReference, executionId: string): string {
  return stableOpaqueId("user_input", reference, executionId);
}

export function projectConversationPlan(sessionId: string, plan: NonNullable<ConversationOperationFoundResult["operation"]["plan"]>) {
  return { ...plan, ...(plan.sourceMessageId === undefined ? {} : { sourceMessageId: conversationHistoryRowId(sessionId, { id: plan.sourceMessageId, role: "assistant" }) }) };
}
