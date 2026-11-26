import { terminalState } from "../i18n/line.js"
import { createLineLocalization, type LineLocalization } from "../i18n/line.js"
import type {
  TuiConversationOperation,
  TuiRenderedConversationOperation
} from "../model.js"
import { singleLine } from "../line-session/text.js"
import { renderTerminalActivityMessage, renderTerminalActivityValue } from "./activity.js"

export function renderTuiConversationOperation(
  value: TuiConversationOperation,
  localization: LineLocalization = createLineLocalization()
): TuiRenderedConversationOperation {
  if (value.kind === "assistant.conversation-operation.cancel") {
    const rendered = renderTuiConversationOperation(value.operation, localization)
    const lines = [
      localization.t("conversation_conversation", { ns: "terminalLine" }),
      localization.t("conversation_cancel", { ns: "terminalLine", status: terminalState(value.status, localization) }),
      ...rendered.lines.slice(1)
    ]
    return {
      ...rendered,
      sourceKind: value.kind,
      lines,
      text: lines.join("\n")
    }
  }
  if (value.kind === "assistant.conversation-operation.found") {
    return renderFoundOperation(value.operation, value.kind, localization)
  }
  const sessionId = value.sessionId
  const rejectedOperation =
    value.kind === "assistant.conversation-operation.rejected"
      ? value.operation
      : undefined
  const operationId =
    value.kind === "assistant.conversation-operation.missing"
      ? value.operationId
      : rejectedOperation?.operationId
  const state =
    value.kind === "assistant.conversation-operation.rejected"
      ? "rejected"
      : value.kind === "assistant.conversation-operation.missing"
        ? "missing"
        : "untracked"
  const message = localization.resolvedLanguage !== "zh-CN" ? value.message
    : value.kind === "assistant.conversation-operation.rejected"
      ? localization.t(`conversationRejected_${value.reason}`, { ns: "terminalLine" })
      : localization.t(value.kind === "assistant.conversation-operation.missing" ? "missingConversation" : "untrackedConversation", { ns: "terminalLine" })
  const lines = [
    localization.t("conversation_conversation", { ns: "terminalLine" }),
    localization.t("conversation_stateSession", { ns: "terminalLine", state: terminalState(state, localization), value: sessionId ?? localization.t("semantic_none", { ns: "terminalLine" }) }),
    ...(operationId === undefined ? [] : [localization.t("conversation_operation", { ns: "terminalLine", operationId: operationId })]),
    "",
    localization.t("conversation_message", { ns: "terminalLine", message: singleLine(message) }),
    ...(localization.resolvedLanguage === "zh-CN" && value.kind === "assistant.conversation-operation.rejected" && (value.reason === "invalid_recovery_payload" || value.reason === "invalid_approval_payload")
      ? [localization.t("rawDiagnostic", { ns: "terminalLine", message: singleLine(value.message) })] : [])
  ]
  return {
    kind: "tui.conversation-operation",
    sourceKind: value.kind,
    state,
    ...(sessionId === undefined ? {} : { sessionId }),
    ...(operationId === undefined ? {} : { operationId }),
    rowCount: rejectedOperation?.transcript.totalRows ?? 0,
    steerable: rejectedOperation?.capabilities.steerable ?? false,
    cancellable: rejectedOperation?.capabilities.cancellable ?? false,
    regeneratable: rejectedOperation?.capabilities.regeneratable ?? false,
    terminal: rejectedOperation?.capabilities.terminal ?? false,
    lines,
    text: lines.join("\n")
  }
}

function renderFoundOperation(
  operation: Parameters<typeof renderFoundOperationModel>[0],
  sourceKind: TuiConversationOperation["kind"],
  localization: LineLocalization = createLineLocalization()
): TuiRenderedConversationOperation {
  return renderFoundOperationModel(operation, sourceKind, localization)
}

