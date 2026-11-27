import type {
  TeamConversationMode,
  TeamConversationState,
  TeamDeliveryRole,
  TeamDeliveryState,
  TeamDeliveryTrigger,
  TeamDiscussionRoundOutcome,
  TeamDiscussionRoundState,
  TeamMessageKind,
  TeamMessageState,
  TeamParticipantKind,
  TeamParticipantState,
  TeamRoutingOutcome,
} from "@wanex/protocol";
import { expectOneOf } from "./codec-common.js";

export const expectTeamConversationMode = (value: unknown): TeamConversationMode =>
  expectOneOf(value, "team_conversation.mode", "team conversation mode", ["orchestrated", "peer", "hybrid"]);

export const expectTeamConversationState = (value: unknown): TeamConversationState =>
  expectOneOf(value, "team_conversation.state", "team conversation state", ["open", "paused", "closed", "cancelled"]);

export const expectTeamParticipantKind = (value: unknown): TeamParticipantKind =>
  expectOneOf(value, "team_participant.kind", "team participant kind", ["user", "agent", "tool", "system"]);

export const expectTeamParticipantState = (value: unknown): TeamParticipantState =>
  expectOneOf(value, "team_participant.state", "team participant state", ["active", "muted", "left"]);

export const expectTeamMessageKind = (value: unknown): TeamMessageKind =>
  expectOneOf(value, "team_message.kind", "team message kind", ["message", "decision", "handoff", "system"]);

export const expectTeamMessageState = (value: unknown): TeamMessageState =>
  expectOneOf(value, "team_message.state", "team message state", ["admitted", "routed", "visible", "blocked", "superseded"]);

export const expectTeamRoutingOutcome = (value: unknown): TeamRoutingOutcome =>
  expectOneOf(value, "team_routing_decision.outcome", "team routing outcome", ["deliver", "blocked"]);

export const expectTeamDeliveryRole = (value: unknown): TeamDeliveryRole =>
  expectOneOf(value, "team_delivery.role", "team delivery role", ["speaker", "observer", "summarizer"]);

export const expectTeamDeliveryTrigger = (value: unknown): TeamDeliveryTrigger =>
  expectOneOf(value, "team_delivery.trigger", "team delivery trigger", ["direct", "mention", "lead", "round", "delegation"]);

export const expectTeamDeliveryState = (value: unknown): TeamDeliveryState =>
  expectOneOf(value, "team_delivery.state", "team delivery state", ["queued", "dispatched", "responded", "passed", "failed", "cancelled"]);

export const expectTeamDiscussionRoundState = (value: unknown): TeamDiscussionRoundState =>
  expectOneOf(value, "team_discussion_round.state", "team discussion round state", ["open", "closed"]);

export const expectTeamDiscussionRoundOutcome = (value: unknown): TeamDiscussionRoundOutcome =>
  expectOneOf(value, "team_discussion_round.outcome", "team discussion round outcome", ["completed", "partial", "failed", "cancelled"]);
