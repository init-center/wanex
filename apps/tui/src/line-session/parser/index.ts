import { createLineLocalization, type LineLocalization } from "../../i18n/line.js"
import {
  parseOptionalPositiveInteger,
  parseSelectorJsonInput,
  splitFirstToken
} from "./core.js"
import { parseGoalStartCommand } from "./goal.js"
import type { TuiLineCommand } from "./model.js"

export type { TuiLineCommand } from "./model.js"

export function parseTuiLineCommand(
  line: string,
  localization: LineLocalization = createLineLocalization()
): TuiLineCommand {
  const [name, rest] = splitFirstToken(line)
  switch (name) {
    case "language": {
      const language = rest.trim()
      return language === "system" || language === "en" || language === "zh-CN"
        ? { kind: "command", name, language }
        : { kind: "error", message: localization.t("languageUsage", { ns: "terminalLine" }) }
    }
    case "help":
    case "commands":
    case "overview":
    case "refresh":
      if (rest.length > 0) {
        return {
          kind: "error",
          message: localization.t("index_doesNotAcceptArguments", { ns: "terminalLine", name: name })
        }
      }
      return { kind: "command", name }
    case "quit":
    case "exit":
      if (rest.length > 0) {
        return {
          kind: "error",
          message: localization.t("index_doesNotAcceptArguments", { ns: "terminalLine", name: name })
        }
      }
      return { kind: "command", name: "quit" }
    case "ask":
      return parseTextCommand(rest, localization)
    case "steer": {
      const text = rest.trim()
      return text.length === 0
        ? { kind: "error", message: localization.t("index_steerRequiresGuidanceText", { ns: "terminalLine" }) }
        : { kind: "command", name: "steer", text }
    }
    case "btw":
      return parseSideQueryCommand(rest, localization)
    case "btw-cancel":
    case "btw-dismiss":
      if (rest.length > 0) {
        return {
          kind: "error",
          message: localization.t("index_doesNotAcceptArguments", { ns: "terminalLine", name: name })
        }
      }
      return { kind: "command", name }
    case "plan":
      return parsePlanCommand(rest, localization)
    case "plan-show":
    case "plan-cancel":
    case "plan-dismiss":
    case "plan-approve":
    case "plan-execute":
      if (rest.length > 0) {
        return { kind: "error", message: localization.t("index_doesNotAcceptArguments", { ns: "terminalLine", name: name }) }
      }
      return { kind: "command", name }
    case "plan-reject":
    case "plan-withdraw":
      return {
        kind: "command",
        name,
        ...(rest.trim().length === 0 ? {} : { reason: rest.trim() })
      }
    case "goal":
      if (rest.length > 0) {
        return { kind: "error", message: localization.t("index_goalDoesNotAcceptArguments", { ns: "terminalLine" }) }
      }
      return { kind: "command", name: "goal" }
    case "goal-start":
      return parseGoalStartCommand(rest, localization)
    case "goal-pause":
    case "goal-resume":
      return {
        kind: "command",
        name,
        ...(rest.length === 0 ? {} : { reason: rest })
      }
    case "goal-cancel":
      return rest.length === 0
        ? { kind: "error", message: localization.t("index_goalCancelRequiresAReason", { ns: "terminalLine" }) }
        : { kind: "command", name: "goal-cancel", reason: rest }
    case "attach":
      return parsePathCommand(rest, localization)
    case "select":
      return parseSelectCommand(rest, localization)
    case "model":
      return parseModelCommand(rest, localization)
    case "workbench":
      return parseWorkbenchCommand(rest, localization)
    case "operation":
    case "regenerate":
      return parseOptionalSessionCommand(name, rest, localization)
    case "cancel":
      return {
        kind: "command",
        name: "cancel",
        ...(rest.trim().length === 0 ? {} : { reason: rest.trim() })
      }
    case "approval-approve":
    case "approval-deny":
      return parseApprovalDecisionCommand(name, rest, localization)
    case "preview":
    case "execute":
      return parseAssistantCommandInvocation(name, rest, localization)
    case "execution":
      return parseExecutionCommand(rest, localization)
    case "events":
      return parseEventsCommand(rest, localization)
    default:
      return {
        kind: "error",
        message: localization.t("index_unknownCommand", { ns: "terminalLine", name: name })
      }
  }
}

function parseModelCommand(rest: string,
  localization: LineLocalization = createLineLocalization()): TuiLineCommand {
  const endpointId = rest.trim()
  if (endpointId.length === 0) {
    return { kind: "error", message: localization.t("index_modelRequiresAnEndpointId", { ns: "terminalLine" }) }
  }
  if (endpointId.length > 512) {
    return { kind: "error", message: localization.t("index_modelEndpointIdIsTooLong", { ns: "terminalLine" }) }
  }
  return { kind: "command", name: "model", endpointId }
}