function renderFoundOperationModel(
  operation: Extract<
    TuiConversationOperation,
    { readonly kind: "assistant.conversation-operation.found" }
  >["operation"],
  sourceKind: TuiConversationOperation["kind"],
  localization: LineLocalization = createLineLocalization()
): TuiRenderedConversationOperation {
  const latestAssistant = [...operation.transcript.rows]
    .reverse()
    .map((row) => ({ role: row.role, text: conversationRowText(row) }))
    .find((row) => row.role === "assistant" && row.text.trim().length > 0)
  const latestUser = [...operation.transcript.rows]
    .reverse()
    .map((row) => ({ role: row.role, text: conversationRowText(row) }))
    .find((row) => row.role === "user" && row.text.trim().length > 0)
  const timelineLines = operation.transcript.rows.flatMap((row) =>
    row.parts.flatMap((part) => {
      switch (part.type) {
        case "reasoning":
          return [localization.t("conversation_reasoning", { ns: "terminalLine", value: singleLine(part.text) })]
        case "context_compaction":
          return [localization.t("conversation_contextAutomaticallyCompacted", { ns: "terminalLine" })]
        case "tool":
          return renderToolLines(part, localization)
        case "resource": {
          const media = part.mediaType?.split(";", 1)[0]?.trim().toLowerCase()
          if (media === "application/vnd.a2ui+json") {
            return [
              part.label
                ? `[Interactive Card: ${singleLine(part.label)}]`
                : `[Interactive Card: ${singleLine(part.resourceId)}]`,
            ]
          }
          if (media === "application/vnd.wanex.mcp-app+json") {
            return [
              part.label
                ? `[MCP App: ${singleLine(part.label)}]`
                : `[MCP App: ${singleLine(part.resourceId)}]`,
            ]
          }
          if (part.kind === "artifact" && media === "text/html") {
            return [
              part.label
                ? `[HTML Artifact: ${singleLine(part.label)}]`
                : `[HTML Artifact: ${singleLine(part.resourceId)}]`,
            ]
          }
          return [localization.t("conversation_resource", { ns: "terminalLine", kind: part.kind, resourceId: singleLine(part.resourceId) })]
        }
        case "text":
          return []
      }
    })
  )
  const capabilityLines = [
    ...new Set(
      operation.transcript.rows
        .flatMap((row) => row.capabilityRequests)
        .filter((request) => request.setupRequired)
        .map((request) => localization.t("conversation_capabilitySetupRequired", { ns: "terminalLine", operation: request.operation }))
    )
  ]
  const approvalLines = operation.approvals?.items.flatMap((approval) => {
    const semantic = localization.resolvedLanguage === "zh-CN" ? approval.presentationMessages : undefined
    const title = localization.resolvedLanguage === "zh-CN" && approval.tool.titleMessage !== undefined
      ? renderTerminalActivityMessage(approval.tool.titleMessage, localization) : approval.tool.title
    const summary = semantic === undefined ? approval.presentation.summary : renderTerminalActivityMessage(semantic.summary, localization)
    const details = semantic === undefined ? approval.presentation.details : semantic.details.map(detail => ({
      label: renderTerminalActivityValue(detail.label, localization),
      value: renderTerminalActivityValue(detail.value, localization)
    }))
    return [
    localization.t("conversation_approvalToolRisk", { ns: "terminalLine", approvalId: approval.approvalId, title: singleLine(title), risk: terminalState(approval.tool.risk, localization) }),
    localization.t("conversation_approvalSummary", { ns: "terminalLine", summary: singleLine(summary) }),
    ...details.map(
      (detail) =>
        localization.t("conversation_approvalDetail", { ns: "terminalLine", label: singleLine(detail.label), value: singleLine(detail.value) })
    ),
    localization.t("conversation_approvalActions", { ns: "terminalLine", value: approval.availableDecisions.join(",") })
  ]}) ?? []
  const capacityLines = operation.error?.category === "capacity"
    ? capacityErrorLines(operation.error, latestUser?.text, localization)
    : []
  const steeringLines = operation.steering?.pending.map(
    (steering) => localization.t("conversation_steeringPending", { ns: "terminalLine", value: singleLine(steering.text) })
  ) ?? []
  const lines = [
    localization.t("conversation_conversation", { ns: "terminalLine" }),
    [
      localization.t("conversation_state", { ns: "terminalLine", state: terminalState(operation.state, localization) }),
      localization.t("conversation_session", { ns: "terminalLine", sessionId: operation.sessionId }),
      localization.t("conversation_rows", { ns: "terminalLine", totalRows: operation.transcript.totalRows }),
      localization.t("conversation_terminal", { ns: "terminalLine", value: operation.capabilities.terminal ? localization.t("semantic_yes", { ns: "terminalLine" }) : localization.t("semantic_no", { ns: "terminalLine" }) })
    ].join(" | "),
    localization.t("conversation_operation", { ns: "terminalLine", operationId: operation.operationId }),
    [
      localization.t("conversation_cancel2", { ns: "terminalLine", value: operation.capabilities.cancellable ? localization.t("semantic_enabled", { ns: "terminalLine" }) : localization.t("semantic_disabled", { ns: "terminalLine" }) }),
      localization.t("conversation_steer", { ns: "terminalLine", value: operation.capabilities.steerable ? localization.t("semantic_enabled", { ns: "terminalLine" }) : localization.t("semantic_disabled", { ns: "terminalLine" }) }),
      localization.t("conversation_regenerate", { ns: "terminalLine", value: operation.capabilities.regeneratable ? localization.t("semantic_enabled", { ns: "terminalLine" }) : localization.t("semantic_disabled", { ns: "terminalLine" }) })
    ].join(" | "),
    ...capabilityLines,
    ...timelineLines,
    ...approvalLines,
    ...steeringLines,
    ...capacityLines,
    ...(latestAssistant === undefined
      ? []
      : ["", localization.t("conversation_assistant", { ns: "terminalLine", value: singleLine(latestAssistant.text) })]),
    ...(operation.error === undefined
      ? []
      : ["", localization.t("conversation_error", { ns: "terminalLine", message: singleLine(operation.error.message) })])
  ]
  return {
    kind: "tui.conversation-operation",
    sourceKind,
    state: operation.state,
    sessionId: operation.sessionId,
    operationId: operation.operationId,
    rowCount: operation.transcript.totalRows,
    steerable: operation.capabilities.steerable,
    cancellable: operation.capabilities.cancellable,
    regeneratable: operation.capabilities.regeneratable,
    terminal: operation.capabilities.terminal,
    lines,
    text: lines.join("\n")
  }
}

