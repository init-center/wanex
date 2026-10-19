import {
  createScreenLocalization,
  type ScreenLocalization,
  type ScreenNotice
} from "../i18n/screen.js"
import type { ConversationOperationReadModel } from "@wanex/assistant"
import type { TuiComposerMode } from "../application/conversation-actions.js"

export function switchTuiComposerMode(options: {
  readonly current: TuiComposerMode
  readonly requested: Exclude<TuiComposerMode, "submit">
  readonly operation?: ConversationOperationReadModel
},
  screen: ScreenLocalization = createScreenLocalization()
): {
  readonly mode: TuiComposerMode
  readonly errorMessage?: ScreenNotice
} {
  const available =
    options.operation !== undefined &&
    !options.operation.capabilities.terminal &&
    (options.requested === "queue" || options.operation.capabilities.steerable)
  if (!available) {
    return {
      mode: options.current,
      errorMessage:
        options.requested === "queue"
          ? screen.message("queueAfterCurrentRequiresActiveWork")
          : screen.message("guideCurrentIsUnavailable")
    }
  }
  return {
    mode: options.current === options.requested ? "submit" : options.requested
  }
}
