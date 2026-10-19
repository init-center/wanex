import { CliPresentationError } from "./i18n.js"
import {
  parseDiagnosticsCommand,
  parseSupportBundleCommand
} from "./diagnostic-command-args.js"
import { parseCommandOptions } from "./command-options.js"
import { ensureNoPositionals } from "./parse-helpers.js"
import {
  parseMemoryCommand,
  parseModelEndpointCommand
} from "./model-endpoint-command-args.js"
import type {
  CliAgentContextOptions,
  CliEnvironment,
  ParsedCommand
} from "./types.js"

export function parseCommand(
  argv: readonly string[],
  env: CliEnvironment
): ParsedCommand {
  const args = [...argv]
  const command = args.shift()
  if (
    command === undefined ||
    command === "help" ||
    command === "--help" ||
    command === "-h"
  ) {
    return { name: "help" }
  }

  const globals = parseCommandOptions(args, env)
  if (command === "init") {
    ensureNoPositionals(globals.positionals, "init")
    return { name: "init", options: globals.options }
  }
  if (command === "doctor") {
    ensureNoPositionals(globals.positionals, "doctor")
    return { name: "doctor", options: globals.options }
  }
  if (command === "events") {
    ensureNoPositionals(globals.positionals, "events")
    return {
      name: "events",
      options: globals.options,
      ...(globals.sessionId === undefined ? {} : { sessionId: globals.sessionId }),
      ...(globals.limit === undefined ? {} : { limit: globals.limit })
    }
  }
  if (command === "diagnostics") {
    return parseDiagnosticsCommand(globals)
  }
  if (command === "support-bundle") {
    return parseSupportBundleCommand(globals)
  }
  if (command === "run") {
    if (globals.positionals.length === 0) {
      throw new CliPresentationError("error_runRequiresText")
    }
    if (globals.modelEndpointId === undefined) {
      throw new CliPresentationError("error_runRequiresModelEndpoint")
    }
    return withOptionalRunOptions(
      {
        name: "run",
        options: globals.options,
        text: globals.positionals.join(" ")
      },
      globals.sessionId,
      globals.modelEndpointId,
      globals.timeoutMs,
      globals.maxSteps,
      globals.context
    )
  }
  if (command === "side-query") {
    if (globals.positionals.length === 0) {
      throw new CliPresentationError("error_sideQueryRequiresText")
    }
    if (globals.modelEndpointId === undefined) {
      throw new CliPresentationError("error_sideQueryRequiresModelEndpoint")
    }
    return withOptionalSideQueryOptions(
      {
        name: "side-query",
        options: globals.options,
        text: globals.positionals.join(" ")
      },
      globals.sessionId,
      globals.modelEndpointId,
      globals.timeoutMs,
      globals.maxOutputTokens
    )
  }
  if (command === "model-endpoint") {
    return parseModelEndpointCommand(globals)
  }
  if (command === "memory") {
    return parseMemoryCommand(globals)
  }

  throw new CliPresentationError("error_unknownCommand", { command: command })
}

function withOptionalRunOptions(
  command: Omit<
    Extract<ParsedCommand, { readonly name: "run" }>,
    "sessionId" | "modelEndpointId" | "timeoutMs" | "maxSteps" | "context"
  >,
  sessionId: string | undefined,
  modelEndpointId: string,
  timeoutMs: number | undefined,
  maxSteps: number | undefined,
  context: CliAgentContextOptions | undefined
): Extract<ParsedCommand, { readonly name: "run" }> {
  return {
    ...command,
    ...(sessionId === undefined ? {} : { sessionId }),
    modelEndpointId,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    ...(maxSteps === undefined ? {} : { maxSteps }),
    ...(context === undefined ? {} : { context })
  }
}

function withOptionalSideQueryOptions(
  command: Omit<
    Extract<ParsedCommand, { readonly name: "side-query" }>,
    "sessionId" | "modelEndpointId"
  >,
  sessionId: string | undefined,
  modelEndpointId: string,
  timeoutMs: number | undefined,
  maxOutputTokens: number | undefined
): Extract<ParsedCommand, { readonly name: "side-query" }> {
  return {
    ...command,
    ...(sessionId === undefined ? {} : { sessionId }),
    modelEndpointId,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    ...(maxOutputTokens === undefined ? {} : { maxOutputTokens })
  }
}
