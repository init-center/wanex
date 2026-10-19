import { terminalState } from "../i18n/line.js"
import { createLineLocalization, type LineLocalization } from "../i18n/line.js"
import type {
  TuiRenderedWorkbench,
  TuiWorkbench
} from "../model.js"
import { singleLine } from "../line-session/text.js"

export function renderTuiWorkbench(
  value: TuiWorkbench,
  localization: LineLocalization = createLineLocalization()
): TuiRenderedWorkbench {
  if (value.kind === "assistant.workbench.no-session") {
    const lines = [
      localization.t("workbench_workbench", { ns: "terminalLine" }),
      localization.t("workbench_sessionNone", { ns: "terminalLine" }),
      "",
      localization.resolvedLanguage === "zh-CN" ? localization.t("noSession", { ns: "terminalLine" }) : value.message
    ]
    return {
      kind: "tui.workbench",
      sourceKind: value.kind,
      rowCount: 0,
      inputCount: 0,
      messageCount: 0,
      visibleTextRows: 0,
      originKinds: [],
      lines,
      text: lines.join("\n")
    }
  }
  if (value.kind === "assistant.workbench.failed") {
    const lines = [
      localization.t("workbench_workbench", { ns: "terminalLine" }),
      localization.t("workbench_session", { ns: "terminalLine", value: value.sessionId ?? localization.t("semantic_none", { ns: "terminalLine" }) }),
      "",
      localization.t("workbench_error", { ns: "terminalLine", message: value.error.message })
    ]
    return {
      kind: "tui.workbench",
      sourceKind: value.kind,
      ...(value.sessionId === undefined ? {} : { sessionId: value.sessionId }),
      rowCount: 0,
      inputCount: 0,
      messageCount: 0,
      visibleTextRows: 0,
      originKinds: [],
      lines,
      text: lines.join("\n")
    }
  }

  const workbench = value.workbench
  const summary = workbench.summary
  const lines = [
    localization.t("workbench_workbench", { ns: "terminalLine" }),
    [
      localization.t("workbench_session2", { ns: "terminalLine", sessionId: workbench.sessionId }),
      localization.t("workbench_rows", { ns: "terminalLine", rowCount: summary.rowCount }),
      localization.t("workbench_inputs", { ns: "terminalLine", inputCount: summary.inputCount }),
      localization.t("workbench_messages", { ns: "terminalLine", messageCount: summary.messageCount }),
      localization.t("workbench_visible", { ns: "terminalLine", visibleTextRows: summary.visibleTextRows })
    ].join(" | "),
    localization.t("workbench_origins", { ns: "terminalLine", value: summary.originKinds.length === 0 ? localization.t("semantic_none", { ns: "terminalLine" }) : summary.originKinds.join(",") }),
    ...(summary.latestUpdatedAt === undefined
      ? []
      : [localization.t("workbench_updated", { ns: "terminalLine", latestUpdatedAt: summary.latestUpdatedAt })]),
    "",
    localization.t("workbench_latest", { ns: "terminalLine" }),
    localization.t("workbench_user", { ns: "terminalLine", value: singleLine(summary.latestUserText ?? localization.t("semantic_none", { ns: "terminalLine" })) }),
    localization.t("workbench_assistant", { ns: "terminalLine", value: singleLine(summary.latestAssistantText ?? localization.t("semantic_none", { ns: "terminalLine" })) }),
    "",
    localization.t("workbench_actions", { ns: "terminalLine" }),
    localization.t("workbench_submit", { ns: "terminalLine", submitCommandId: workbench.actions.submitCommandId }),
    localization.t("workbench_transcript", { ns: "terminalLine", transcriptCommandId: workbench.actions.transcriptCommandId }),
    localization.t("workbench_provenance", { ns: "terminalLine", provenanceCommandId: workbench.actions.provenanceCommandId })
  ]

  return {
    kind: "tui.workbench",
    sourceKind: value.kind,
    sessionId: workbench.sessionId,
    rowCount: summary.rowCount,
    inputCount: summary.inputCount,
    messageCount: summary.messageCount,
    visibleTextRows: summary.visibleTextRows,
    originKinds: summary.originKinds,
    ...(summary.latestUpdatedAt === undefined
      ? {}
      : { latestUpdatedAt: summary.latestUpdatedAt }),
    ...(summary.latestUserText === undefined
      ? {}
      : { latestUserText: summary.latestUserText }),
    ...(summary.latestAssistantText === undefined
      ? {}
      : { latestAssistantText: summary.latestAssistantText }),
    lines,
    text: lines.join("\n")
  }
}
