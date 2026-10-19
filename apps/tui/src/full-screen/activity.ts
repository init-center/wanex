import type {
  ConversationActivityMessage,
  ConversationActivityMessages
} from "@wanex/assistant"
import {
  renderTerminalActivityMessage,
  renderTerminalActivityValue
} from "../presentation/activity.js"
import type { ScreenLocalization } from "../i18n/screen.js"
import type { TuiConversationActionResult } from "../application/conversation-actions.js"

export function screenConversationActionMessage(result: TuiConversationActionResult, screen: ScreenLocalization): string | undefined {
  switch (result.messageCode) {
    case "messageEmpty": return screen.t("actionMessageEmpty")
    case "queueRequiresWork": return screen.t("actionQueueRequiresWork")
    case "guideRequiresWork": return screen.t("actionGuideRequiresWork")
    case "conversationState": {
      const states = { already_terminal: "actionAlreadyTerminal", missing: "actionMissing", target_changed: "actionTargetChanged", untracked: "actionUntracked" } as const
      const state = result.messageState ?? ""
      const key = Object.hasOwn(states, state) ? states[state as keyof typeof states] : undefined
      return screen.t("actionConversationState", { p0: key === undefined ? state.replaceAll("_", " ") : screen.t(key) })
    }
    default: return result.message
  }
}
export function screenToolTitle(
  tool: {
    readonly title: string
    readonly titleMessage?: ConversationActivityMessage
  },
  screen: ScreenLocalization
): string {
  return tool.titleMessage === undefined
    ? tool.title
    : renderTerminalActivityMessage(tool.titleMessage, screen.input)
}
export function screenToolPresentation(
  presentation:
    | {
      readonly summary: string
      readonly details?: readonly {
        readonly label: string
        readonly value: string
      }[]
    }
    | undefined,
  messages: ConversationActivityMessages | undefined,
  screen: ScreenLocalization
): {
  readonly summary: string | undefined
  readonly details: readonly {
    readonly label: string
    readonly value: string
  }[]
} {
  if (messages === undefined)
    return {
      summary: presentation?.summary,
      details: presentation?.details ?? []
    }
  return {
    summary: renderTerminalActivityMessage(messages.summary, screen.input),
    details: messages.details.map((detail) => ({
      label: renderTerminalActivityValue(detail.label, screen.input),
      value: renderTerminalActivityValue(detail.value, screen.input)
    }))
  }
}
