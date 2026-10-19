import { screenStatus } from "../i18n/screen.js"
import { screenToolTitle } from "./activity.js"
import {
  createScreenLocalization,
  type ScreenLocalization,
  type ScreenNotice,
  ScreenMessageError
} from "../i18n/screen.js"
import { randomUUID } from "node:crypto"
import type {
  EditorTheme,
  OverlayHandle,
  SelectListTheme,
  TUI
} from "@earendil-works/pi-tui"
import type {
  ConversationApprovalItem,
  ConversationOperationReadModel,
  ConversationRecoveryDecision,
  ConversationRecoveryItem,
  ReadTrackedConversationOperationResult,
  ResolveTrackedConversationRecoveryRequest
} from "@wanex/assistant"
import type { JsonValue } from "@wanex/protocol"
import {
  createTuiApprovalManager,
  type TuiApprovalManager
} from "./approval.js"
import { TuiConfirmationOverlay } from "./components.js"
import {
  decisionLabel,
  TuiRecoveryReviewOverlay,
  type TuiRecoveryAction
} from "./conversation-control-components.js"
import {
  TuiStructuredFormOverlay,
  type TuiStructuredFormField
} from "./structured-form.js"
import type { TuiConversationControlClient } from "./types.js"

type RecoveryFieldName = "reason" | "resultJson" | "errorJson"

export interface TuiConversationControlManager {
  synchronize(
    approval: ConversationApprovalItem | undefined,
    operation: ConversationOperationReadModel | undefined
  ): void
  openContextual(): void
  close(): void
  isOpen(): boolean
}

