import { terminalState } from "../i18n/line.js"
import { createLineLocalization, type LineLocalization } from "../i18n/line.js"
import type {
  TuiConversationOperation,
  TuiRenderedFrame,
  TuiSurfaceSnapshot
} from "../model.js"
import type { ReadGoalResult } from "@wanex/assistant/surface"
import { selectedSessionId } from "../selection.js"

export function renderTuiFrame(
  snapshot: TuiSurfaceSnapshot,
  localization: LineLocalization = createLineLocalization()
): TuiRenderedFrame {
  const state = snapshot.status.ok ? snapshot.status.value.state : undefined
  const sessionId = selectedSessionId(state)
  const settings = snapshot.settings.ok ? snapshot.settings.value : undefined
  const eventCount = snapshot.events.ok ? snapshot.events.events.length : 0
  const assistantCommandCount = snapshot.commandCatalog.ok
    ? snapshot.commandCatalog.value.commands.length
    : 0
  const conversationState = snapshot.conversation.ok
    ? conversationStateFromResult(snapshot.conversation.value)
    : "unavailable"
  const goalState = snapshot.goal.ok
    ? goalStateFromResult(snapshot.goal.value)
    : "unavailable"
  const ready = snapshot.home.ok && snapshot.settings.ok
  const statusLabels = [
    terminalState(ready ? "ready" : "not-ready", localization),
    localization.t("frame_mode", { ns: "terminalLine", value: terminalState(settings?.renderer.mode ?? state?.mode ?? localization.t("semantic_unknown", { ns: "terminalLine" }), localization) }),
    localization.t("frame_layout", { ns: "terminalLine", value: terminalState(settings?.renderer.layout ?? state?.layout ?? localization.t("semantic_unknown", { ns: "terminalLine" }), localization) }),
    localization.t("frame_model", { ns: "terminalLine", value: settings?.profile.activeModelEndpointId ?? localization.t("semantic_unknown", { ns: "terminalLine" }) }),
    localization.t("frame_provider", { ns: "terminalLine", value: snapshot.home.ok ? terminalState(snapshot.home.value.providerReadiness.status, localization) : localization.t("semantic_unknown", { ns: "terminalLine" }) }),
    localization.t("frame_theme", { ns: "terminalLine", value: terminalState(settings?.renderer.preferences.theme ?? state?.preferences.theme ?? localization.t("semantic_system", { ns: "terminalLine" }), localization) }),
    localization.t("frame_density", { ns: "terminalLine", value: terminalState(settings?.renderer.preferences.density ?? state?.preferences.density ?? localization.t("semantic_comfortable", { ns: "terminalLine" }), localization) }),
    localization.t("frame_session", { ns: "terminalLine", value: sessionId ?? localization.t("semantic_none", { ns: "terminalLine" }) })
  ]
  const lines = [
    localization.t("frame_workbench", { ns: "terminalLine" }),
    [
      localization.t("frame_status", { ns: "terminalLine", value: ready ? localization.t("semantic_ready", { ns: "terminalLine" }) : localization.t("semantic_not_ready", { ns: "terminalLine" }) }),
      localization.t("frame_mode", { ns: "terminalLine", value: terminalState(settings?.renderer.mode ?? state?.mode ?? localization.t("semantic_unknown", { ns: "terminalLine" }), localization) }),
      localization.t("frame_layout", { ns: "terminalLine", value: terminalState(settings?.renderer.layout ?? state?.layout ?? localization.t("semantic_unknown", { ns: "terminalLine" }), localization) }),
      localization.t("frame_model", { ns: "terminalLine", value: settings?.profile.activeModelEndpointId ?? localization.t("semantic_unknown", { ns: "terminalLine" }) }),
      localization.t("frame_theme", { ns: "terminalLine", value: terminalState(settings?.renderer.preferences.theme ?? state?.preferences.theme ?? localization.t("semantic_system", { ns: "terminalLine" }), localization) }),
      localization.t("frame_density", { ns: "terminalLine", value: terminalState(settings?.renderer.preferences.density ?? state?.preferences.density ?? localization.t("semantic_comfortable", { ns: "terminalLine" }), localization) }),
      localization.t("frame_session", { ns: "terminalLine", value: sessionId ?? localization.t("semantic_none", { ns: "terminalLine" }) }),
      localization.t("frame_conversation", { ns: "terminalLine", conversationState: terminalState(conversationState, localization) }),
      localization.t("frame_goal", { ns: "terminalLine", goalState: terminalState(goalState, localization) }),
      localization.t("frame_assistantCommands", { ns: "terminalLine", assistantCommandCount: assistantCommandCount }),
      localization.t("frame_events", { ns: "terminalLine", eventCount: eventCount }),
      localization.t("frame_diagnostics", { ns: "terminalLine", length: snapshot.diagnostics.length })
    ].join(" | "),
    "",
    localization.t("frame_status2", { ns: "terminalLine" }),
    ...statusLabels.map((label) => `  ${label}`)
  ]
  return {
    kind: "tui.frame",
    generatedAt: snapshot.generatedAt,
    title: localization.t("frame_workbench", { ns: "terminalLine" }),
    ready,
    mode: settings?.renderer.mode ?? state?.mode ?? "unknown",
    layout: settings?.renderer.layout ?? state?.layout ?? "unknown",
    ...(sessionId === undefined
      ? {}
      : { selectedSessionId: sessionId }),
    commandCount: snapshot.descriptor.ok
      ? snapshot.descriptor.value.commandCount
      : 0,
    assistantCommandCount,
    statusCount: statusLabels.length,
    diagnosticCount: snapshot.diagnostics.length,
    eventCount,
    lines,
    text: lines.join("\n")
  }
}

function goalStateFromResult(
  result: ReadGoalResult
): string {
  if (result.kind === "assistant.goal.found") return result.goal.state
  if (result.kind === "assistant.goal.missing") return "missing"
  return "no-session"
}

function conversationStateFromResult(
  result: TuiConversationOperation
): string {
  if (result.kind === "assistant.conversation-operation.found") {
    return result.operation.state
  }
  if (result.kind === "assistant.conversation-operation.rejected") {
    return "rejected"
  }
  if (result.kind === "assistant.conversation-operation.missing") {
    return "missing"
  }
  return "untracked"
}
