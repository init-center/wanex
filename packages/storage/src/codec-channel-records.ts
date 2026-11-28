import type {
  ChannelBindingRecord,
  ChannelDeliveryRecord,
  ChannelInboundEventRecord,
  ChannelProjectionRecord,
  JsonValue
} from "@wanex/protocol"

import { rpcRecord, withOptionalFields } from "./codec-helpers.js"
import {
  expectChannelBindingState,
  expectChannelDeliveryState,
  expectChannelInboundEventState,
  expectChannelProjectionState,
  expectChannelProjectionTargetKind
} from "./codec-channel-enums.js"

export function fromRpcChannelBindingRecord(value: JsonValue): ChannelBindingRecord {
  const r = rpcRecord(value, "channel_binding", "channel binding")
  return withOptionalFields(
    {
      id: r.str("id"),
      connectorId: r.str("connector_id"),
      channelKind: r.str("channel_kind"),
      channelId: r.str("channel_id"),
      externalIdentityId: r.str("external_identity_id"),
      principalId: r.str("principal_id"),
      state: expectChannelBindingState(r.raw.state),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    {
      displayName: r.optStr("display_name"),
      metadata: r.optJson("metadata"),
      revokedAt: r.optNum("revoked_at")
    }
  )
}

export function fromRpcChannelInboundEventRecord(value: JsonValue): ChannelInboundEventRecord {
  const r = rpcRecord(value, "channel_inbound_event", "channel inbound event")
  return withOptionalFields(
    {
      id: r.str("id"),
      connectorId: r.str("connector_id"),
      channelKind: r.str("channel_kind"),
      channelId: r.str("channel_id"),
      externalEventId: r.str("external_event_id"),
      senderExternalIdentityId: r.str("sender_external_identity_id"),
      payload: r.raw.payload ?? null,
      state: expectChannelInboundEventState(r.raw.state),
      receivedAt: r.num("received_at"),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    {
      externalThreadId: r.optStr("external_thread_id"),
      principalId: r.optStr("principal_id"),
      metadata: r.optJson("metadata")
    }
  )
}

export function fromRpcChannelDeliveryRecord(value: JsonValue): ChannelDeliveryRecord {
  const r = rpcRecord(value, "channel_delivery", "channel delivery")
  return withOptionalFields(
    {
      id: r.str("id"),
      connectorId: r.str("connector_id"),
      channelKind: r.str("channel_kind"),
      channelId: r.str("channel_id"),
      principalId: r.str("principal_id"),
      payload: r.raw.payload ?? null,
      state: expectChannelDeliveryState(r.raw.state),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    {
      targetExternalIdentityId: r.optStr("target_external_identity_id"),
      externalThreadId: r.optStr("external_thread_id"),
      metadata: r.optJson("metadata"),
      schedulerJobId: r.optStr("scheduler_job_id"),
      finishedAt: r.optNum("finished_at")
    }
  )
}

export function fromRpcChannelProjectionRecord(value: JsonValue): ChannelProjectionRecord {
  const r = rpcRecord(value, "channel_projection", "channel projection")
  return withOptionalFields(
    {
      id: r.str("id"),
      inboundEventId: r.str("inbound_event_id"),
      targetKind: expectChannelProjectionTargetKind(r.raw.target_kind),
      state: expectChannelProjectionState(r.raw.state),
      target: r.raw.target ?? null,
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    {
      targetId: r.optStr("target_id"),
      targetJobId: r.optStr("target_job_id"),
      metadata: r.optJson("metadata"),
      idempotencyKey: r.optStr("idempotency_key")
    }
  )
}