export function createTuiConversationControlManager(options: {
  readonly tui: TUI
  readonly editor: Parameters<TUI["setFocus"]>[0]
  readonly terminalRows: () => number
  readonly editorTheme: EditorTheme
  readonly selectTheme: SelectListTheme
  readonly client: TuiConversationControlClient
  readonly stopped: () => boolean
  readonly preempt: () => void
  readonly perform: (action: () => Promise<void>) => Promise<void>
  readonly adoptOperation: (
    operation: ConversationOperationReadModel | undefined
  ) => void
  readonly refreshCanonical: () => Promise<void>
  readonly accepted: (message: ScreenNotice) => void
  readonly rejected: (message: ScreenNotice) => void
},
  screen: ScreenLocalization = createScreenLocalization()
): TuiConversationControlManager {
  let overlay: OverlayHandle | undefined
  let active = false
  let workflow = 0
  let operation: ConversationOperationReadModel | undefined
  let operationKey: string | undefined
  let recoveryKey: string | undefined
  let automaticallyPresentedRecoveryKey: string | undefined
  let form: TuiStructuredFormOverlay<RecoveryFieldName> | undefined

  const approval: TuiApprovalManager = createTuiApprovalManager({
    tui: options.tui,
    editor: options.editor,
    client: options.client,
    operation: () => operation,
    stopped: options.stopped,
    preempt() {
      closeContextual()
      options.preempt()
    },
    perform: options.perform,
    adoptOperation: options.adoptOperation,
    refreshCanonical: options.refreshCanonical,
    accepted: options.accepted,
    rejected: options.rejected
  }, screen)

  return {
    synchronize(nextApproval, nextOperation) {
      const nextOperationKey = operationIdentityKey(nextOperation)
      if (operationKey !== nextOperationKey && active) closeContextual()
      operation = nextOperation
      operationKey = nextOperationKey

      const nextRecoveryKey = recoveryIdentityKey(nextOperation)
      if (recoveryKey !== nextRecoveryKey) {
        if (active) closeContextual()
        recoveryKey = nextRecoveryKey
        form = undefined
      }

      if (nextApproval !== undefined) {
        approval.synchronize(nextApproval)
        return
      }
      approval.synchronize(undefined)
      if (
        nextRecoveryKey !== undefined &&
        automaticallyPresentedRecoveryKey !== nextRecoveryKey &&
        !options.stopped()
      ) {
        automaticallyPresentedRecoveryKey = nextRecoveryKey
        options.preempt()
        openRecovery()
      }
    },
    openContextual() {
      if (active || approval.isOpen() || options.stopped()) return
      if (recoveryItems(operation).length > 0) {
        openRecovery()
        return
      }
      if (operation?.capabilities.regeneratable === true) {
        openRegeneration()
      }
    },
    close() {
      approval.close()
      closeContextual()
    },
    isOpen: () => approval.isOpen() || active
  }

  function openRecovery(): void {
    const items = recoveryItems(operation)
    if (items.length === 0) return
    active = true
    const token = ++workflow
    showRecoveryReview(items, token)
  }

  function showRecoveryReview(
    items: readonly ConversationRecoveryItem[],
    token: number
  ): void {
    showOverlay(
      new TuiRecoveryReviewOverlay({
        items,
        terminalRows: options.terminalRows,
        theme: options.selectTheme,
        onAction: (action) => showRecoveryForm(action, token),
        onCancel: closeContextual
      }, screen),
      token
    )
  }

  function showRecoveryForm(
    action: TuiRecoveryAction,
    token: number
  ): void {
    if (!isCurrent(token)) return
    form = new TuiStructuredFormOverlay({
      tui: options.tui,
      theme: options.editorTheme,
      get title() {
        return `${decisionLabel(action.decision, screen)}: ${screenToolTitle(action.item.tool, screen)}`
      },
      get fields() {
        return recoveryFields(action.decision, screen)
      },
      terminalRows: options.terminalRows,
      onCancel: () => showRecoveryReview(recoveryItems(operation), token),
      onComplete: (values) => showRecoveryConfirmation(action, values, token)
    }, screen)
    showOverlay(form, token)
  }

  function showRecoveryConfirmation(
    action: TuiRecoveryAction,
    values: Readonly<Record<RecoveryFieldName, string>>,
    token: number
  ): void {
    if (!isCurrent(token)) return
    const request = recoveryRequest(operation, action, values, screen)
    showOverlay(
      new TuiConfirmationOverlay({
        get title() {
          return screen.t("confirmationQuestion", {
            label: decisionLabel(action.decision, screen)
          })
        },
        get details() {
          return [
            screen.t("tool", {
              p0: screenToolTitle(action.item.tool, screen)
            }),
            screen.t("decision", {
              p0: decisionLabel(action.decision, screen)
            }),
            screen.t("reason", { p0: request.reason }),
            ...(request.content === undefined ? [] : [screen.t("observedResultJSONSupplied")]),
            ...(request.error === undefined ? [] : [screen.t("observedErrorJSONSupplied")])
          ]
        },
        theme: options.selectTheme,
        get confirmLabel() {
          return decisionLabel(action.decision, screen)
        },
        onConfirm: () => void submitRecovery(request, token),
        onCancel: () => {
          if (form !== undefined) showOverlay(form, token)
        }
      }, screen),
      token
    )
  }

  async function submitRecovery(
    request: ResolveTrackedConversationRecoveryRequest,
    token: number
  ): Promise<void> {
    hideOverlay()
    await options.perform(async () => {
      try {
        const result = await options.client.resolveTrackedConversationRecovery(request)
        if (!isCurrent(token)) return
        if (!result.ok) {
          rejectRecovery(token)
          return
        }
        const value = result.value
        if (value.kind === "assistant.conversation-operation.rejected") {
          options.adoptOperation(value.operation)
          rejectRecovery(token)
          return
        }
        options.adoptOperation(foundOperation(value.operation))
        options.accepted(
          screen.defer(() =>
            screen.t("accepted", { p0: decisionLabel(value.decision, screen) })
          )
        )
        closeContextual()
        await options.refreshCanonical()
      } catch {
        if (isCurrent(token)) rejectRecovery(token)
      }
    })
  }

  function rejectRecovery(token: number): void {
    options.rejected(screen.message("recoveryDecisionWasRejected"))
    if (form !== undefined) showOverlay(form, token)
    else showRecoveryReview(recoveryItems(operation), token)
  }

  function openRegeneration(): void {
    const current = operation
    if (current === undefined || !current.capabilities.regeneratable) return
    active = true
    const token = ++workflow
    showOverlay(
      new TuiConfirmationOverlay({
        get title() {
          return screen.t("regenerateResponse")
        },
        get details() {
          return [
            screen.t("currentState", {
              p0: screenStatus(current.state, screen)
            }),
            ...(current.error?.category === "capacity"
              ? [
                screen.t(
                  "useF2BeforeRegenerationToSelectADifferentModelIfNeeded"
                )
              ]
              : []),
            screen.t(
              "wanexWillStartOneFreshOperationFromTheCanonicalUserRequest"
            )
          ]
        },
        theme: options.selectTheme,
        get confirmLabel() {
          return screen.t("regenerate")
        },
        onConfirm: () => void regenerate(current, token),
        onCancel: closeContextual
      }, screen),
      token
    )
  }

  async function regenerate(
    current: ConversationOperationReadModel,
    token: number
  ): Promise<void> {
    hideOverlay()
    await options.perform(async () => {
      try {
        const result = await options.client.regenerateTrackedConversationOperation({
          sessionId: current.sessionId,
          operationId: current.operationId
        },
          { requestId: `tui-retry-${randomUUID()}` }
        )
        if (!isCurrent(token)) return
        if (!result.ok) {
          rejectRegeneration(current, token)
          return
        }
        if (result.value.kind === "assistant.conversation-operation.rejected") {
          options.adoptOperation(result.value.operation)
          rejectRegeneration(current, token)
          return
        }
        options.adoptOperation(result.value.operation)
        options.accepted(screen.message("conversationRegenerationStarted"))
        closeContextual()
        await options.refreshCanonical()
      } catch {
        if (isCurrent(token)) rejectRegeneration(current, token)
      }
    })
  }

  function rejectRegeneration(
    current: ConversationOperationReadModel,
    token: number
  ): void {
    options.rejected(screen.message("conversationRegenerationWasRejected"))
    if (!isCurrent(token)) return
    operation = current
    openRegenerationConfirmation(current, token)
  }

  function openRegenerationConfirmation(
    current: ConversationOperationReadModel,
    token: number
  ): void {
    showOverlay(
      new TuiConfirmationOverlay({
        get title() {
          return screen.t("regenerateResponse")
        },
        get details() {
          return [
            screen.t("currentState", {
              p0: screenStatus(current.state, screen)
            }),
            screen.t("thePreviousRegenerationRequestWasRejected")
          ]
        },
        theme: options.selectTheme,
        get confirmLabel() {
          return screen.t("tryRegenerationAgain")
        },
        onConfirm: () => void regenerate(current, token),
        onCancel: closeContextual
      }, screen),
      token
    )
  }

  function showOverlay(
    component: Parameters<TUI["showOverlay"]>[0],
    token: number
  ): void {
    if (!isCurrent(token)) return
    hideOverlay()
    overlay = options.tui.showOverlay(component, {
      width: "88%",
      minWidth: 40,
      maxHeight: "82%",
      margin: 1
    })
  }

  function hideOverlay(): void {
    overlay?.hide()
    overlay = undefined
  }

  function closeContextual(): void {
    hideOverlay()
    active = false
    workflow += 1
    form = undefined
  }

  function isCurrent(token: number): boolean {
    return active && workflow === token
  }
}

