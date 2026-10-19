import { createLineLocalization, type LineLocalization } from "../i18n/line.js"
import { terminalCommandTitle, terminalCommandCategory } from "./builtin-command.js"
import type {
  CommandCatalogReadModel,
  SurfaceClientCommandEnvelope
} from "@wanex/assistant/surface"
import type {
  TuiRenderedCommandCatalog
} from "../model.js"

export function renderTuiCommandCatalog(
  result: SurfaceClientCommandEnvelope<CommandCatalogReadModel>,
  localization: LineLocalization = createLineLocalization()
): TuiRenderedCommandCatalog {
  if (!result.ok) {
    const lines = [
      localization.t("commandCatalog_commands", { ns: "terminalLine" }),
      localization.t("commandCatalog_statusError", { ns: "terminalLine" }),
      localization.t("commandCatalog_error", { ns: "terminalLine", message: result.error.message })
    ]
    return {
      kind: "tui.command-catalog",
      ok: false,
      commandCount: 0,
      diagnosticCount: 0,
      commands: [],
      diagnostics: [],
      lines,
      text: lines.join("\n")
    }
  }

  const lines = [
    localization.t("commandCatalog_commands", { ns: "terminalLine" }),
    localization.t("commandCatalog_commands2", { ns: "terminalLine", length: result.value.commands.length }),
    localization.t("commandCatalog_diagnostics", { ns: "terminalLine", length: result.value.diagnostics.length }),
    ...result.value.commands.map((command, index) =>
      [
        `  ${index + 1}. ${command.id} - ${terminalCommandTitle(command, localization)}`,
        localization.t("commandCatalog_category", { ns: "terminalLine", value: terminalCommandCategory(command, localization) }),
        localization.t("commandCatalog_handler", { ns: "terminalLine", handlerRef: command.handlerRef }),
        inputSummary(command, localization),
        localization.t("commandCatalog_source", { ns: "terminalLine", sourceKind: command.sourceKind, sourceId: command.sourceId })
      ].join(" | ")
    ),
    ...result.value.diagnostics.map(
      (diagnostic) =>
        localization.t("commandCatalog_diagnostic", { ns: "terminalLine", severity: diagnostic.severity, code: diagnostic.code, message: diagnostic.message })
    )
  ]
  return {
    kind: "tui.command-catalog",
    ok: true,
    commandCount: result.value.commands.length,
    diagnosticCount: result.value.diagnostics.length,
    commands: result.value.commands,
    diagnostics: result.value.diagnostics,
    lines,
    text: lines.join("\n")
  }
}

function inputSummary(
  command: CommandCatalogReadModel["commands"][number],
  localization: LineLocalization = createLineLocalization()
): string {
  const schema = command.inputSchema
  if (schema === undefined) return localization.t("commandCatalog_inputNone", { ns: "terminalLine" })
  const required = schema.required ?? []
  return required.length === 0
    ? localization.t("commandCatalog_inputSchemaOptional", { ns: "terminalLine" })
    : localization.t("commandCatalog_inputSchemaRequired", { ns: "terminalLine", value: required.join(",") })
}
