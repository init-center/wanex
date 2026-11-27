import type {
  ChannelBindingState,
  ChannelDeliveryState,
  ChannelInboundEventState,
  ChannelProjectionRecord,
  ChannelProjectionTargetKind,
} from "@wanex/protocol";
import { expectOneOf } from "./codec-common.js";

export const expectChannelBindingState = (value: unknown): ChannelBindingState =>
  expectOneOf(value, "channel_binding.state", "channel binding state", ["active", "revoked"]);

export const expectChannelInboundEventState = (value: unknown): ChannelInboundEventState =>
  expectOneOf(value, "channel_inbound_event.state", "channel inbound event state", [
    "received", "projected", "ignored", "failed",
  ]);

export const expectChannelDeliveryState = (value: unknown): ChannelDeliveryState =>
  expectOneOf(value, "channel_delivery.state", "channel delivery state", [
    "pending", "sent", "failed", "cancelled",
  ]);

export const expectChannelProjectionTargetKind = (value: unknown): ChannelProjectionTargetKind =>
  expectOneOf(value, "channel_projection.target_kind", "channel projection target kind", [
    "session.turn", "team.message", "workspace.task", "ignored",
  ]);

export const expectChannelProjectionState = (value: unknown): ChannelProjectionRecord["state"] =>
  expectOneOf(value, "channel_projection.state", "channel projection state", ["projected", "ignored"]);
