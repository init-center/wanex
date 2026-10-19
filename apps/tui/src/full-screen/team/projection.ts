import {
  createScreenLocalization,
  type ScreenLocalization
} from "../../i18n/screen.js"
import type {
  TeamConversationPageReadModel,
  TeamDeliveryReadModel,
  TeamMessageReadModel,
  TeamParticipantReadModel,
  TeamRoundReadModel
} from "@wanex/assistant"
import { terminalSingleLineText } from "../terminal-text.js"

export function projectTuiTeamTimeline(
  page: TeamConversationPageReadModel | undefined,
  screen: ScreenLocalization = createScreenLocalization()
): string {
  if (page === undefined) return screen.t("groupConversationUnavailable")
  if (page.messages.length === 0) {
    return page.conversation.mode === "coordinated"
      ? screen.t(
        "startTheGroupConversationTheCoordinatorWillReturnOnePublicResponse"
      )
      : screen.t("startTheGroupConversationActiveAgentsMayRespondToTheGroup")
  }

  const participants = new Map(
    page.participants.map((participant) => [participant.participantId, participant])
  )
  const rounds = new Map(
    page.rounds.map((round) => [round.sourceMessageId, round])
  )
  const deliveries = new Map<string, TeamDeliveryReadModel[]>()
  for (const delivery of page.deliveries) {
    const current = deliveries.get(delivery.roundId) ?? []
    current.push(delivery)
    deliveries.set(delivery.roundId, current)
  }

  return page.messages
    .map((message) => {
      const participant = participants.get(message.authorParticipantId)
      const round = message.roundId === undefined
        ? rounds.get(message.messageId)
        : page.rounds.find((candidate) => candidate.roundId === message.roundId)
      const lines = [
        `${participant?.displayName ?? screen.t("participant")} | ${messageStatus(message, screen)}`,
        ...message.content.map((part) => {
          if (part.type === "text") return part.text
          return screen.t("resourceLabel", {
            p0: part.kind,
            p1: part.mediaType === undefined ? "" : ` | ${part.mediaType}`
          })
        })
      ]
      if (round !== undefined) {
        lines.push(roundSummary(round, page.conversation.mode, screen))
        for (const delivery of deliveries.get(round.roundId) ?? []) {
          const deliveryParticipant = participants.get(delivery.participantId)
          lines.push(
            `  ${deliveryParticipant?.displayName ?? screen.t("agent")} | ${deliveryStatus(delivery, screen)}`
          )
        }
      }
      return lines.join("\n")
    })
    .join("\n\n")
}

function messageStatus(message: TeamMessageReadModel,
  screen: ScreenLocalization = createScreenLocalization()
): string {
  if (message.status === "sent") return screen.t("sent")
  if (message.status === "queued") return screen.t("queued")
  if (message.status === "failed") return screen.t("failedLabel")
  return screen.t("superseded")
}

function roundSummary(
  round: TeamRoundReadModel,
  mode: TeamConversationPageReadModel["conversation"]["mode"],
  screen: ScreenLocalization = createScreenLocalization()
): string {
  if (mode === "coordinated") {
    if (round.status === "running") return screen.t("coordinatorIsResponding")
    if (round.status === "completed") {
      return round.replied > 0 ? screen.t("coordinatorReplied")
        : screen.t("coordinatorPassed")
    }
    if (round.status === "partial") return screen.t("coordinatorDidNotFinish")
    if (round.status === "failed") return screen.t("coordinatorResponseFailed")
    return screen.t("coordinatorResponseCancelled")
  }
  if (round.status === "running") {
    return screen.t("ofAgentsFinished", {
      p0: round.replied + round.passed,
      p1: round.expected
    })
  }
  if (round.status === "completed") {
    return screen.t("replied", {
      p0: round.replied,
      p1: round.passed === 0 ? "" : screen.t("passed", { p0: round.passed })
    })
  }
  if (round.status === "partial") {
    return screen.t("repliedDidNotFinish", {
      p0: round.replied,
      p1: round.failed + round.cancelled
    })
  }
  return round.status === "failed" ? screen.t("roundFailed")
    : screen.t("roundCancelled")
}

function deliveryStatus(delivery: TeamDeliveryReadModel,
  screen: ScreenLocalization = createScreenLocalization()
): string {
  if (delivery.status === "responding") return screen.t("responding")
  if (delivery.status === "replied") return screen.t("repliedLabel")
  if (delivery.status === "passed") return screen.t("passedLabel")
  if (delivery.status === "failed") return screen.t("failedLabel")
  if (delivery.status === "cancelled") return screen.t("cancelled")
  return screen.t("waiting")
}

export function projectTuiTeamParticipant(
  participant: TeamParticipantReadModel,
  screen: ScreenLocalization = createScreenLocalization()
): string {
  const role = participant.role === undefined ? "" : ` | ${terminalSingleLineText(participant.role, { maxWidth: 80, fallback: "" })}`
  return `${terminalSingleLineText(participant.displayName, { maxWidth: 80, fallback: screen.t("participant") })} | ${participantState(participant.state, screen)}${role}`
}

function participantState(state: TeamParticipantReadModel["state"],
  screen: ScreenLocalization = createScreenLocalization()
): string {
  if (state === "active") return screen.t("active")
  if (state === "muted") return screen.t("muted")
  return screen.t("left")
}