function recoveryFields(
  decision: ConversationRecoveryDecision,
  screen: ScreenLocalization = createScreenLocalization()
): readonly TuiStructuredFormField<RecoveryFieldName>[] {
  const confirmation =
    decision === "confirm_succeeded" || decision === "confirm_failed"
  return [
    {
      name: "reason",
      get label() {
        return screen.t("reasonLabel")
      },
      initialValue: "operator recovery decision",
      get validate() {
        return (value: string) => validateReason(value, screen)
      }
    },
    ...(confirmation
      ? [
        {
          name: "resultJson" as const,
          get label() {
            return screen.t("observedResultJSON")
          },
          initialValue: "{}",
          get validate() {
            return (value: string) => validateResultJson(value, screen)
          }
        }
      ]
      : []),
    ...(decision === "confirm_failed"
      ? [
        {
          name: "errorJson" as const,
          get label() {
            return screen.t("observedErrorJSON")
          },
          initialValue: '{"error":"confirmed failure"}',
          get validate() {
            return (value: string) => validateErrorJson(value, screen)
          }
        }
      ]
      : [])
  ]
}

function recoveryRequest(
  operation: ConversationOperationReadModel | undefined,
  action: TuiRecoveryAction,
  values: Readonly<Record<RecoveryFieldName, string>>,
  screen: ScreenLocalization = createScreenLocalization()
): ResolveTrackedConversationRecoveryRequest {
  if (operation === undefined) throw new ScreenMessageError(
    screen.message("recoveryOperationIsUnavailable"),
    screen
  )
  const confirmation =
    action.decision === "confirm_succeeded" ||
    action.decision === "confirm_failed"
  return {
    sessionId: operation.sessionId,
    recoveryId: action.item.recoveryId,
    expectedRecoveryRevision: action.item.recoveryRevision,
    decision: action.decision,
    reason: values.reason.trim(),
    ...(confirmation
      ? { content: [{ type: "json", value: parseJson(values.resultJson) }] }
      : {}),
    ...(action.decision === "confirm_failed"
      ? { error: parseJson(values.errorJson) }
      : {})
  }
}

