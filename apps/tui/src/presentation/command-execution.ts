import { terminalState } from "../i18n/line.js"
import { createLineLocalization, type LineLocalization } from "../i18n/line.js"
import type { ExecuteCommandResult } from "@wanex/assistant/surface"
import type { TuiRenderedCommandExecution } from "../model.js"

export function renderTuiCommandExecution(
  result: ExecuteCommandResult,
  localization: LineLocalization = createLineLocalization()
): TuiRenderedCommandExecution {
  const lines: string[] = [
    localization.t("commandExecution_commandExecution", { ns: "terminalLine" }),
    localization.t("commandExecution_status", { ns: "terminalLine", kind: terminalState(result.kind, localization) }),
    localization.t("commandExecution_command", { ns: "terminalLine", commandId: result.commandId })
  ]
  if (result.kind !== "rejected") {
    lines.push(localization.t("commandExecution_handler", { ns: "terminalLine", handlerRef: result.handlerRef }))
    lines.push(localization.t("commandExecution_valueKind", { ns: "terminalLine", valueKind: result.summary.valueKind }))
    const message = localization.resolvedLanguage === "zh-CN"
      ? localization.t(result.kind === "submitted" ? "commandSubmitted" : "commandCompleted", { ns: "terminalLine" }) : result.summary.message
    lines.push(localization.t("commandExecution_message", { ns: "terminalLine", message }))
    lines.push(
      ...result.summary.references.map(
        (reference) => localization.t("commandExecution_reference", { ns: "terminalLine", kind: reference.kind, id: reference.id })
      )
    )
    return {
      kind: "tui.command-execution",
      state: result.kind,
      commandId: result.commandId,
      referenceCount: result.summary.references.length,
      lines,
      text: lines.join("\n")
    }
  }
  lines.push(localization.t("commandExecution_reason", { ns: "terminalLine", reason: result.reason }))
  if (result.handlerRef !== undefined) {
    lines.push(localization.t("commandExecution_handler", { ns: "terminalLine", handlerRef: result.handlerRef }))
  }
  const message = localization.resolvedLanguage === "zh-CN" && result.reason !== "execution_failed"
    ? localization.t(`commandRejected_${result.reason}`, { ns: "terminalLine" }) : result.message
  lines.push(localization.t("commandExecution_message", { ns: "terminalLine", message }))
  if (localization.resolvedLanguage === "zh-CN" && result.reason === "invalid_input") {
    lines.push(localization.t("rawDiagnostic", { ns: "terminalLine", message: result.message }))
  }
  if (result.providerReadiness !== undefined) {
    lines.push(localization.t("commandExecution_provider", { ns: "terminalLine", status: terminalState(result.providerReadiness.status, localization) }))
    lines.push(localization.t("commandExecution_canRun", { ns: "terminalLine", value: result.providerReadiness.canRun ? localization.t("semantic_yes", { ns: "terminalLine" }) : localization.t("semantic_no", { ns: "terminalLine" }) }))
  }
  return {
    kind: "tui.command-execution",
    state: "rejected",
    commandId: result.commandId,
    referenceCount: 0,
    lines,
    text: lines.join("\n")
  }
}
