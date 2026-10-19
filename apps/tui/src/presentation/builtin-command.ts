import type { CommandCatalogReadModel } from "@wanex/assistant/surface"
import { terminalState, type LineLocalization } from "../i18n/line.js"

const builtinCommandKeys = {
  "assistant.agent.submit": "builtinCommand_assistant_agent_submit",
  "assistant.status": "builtinCommand_assistant_status",
  "assistant.overview.read": "builtinCommand_assistant_overview_read",
  "assistant.diagnostics.read": "builtinCommand_assistant_diagnostics_read",
  "assistant.diagnostics.detail.read": "builtinCommand_assistant_diagnostics_detail_read",
  "assistant.support.build": "builtinCommand_assistant_support_build",
  "assistant.provenance.read": "builtinCommand_assistant_provenance_read",
  "assistant.sessions.recent.read": "builtinCommand_assistant_sessions_recent_read",
  "assistant.workbench.read": "builtinCommand_assistant_workbench_read",
  "assistant.transcript.read": "builtinCommand_assistant_transcript_read",
  "assistant.context.refresh": "builtinCommand_assistant_context_refresh",
  "assistant.context.monitor.start": "builtinCommand_assistant_context_monitor_start",
  "assistant.context.monitor.stop": "builtinCommand_assistant_context_monitor_stop",
  "assistant.shutdown": "builtinCommand_assistant_shutdown"
} as const

const builtinFieldKeys = {
  "text": "builtinField_text",
  "sessionId": "builtinField_sessionId",
  "principalId": "builtinField_principalId",
  "inputId": "builtinField_inputId",
  "idempotencyKey": "builtinField_idempotencyKey",
  "jobId": "builtinField_jobId",
  "expectedTurnId": "builtinField_expectedTurnId",
  "regeneratesTurnId": "builtinField_regeneratesTurnId",
  "now": "builtinField_now",
  "recentSessionLimit": "builtinField_recentSessionLimit",
  "diagnosticLimit": "builtinField_diagnosticLimit",
  "activityLimit": "builtinField_activityLimit",
  "eventLimit": "builtinField_eventLimit",
  "jobLimit": "builtinField_jobLimit",
  "limit": "builtinField_limit",
  "beforeSequence": "builtinField_beforeSequence",
  "intervalMs": "builtinField_intervalMs"
} as const

export function isTerminalBuiltinCommand(command: CommandCatalogReadModel["commands"][number]): boolean {
  return command.sourceKind === "builtin" && command.sourceId === "assistant.backend" && Object.hasOwn(builtinCommandKeys, command.id)
}

export function terminalCommandTitle(command: CommandCatalogReadModel["commands"][number], localization: LineLocalization): string {
  return localization.resolvedLanguage === "zh-CN" && isTerminalBuiltinCommand(command)
    ? localization.t(builtinCommandKeys[command.id as keyof typeof builtinCommandKeys], { ns: "terminalLine" }) : command.title
}

export function terminalCommandCategory(command: CommandCatalogReadModel["commands"][number], localization: LineLocalization): string {
  if (command.category === undefined) return localization.t("uncategorized", { ns: "terminalLine" })
  if (isTerminalBuiltinCommand(command) && command.category === "system") return localization.t("categorySystem", { ns: "terminalLine" })
  return isTerminalBuiltinCommand(command) ? terminalState(command.category, localization) : command.category
}

export function terminalBuiltinFieldLabel(field: string, localization: LineLocalization): string | undefined {
  return Object.hasOwn(builtinFieldKeys, field)
    ? localization.t(builtinFieldKeys[field as keyof typeof builtinFieldKeys], { ns: "terminalLine" }) : undefined
}
