import { screenStatus } from "../i18n/screen.js"
import { screenToolTitle, screenToolPresentation } from "./activity.js"
import {
  createScreenLocalization,
  type ScreenLocalization,
  type ScreenNotice
} from "../i18n/screen.js"
import type { OverlayHandle, TUI } from "@earendil-works/pi-tui"
import type {
  ConversationApprovalItem,
  ConversationOperationReadModel
} from "@wanex/assistant"
import { resolveTuiApproval } from "../application/conversation-actions.js"
import { TuiApprovalOverlay } from "./components.js"
import type { TuiFullScreenClient } from "./types.js"

export interface TuiApprovalManager {
  synchronize(approval: ConversationApprovalItem | undefined): void
  close(): void
  isOpen(): boolean
}

export function createTuiApprovalManager(options: {
  readonly tui: Pick<TUI, "showOverlay" | "setFocus">
  readonly editor: Parameters<TUI["setFocus"]>[0]
  readonly client: Pick<
    TuiFullScreenClient,
    "resolveTrackedConversationApproval"
  >
  readonly operation: () => ConversationOperationReadModel | undefined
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
): TuiApprovalManager {
  let overlay: OverlayHandle | undefined
  let approvalKey: string | undefined

  return {
    synchronize(approval) {
      if (approval !== undefined) options.preempt()
      const nextKey =
        approval === undefined
          ? undefined
          : `${approval.approvalId}:${approval.approvalRevision}`
      if (nextKey === approvalKey) return
      hideOverlay()
      approvalKey = nextKey
      const operation = options.operation()
      if (approval === undefined || operation === undefined || options.stopped()) {
        return
      }
      const component = new TuiApprovalOverlay({
        get title() {
          return `${screenToolTitle(approval.tool, screen)} · ${screenStatus(approval.tool.risk, screen)}`
        },
        get summary() {
          return (
            screenToolPresentation(
              approval.presentation,
              approval.presentationMessages,
              screen
            ).summary ?? approval.presentation.summary
          )
        },
        get details() {
          return screenToolPresentation(
            approval.presentation,
            approval.presentationMessages,
            screen
          ).details
        },
        approveAvailable: approval.availableDecisions.includes("approve_once"),
        denyAvailable: approval.availableDecisions.includes("deny"),
        dismiss() {
          hideOverlay()
          approvalKey = undefined
          options.tui.setFocus(options.editor)
        },
        decide(decision) {
          void options.perform(async () => {
            const result = await resolveTuiApproval({
              client: options.client,
              operation,
              approvalId: approval.approvalId,
              expectedApprovalRevision: approval.approvalRevision,
              decision
            })
            if (!result.accepted) {
              options.rejected(
                screen.defer(
                  () =>
                    result.message ?? screen.t("approvalDecisionWasRejected")
                )
              )
            } else {
              options.accepted(
                screen.defer(() =>
                  decision === "approve_once"
                    ? screen.t("toolApprovedOnce")
                    : screen.t("toolDenied")
                )
              )
            }
            options.adoptOperation(result.operation)
            await options.refreshCanonical()
          })
        }
      }, screen)
      overlay = options.tui.showOverlay(component, {
        width: "80%",
        minWidth: 36,
        maxHeight: "70%",
        margin: 1
      })
    },
    close() {
      hideOverlay()
      approvalKey = undefined
    },
    isOpen: () => overlay !== undefined
  }

  function hideOverlay(): void {
    overlay?.hide()
    overlay = undefined
  }
}