function parseApprovalDecisionCommand(
  name: "approval-approve" | "approval-deny",
  rest: string,
  localization: LineLocalization = createLineLocalization()
): TuiLineCommand {
  const [approvalId, reason] = splitFirstToken(rest)
  if (approvalId.length === 0) {
    return { kind: "error", message: localization.t("index_requiresAnApprovalId", { ns: "terminalLine", name: name }) }
  }
  if (approvalId.length > 512) {
    return { kind: "error", message: localization.t("index_approvalIdIsTooLong", { ns: "terminalLine", name: name }) }
  }
  if (reason.length === 0) {
    return { kind: "error", message: localization.t("index_requiresAReason", { ns: "terminalLine", name: name }) }
  }
  if (reason.length > 1_024) {
    return { kind: "error", message: localization.t("index_reasonIsTooLong", { ns: "terminalLine", name: name }) }
  }
  return { kind: "command", name, approvalId, reason }
}

function parsePathCommand(rest: string,
  localization: LineLocalization = createLineLocalization()): TuiLineCommand {
  const path = rest.trim()
  if (path.length === 0) {
    return { kind: "error", message: localization.t("index_attachRequiresALocalPath", { ns: "terminalLine" }) }
  }
  return { kind: "command", name: "attach", path }
}

function parseExecutionCommand(rest: string,
  localization: LineLocalization = createLineLocalization()): TuiLineCommand {
  const jobId = rest.trim()
  if (jobId.length === 0) {
    return { kind: "error", message: localization.t("index_executionRequiresAJobId", { ns: "terminalLine" }) }
  }
  if (jobId.includes(" ")) {
    return { kind: "error", message: localization.t("index_executionAcceptsExactlyOneJobId", { ns: "terminalLine" }) }
  }
  return { kind: "command", name: "execution", jobId }
}

function parseTextCommand(rest: string,
  localization: LineLocalization = createLineLocalization()): TuiLineCommand {
  const text = rest.trim()
  if (text.length === 0) {
    return {
      kind: "error",
      message: localization.t("index_askRequiresText", { ns: "terminalLine" })
    }
  }
  return {
    kind: "command",
    name: "ask",
    text
  }
}

function parseSideQueryCommand(rest: string,
  localization: LineLocalization = createLineLocalization()): TuiLineCommand {
  const question = rest.trim()
  return question.length === 0
    ? { kind: "error", message: localization.t("index_btwRequiresAQuestion", { ns: "terminalLine" }) }
    : { kind: "command", name: "btw", question }
}

function parsePlanCommand(rest: string,
  localization: LineLocalization = createLineLocalization()): TuiLineCommand {
  const text = rest.trim()
  return text.length === 0
    ? { kind: "error", message: localization.t("index_planRequiresAPlanningRequest", { ns: "terminalLine" }) }
    : { kind: "command", name: "plan", text }
}

function parseOptionalSessionCommand(
  name: "operation" | "regenerate",
  rest: string,
  localization: LineLocalization = createLineLocalization()
): TuiLineCommand {
  const sessionId = rest.trim()
  if (sessionId.length === 0) {
    return { kind: "command", name }
  }
  if (sessionId.includes(" ")) {
    return {
      kind: "error",
      message: localization.t("index_acceptsAtMostOneSessionId", { ns: "terminalLine", name: name })
    }
  }
  return { kind: "command", name, sessionId }
}

function parseSelectCommand(rest: string,
  localization: LineLocalization = createLineLocalization()): TuiLineCommand {
  const sessionId = rest.trim()
  if (sessionId.length === 0) {
    return {
      kind: "error",
      message: localization.t("index_selectRequiresASessionId", { ns: "terminalLine" })
    }
  }
  if (sessionId.includes(" ")) {
    return {
      kind: "error",
      message: localization.t("index_selectAcceptsExactlyOneSessionId", { ns: "terminalLine" })
    }
  }
  return {
    kind: "command",
    name: "select",
    sessionId
  }
}

function parseWorkbenchCommand(rest: string,
  localization: LineLocalization = createLineLocalization()): TuiLineCommand {
  const sessionId = rest.trim()
  if (sessionId.length === 0) {
    return {
      kind: "command",
      name: "workbench"
    }
  }
  if (sessionId.includes(" ")) {
    return {
      kind: "error",
      message: localization.t("index_workbenchAcceptsAtMostOneSessionId", { ns: "terminalLine" })
    }
  }
  return {
    kind: "command",
    name: "workbench",
    sessionId
  }
}

function parseAssistantCommandInvocation(
  name: "preview" | "execute",
  rest: string,
  localization: LineLocalization = createLineLocalization()
): TuiLineCommand {
  const parsed = parseSelectorJsonInput({
    commandName: name,
    rest,
    selectorLabel: "a assistant command id"
  }, localization)
  if (!parsed.ok) {
    return {
      kind: "error",
      message: parsed.message
    }
  }
  if (parsed.selector === undefined) {
    return {
      kind: "error",
      message: localization.t("index_requiresAAssistantCommandId", { ns: "terminalLine", name: name })
    }
  }
  return {
    kind: "command",
    name,
    commandId: parsed.selector,
    ...(parsed.input === undefined ? {} : { input: parsed.input })
  }
}

function parseEventsCommand(rest: string,
  localization: LineLocalization = createLineLocalization()): TuiLineCommand {
  try {
    const limit = parseOptionalPositiveInteger(rest, "events limit", localization)
    return {
      kind: "command",
      name: "events",
      ...(limit === undefined ? {} : { limit })
    }
  } catch (error) {
    return {
      kind: "error",
      message: error instanceof Error ? error.message : String(error)
    }
  }
}