function renderToolLines(
  part: Extract<
    Extract<
      TuiConversationOperation,
      { readonly kind: "assistant.conversation-operation.found" }
    >["operation"]["transcript"]["rows"][number]["parts"][number],
    { readonly type: "tool" }
  >,
  localization: LineLocalization = createLineLocalization()
): readonly string[] {
  const semantic = localization.resolvedLanguage === "zh-CN" ? part.activityMessages : undefined
  const summary = semantic === undefined ? part.presentation?.summary ?? part.name : renderTerminalActivityMessage(semantic.summary, localization)
  const details = semantic === undefined ? part.presentation?.details ?? [] : semantic.details.map(detail => ({
    label: renderTerminalActivityValue(detail.label, localization),
    value: renderTerminalActivityValue(detail.value, localization)
  }))
  return [
    localization.t("conversation_tool", { ns: "terminalLine", summary: singleLine(summary), state: terminalState(part.state, localization) }),
    ...details.map(
      (detail) =>
        localization.t("conversation_toolDetail", { ns: "terminalLine", label: singleLine(detail.label), value: singleLine(detail.value) })
    )
  ]
}

function conversationRowText(row: {
  readonly parts: Extract<
    TuiConversationOperation,
    { readonly kind: "assistant.conversation-operation.found" }
  >["operation"]["transcript"]["rows"][number]["parts"]
}): string {
  return row.parts
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n")
}

function capacityErrorLines(
  error: Extract<
    NonNullable<
      import("@wanex/assistant").ConversationOperationReadModel["error"]
    >,
    { readonly category: "capacity" }
  >,
  userText: string | undefined,
  localization: LineLocalization = createLineLocalization()
): readonly string[] {
  const capacity = error.capacity
  return [
    localization.t("conversation_capacityModel", { ns: "terminalLine", modelEndpointId: singleLine(error.modelEndpointId) }),
    ...(capacity.reasons.includes("input_tokens_exceeded")
      ? [
          localization.t("conversation_capacityTokens", { ns: "terminalLine", inputTokens: capacity.inputTokens, value: capacity.inputTokenCeiling ?? localization.t("semantic_unknown", { ns: "terminalLine" }) })
        ]
      : []),
    ...(capacity.reasons.includes("input_resources_exceeded")
      ? [
          localization.t("conversation_capacityResources", { ns: "terminalLine", inputResources: capacity.inputResources, value: capacity.maxInputResources ?? localization.t("semantic_unknown", { ns: "terminalLine" }) })
        ]
      : []),
    localization.t("conversation_capacityOutputReserve", { ns: "terminalLine", requestedOutputTokens: capacity.requestedOutputTokens }),
    localization.t("conversation_capacityCompaction", { ns: "terminalLine", value: capacity.compactionAttempted ? localization.t("semantic_attempted", { ns: "terminalLine" }) : localization.t("semantic_not_attempted", { ns: "terminalLine" }) }),
    ...(userText === undefined
      ? []
      : [localization.t("conversation_request", { ns: "terminalLine", value: singleLine(userText).slice(0, 4_096) })]),
    localization.t("conversation_capacityActionsModelEndpointIdRegenerateSessionId", { ns: "terminalLine" })
  ]
}
