import {
  createScreenLocalization,
  type ScreenLocalization,
  type ScreenNotice,
  ScreenMessageError
} from "../i18n/screen.js"
import type {
  AppCommandInputSchema,
  AppCommandInputValueSchema
} from "@wanex/extension"
import type {
  CommandCatalogReadModel,
  CommandInvocationPreview,
  ExecuteCommandResult
} from "@wanex/assistant/surface"
import type {
  OverlayHandle,
  SelectItem,
  SelectListTheme,
  TUI
} from "@earendil-works/pi-tui"
import {
  parseTuiCommandInputValue,
  tuiCommandInputAnnotation,
  tuiCommandInputLabel
} from "../input/value.js"
import {
  TuiConfirmationOverlay,
  TuiFilterableSelectOverlay,
  TuiInputOverlay,
  TuiSelectOverlay
} from "./components.js"
import type { TuiFullScreenClient } from "./types.js"
import {
  isTerminalBuiltinCommand,
  terminalBuiltinFieldLabel,
  terminalCommandCategory,
  terminalCommandTitle
} from "../presentation/builtin-command.js"

type AssistantCommand = CommandCatalogReadModel["commands"][number]

export interface TuiCommandPalette {
  open(): void
  close(): void
  invalidate(): void
  isOpen(): boolean
}

