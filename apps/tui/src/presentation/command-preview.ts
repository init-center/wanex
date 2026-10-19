import { terminalState } from "../i18n/line.js"
import { createLineLocalization, type LineLocalization } from "../i18n/line.js"
import type {
  CommandInvocationPreview
} from "@wanex/assistant/surface"

export function renderTuiCommandPreview(
  preview: CommandInvocationPreview,
  localization: LineLocalization = createLineLocalization()
): string {
  const lines: string[] = [
    localization.t("commandPreview_commandPreview", { ns: "terminalLine" }),
    localization.t("commandPreview_status", { ns: "terminalLine", kind: terminalState(preview.kind, localization) }),
    localization.t("commandPreview_command", { ns: "terminalLine", commandId: preview.commandId })
  ]
  if (preview.kind === "runnable") {
    lines.push(localization.t("commandPreview_handler", { ns: "terminalLine", handlerRef: preview.handlerRef }))
    lines.push(localization.t("inputAccepted", { ns: "terminalLine" }))
    return lines.join("\n")
  }

  lines.push(localization.t("commandPreview_reason", { ns: "terminalLine", reason: preview.reason }))
  if (preview.handlerRef !== undefined) {
    lines.push(localization.t("commandPreview_handler", { ns: "terminalLine", handlerRef: preview.handlerRef }))
  }
  const message = localization.resolvedLanguage === "zh-CN"
    ? localization.t(`commandRejected_${preview.reason}`, { ns: "terminalLine" }) : preview.message
  lines.push(localization.t("commandPreview_message", { ns: "terminalLine", message }))
  if (localization.resolvedLanguage === "zh-CN" && preview.reason === "invalid_input") {
    lines.push(localization.t("rawDiagnostic", { ns: "terminalLine", message: preview.message }))
  }
  if (preview.reason === "provider_not_ready") {
    lines.push(localization.t("commandPreview_provider", { ns: "terminalLine", status: terminalState(preview.providerReadiness.status, localization) }))
    lines.push(localization.t("commandPreview_canRun", { ns: "terminalLine", value: preview.providerReadiness.canRun ? localization.t("semantic_yes", { ns: "terminalLine" }) : localization.t("semantic_no", { ns: "terminalLine" }) }))
  }
  return lines.join("\n")
}