function validateReason(value: string,
  screen: ScreenLocalization = createScreenLocalization()
): ScreenNotice | undefined {
  const reason = value.trim()
  if (reason.length === 0) return screen.message("reasonIsRequired")
  return utf8Length(reason) > 4096
    ? screen.message("reasonMustNotExceed4096Bytes")
    : undefined
}

function validateResultJson(value: string,
  screen: ScreenLocalization = createScreenLocalization()
): ScreenNotice | undefined {
  return validateJsonBytes(value, (parsed) => [{ type: "json", value: parsed }],
    screen
  )
}

function validateErrorJson(value: string,
  screen: ScreenLocalization = createScreenLocalization()
): ScreenNotice | undefined {
  return validateJsonBytes(value, (parsed) => parsed, screen)
}

function validateJsonBytes(
  value: string,
  canonicalValue: (parsed: JsonValue) => JsonValue | readonly unknown[],
  screen: ScreenLocalization = createScreenLocalization()
): ScreenNotice | undefined {
  try {
    const parsed = parseJson(value)
    return utf8Length(JSON.stringify(canonicalValue(parsed))) > 32768
      ? screen.message("jSONMustNotExceed32768Bytes")
      : undefined
  } catch {
    return screen.message("validJSONIsRequired")
  }
}

function parseJson(value: string): JsonValue {
  return JSON.parse(value) as JsonValue
}

function utf8Length(value: string): number {
  return new TextEncoder().encode(value).byteLength
}

function recoveryItems(
  operation: ConversationOperationReadModel | undefined
): readonly ConversationRecoveryItem[] {
  return operation?.state === "recovery_required"
    ? (operation.recovery?.items ?? [])
    : []
}

function recoveryIdentityKey(
  operation: ConversationOperationReadModel | undefined
): string | undefined {
  const items = recoveryItems(operation)
  if (items.length === 0) return undefined
  return items.map((item) => `${item.recoveryId}:${item.recoveryRevision}`).join("|")
}

function operationIdentityKey(
  operation: ConversationOperationReadModel | undefined
): string | undefined {
  return operation === undefined
    ? undefined
    : `${operation.sessionId}:${operation.operationId}:${operation.updatedAt}`
}

function foundOperation(
  value: ReadTrackedConversationOperationResult
): ConversationOperationReadModel | undefined {
  return value.kind === "assistant.conversation-operation.found"
    ? value.operation
    : undefined
}