export function createTuiCommandPalette(options: {
  readonly tui: Pick<TUI, "showOverlay">
  readonly theme: SelectListTheme
  readonly client: Pick<
    TuiFullScreenClient,
    | "readAssistantCommands"
    | "previewAssistantCommandInvocation"
    | "executeAssistantCommand"
  >
  readonly canOpen: () => boolean
  readonly perform: (action: () => Promise<void>) => Promise<void>
  readonly refreshCanonical: () => Promise<void>
  readonly accepted: (message: ScreenNotice) => void
  readonly rejected: (message: ScreenNotice) => void
},
  screen: ScreenLocalization = createScreenLocalization()
): TuiCommandPalette {
  let overlay: OverlayHandle | undefined
  let active = false
  let workflow = 0

  return {
    open() {
      if (!options.canOpen() || active) return
      active = true
      const token = ++workflow
      void options.perform(async () => {
        try {
          const envelope = await options.client.readAssistantCommands()
          if (!isCurrent(token)) return
          if (!envelope.ok) {
            rejectAndClose(
              token,
              screen.message("readAssistantCommandsFailed", {
                p0: envelope.error.message
              })
            )
            return
          }
          const commands = envelope.value.commands.filter(
            (command) => command.paletteVisibility === "visible"
          )
          if (commands.length === 0) {
            rejectAndClose(token,
              screen.message("noAssistantCommandsAreAvailable")
            )
            return
          }
          showCommandPicker(commands, token)
        } catch (error) {
          rejectAndClose(token, safeErrorMessage(error))
        }
      })
    },
    close,
    invalidate() {
      if (!active) return
      close()
      options.rejected(
        screen.message("assistantCommandsChangedReopenTheCommandPalette")
      )
    },
    isOpen: () => active
  }

  function showCommandPicker(
    commands: readonly AssistantCommand[],
    token: number
  ): void {
    const byId = new Map(commands.map((command) => [command.id, command]))
    const items: SelectItem[] = commands.map((command) => ({
      value: command.id,
      get label() {
        return terminalCommandTitle(command, screen.input)
      },
      get description() {
        return commandDescription(command, screen)
      }
    }))
    showOverlay(
      new TuiFilterableSelectOverlay(
        () => screen.t("assistantCommands"), items, {
        theme: options.theme,
        onCancel: close,
        onSelect(item) {
          const command = byId.get(item.value)
          if (command === undefined || !isCurrent(token)) return
          collectCommandInput(command, token)
        }
      }, screen),
      token
    )
  }

  function collectCommandInput(command: AssistantCommand, token: number): void {
    const schema = command.inputSchema
    if (schema === undefined) {
      void preview(command, undefined, token)
      return
    }
    if (schema.additionalProperties !== false) {
      showOpenObjectInput(command, schema, token)
      return
    }
    collectClosedObjectInput(command, schema, token)
  }

  function showOpenObjectInput(
    command: AssistantCommand,
    schema: AppCommandInputSchema,
    token: number
  ): void {
    showOverlay(
      new TuiInputOverlay({
        get title() {
          return screen.t("input", { p0: terminalCommandTitle(command, screen.input) })
        },
        get description() {
          return screen.t(
            "enterOneJSONObjectAssistantValidatesItsFullSchemaBeforeExecution"
          )
        },
        onCancel: close,
        onSubmit(raw) {
          const parsed = parseTuiCommandInputValue(schema, raw, screen.input)
          if (!parsed.ok) return inputError(schema, raw)
          void preview(command, parsed.value, token)
          return undefined
        }
      }, screen),
      token
    )
  }

  function collectClosedObjectInput(
    command: AssistantCommand,
    schema: AppCommandInputSchema,
    token: number
  ): void {
    const properties = Object.entries(schema.properties ?? {})
    const input: Record<string, unknown> = Object.create(null) as Record<
      string,
      unknown
    >

    collectProperty(0)

    function collectProperty(index: number): void {
      if (!isCurrent(token)) return
      const property = properties[index]
      if (property === undefined) {
        void preview(command, input, token)
        return
      }
      const [name, valueSchema] = property
      const required = schema.required?.includes(name) === true
      if (!required) {
        showOptionalDecision(command, name, valueSchema, token, (included) => {
          if (!included) {
            collectProperty(index + 1)
            return
          }
          collectValue(command, name, valueSchema, token, (value) => {
            setInputProperty(input, name, value)
            collectProperty(index + 1)
          })
        })
        return
      }
      collectValue(command, name, valueSchema, token, (value) => {
        setInputProperty(input, name, value)
        collectProperty(index + 1)
      })
    }
  }

  function showOptionalDecision(
    command: AssistantCommand,
    name: string,
    schema: AppCommandInputValueSchema,
    token: number,
    complete: (included: boolean) => void
  ): void {
    const label = () => commandFieldLabel(command, name, schema, screen)
    showSelection(
      () => screen.t("include", { p0: terminalCommandTitle(command, screen.input), p1: label() }),
      [
        {
          value: "no",
          get label() {
            return screen.t("no")
          },
          get description() {
            return screen.t("leaveThisFieldAbsent")
          }
        },
        {
          value: "yes",
          get label() {
            return screen.t("yes")
          },
          get description() {
            return (
              tuiCommandInputAnnotation(schema, screen.input).trim() ||
              screen.t("provideAValue")
            )
          }
        }
      ],
      token,
      (item) => complete(item.value === "yes")
    )
  }

  function collectValue(
    command: AssistantCommand,
    name: string,
    schema: AppCommandInputValueSchema,
    token: number,
    complete: (value: unknown) => void
  ): void {
    const label = () => commandFieldLabel(command, name, schema, screen)
    const choices = scalarChoices(schema)
    if (choices !== undefined) {
      const values = new Map<string, unknown>(
        choices.map((value, index) => [`choice:${index}`, value] as const)
      )
      showSelection(
        () => `${terminalCommandTitle(command, screen.input)} | ${label()}`,
        choices.map((value, index) => ({
          value: `choice:${index}`,
          get label() {
            return JSON.stringify(value)
          }
        })),
        token,
        (item) => {
          if (!values.has(item.value)) return
          complete(values.get(item.value))
        }
      )
      return
    }
    showOverlay(
      new TuiInputOverlay(
        {
          get title() {
            return `${terminalCommandTitle(command, screen.input)} | ${label()}`
          },
          get description() {
            const jsonHint =
              schema.type === "object" || schema.type === "array"
                ? screen.t("enterAJSONAssistantValidatesNestedConstraints", {
                  p0: schema.type
                })
                : undefined
            return [jsonHint,
              tuiCommandInputAnnotation(schema, screen.input).trim()]
              .filter((value): value is string => Boolean(value))
              .join(" ")
          },
          onCancel: close,
          onSubmit(raw) {
            const parsed = parseTuiCommandInputValue(schema, raw, screen.input)
            if (!parsed.ok) return inputError(schema, raw)
            complete(parsed.value)
            return undefined
          }
        }, screen),
      token
    )
  }

  function inputError(
    schema: AppCommandInputValueSchema,
    raw: string
  ): ScreenNotice {
    return screen.defer(() => {
      const parsed = parseTuiCommandInputValue(schema, raw, screen.input)
      return parsed.ok ? "" : parsed.message
    })
  }
  function showSelection(
    title: string | (() => string),
    items: readonly SelectItem[],
    token: number,
    onSelect: (item: SelectItem) => void
  ): void {
    showOverlay(
      new TuiSelectOverlay(title, items, {
        selectedIndex: 0,
        theme: options.theme,
        onCancel: close,
        onSelect
      }, screen),
      token
    )
  }

  async function preview(
    command: AssistantCommand,
    input: unknown,
    token: number
  ): Promise<void> {
    hideOverlay()
    await options.perform(async () => {
      try {
        const envelope = await options.client.previewAssistantCommandInvocation({
          commandId: command.id,
          ...(input === undefined ? {} : { input })
        })
        if (!isCurrent(token)) return
        if (!envelope.ok) {
          rejectAndClose(
            token,
            screen.message("previewAssistantCommandInvocationFailed", {
              p0: envelope.error.message
            })
          )
          return
        }
        if (envelope.value.kind !== "runnable") {
          rejectPreview(token, envelope.value)
          return
        }
        showConfirmation(command, input, envelope.value, token)
      } catch (error) {
        rejectAndClose(token, safeErrorMessage(error))
      }
    })
  }

  function showConfirmation(
    command: AssistantCommand,
    input: unknown,
    previewResult: Extract<
      CommandInvocationPreview,
      { readonly kind: "runnable" }
    >,
    token: number
  ): void {
    showOverlay(
      new TuiConfirmationOverlay({
        get title() {
          return screen.t("execute", { p0: terminalCommandTitle(command, screen.input) })
        },
        get details() {
          return [
            screen.t("command", { p0: previewResult.commandId }),
            screen.t("source", { p0: sourceLabel(command) }),
            ...(input === undefined
              ? []
              : [
                screen.t("inputLabel", { p0: summarizeCommandInput(input) })
              ])
          ]
        },
        theme: options.theme,
        get confirmLabel() {
          return screen.t("executeCommand")
        },
        onCancel: close,
        onConfirm() {
          void execute(command, input, token)
        }
      }, screen),
      token
    )
  }

  async function execute(
    command: AssistantCommand,
    input: unknown,
    token: number
  ): Promise<void> {
    hideOverlay()
    await options.perform(async () => {
      try {
        const envelope = await options.client.executeAssistantCommand({
          commandId: command.id,
          ...(input === undefined ? {} : { input })
        })
        if (!isCurrent(token)) return
        if (!envelope.ok) {
          rejectAndClose(
            token,
            screen.message("executeAssistantCommandFailed", {
              p0: envelope.error.message
            })
          )
          return
        }
        if (envelope.value.kind === "rejected") {
          rejectExecution(token, envelope.value)
          return
        }
        finish(token)
        options.accepted(
          screen.defer(() => screen.t("commandCompleted", { p0: terminalCommandTitle(command, screen.input) }))
        )
        await options.refreshCanonical()
      } catch (error) {
        rejectAndClose(token, safeErrorMessage(error))
      }
    })
  }

  function rejectPreview(
    token: number,
    previewResult: Extract<
      CommandInvocationPreview,
      { readonly kind: "rejected" }
    >
  ): void {
    const details =
      "inputValidation" in previewResult
        ? previewResult.inputValidation?.issues[0]
        : undefined
    rejectAndClose(
      token,
      commandRejectionNotice(previewResult, details, screen)
    )
  }

  function rejectExecution(
    token: number,
    result: Extract<ExecuteCommandResult, { readonly kind: "rejected" }>
  ): void {
    const details = result.inputValidation?.issues[0]
    rejectAndClose(
      token, commandRejectionNotice(result, details, screen))
  }

  function showOverlay(
    component: Parameters<TUI["showOverlay"]>[0],
    token: number
  ): void {
    if (!isCurrent(token)) return
    hideOverlay()
    overlay = options.tui.showOverlay(component, {
      width: "80%",
      minWidth: 36,
      maxHeight: "80%",
      margin: 1
    })
  }

  function hideOverlay(): void {
    overlay?.hide()
    overlay = undefined
  }

  function rejectAndClose(token: number, message: ScreenNotice): void {
    if (!isCurrent(token)) return
    finish(token)
    options.rejected(message)
  }

  function finish(token: number): void {
    if (!isCurrent(token)) return
    hideOverlay()
    active = false
    workflow += 1
  }

  function close(): void {
    hideOverlay()
    active = false
    workflow += 1
  }

  function isCurrent(token: number): boolean {
    return active && workflow === token
  }
}

function scalarChoices(
  schema: AppCommandInputValueSchema
): readonly (string | number | boolean)[] | undefined {
  if (
    schema.type === "string" ||
    schema.type === "number" ||
    schema.type === "integer" ||
    schema.type === "boolean"
  ) {
    if (schema.enum !== undefined) return schema.enum
    if (schema.type === "boolean") return [true, false]
  }
  return undefined
}

function commandDescription(command: AssistantCommand,
  screen: ScreenLocalization = createScreenLocalization()
): string {
  return [command.category === undefined ? screen.t("other") : terminalCommandCategory(command, screen.input), sourceLabel(command), command.id].join(
    " | "
  )
}

function commandFieldLabel(
  command: AssistantCommand,
  name: string,
  schema: AppCommandInputValueSchema,
  screen: ScreenLocalization
): string {
  const builtin = screen.locale === "zh-CN" && isTerminalBuiltinCommand(command)
    ? terminalBuiltinFieldLabel(name, screen.input)
    : undefined
  return builtin ?? schema.title ?? tuiCommandInputLabel(name)
}

function sourceLabel(command: AssistantCommand): string {
  return `${command.sourceKind}/${command.sourceScope}/${command.trust}`
}

function setInputProperty(
  input: Record<string, unknown>,
  name: string,
  value: unknown
): void {
  Object.defineProperty(input, name, {
    value,
    enumerable: true,
    configurable: true,
    writable: true
  })
}

function summarizeCommandInput(input: unknown): string {
  const serialized = JSON.stringify(input)
  if (serialized === undefined) return "undefined"
  return serialized.length <= 240 ? serialized : `${serialized.slice(0, 237)}...`
}

function safeErrorMessage(error: unknown): ScreenNotice {
  return error instanceof ScreenMessageError
    ? error.notice
    : error instanceof Error ? error.message : String(error)
}
function commandRejectionNotice(
  result: {
    readonly reason:
    | "command_not_found"
    | "unsupported_handler_ref"
    | "invalid_input"
    | "provider_not_ready"
    | "execution_failed"
    readonly message: string
  },
  details: { readonly path: string; readonly message: string } | undefined,
  screen: ScreenLocalization
): ScreenNotice {
  const keys = {
    command_not_found: "commandNotFoundNotice",
    unsupported_handler_ref: "commandHandlerNotice",
    invalid_input: "commandInputNotice",
    provider_not_ready: "commandProviderNotice",
    execution_failed: "commandExecutionNotice"
  } as const
  const message = screen.message(keys[result.reason], {
    message: result.message
  })
  return details === undefined
    ? message
    : screen.message("commandIssueNotice", {
      message,
      path: details.path,
      issue: details.message
    })
}
