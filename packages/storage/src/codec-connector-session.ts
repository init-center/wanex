import type {
  ConnectorSessionRecord,
  FinishConnectorSessionRequest,
  HeartbeatConnectorSessionRequest,
  JsonValue,
  ListConnectorSessionsRequest,
  StartConnectorSessionRequest
} from "@wanex/protocol"

import { rpcRecord, toRpcJsonValue, withOptionalFields } from "./codec-helpers.js"
import { expectConnectorSessionState } from "./codec-connector-enums.js"
import type {
  FinishConnectorSessionWire,
  HeartbeatConnectorSessionWire,
  ListConnectorSessionsWire,
  StartConnectorSessionWire
} from "./generated/storage-rpc.js"

export function toRpcStartConnectorSessionRequest(
  request: StartConnectorSessionRequest
): StartConnectorSessionWire {
  return {
    id: request.id ?? null,
    connector_id: request.connectorId,
    credential_id: request.credentialId,
    owner_id: request.ownerId,
    lease_ms: request.leaseMs,
    state: request.state ?? null,
    metadata: toRpcJsonValue(request.metadata ?? null),
    idempotency_key: request.idempotencyKey ?? null
  }
}

export function toRpcHeartbeatConnectorSessionRequest(
  request: HeartbeatConnectorSessionRequest
): HeartbeatConnectorSessionWire {
  return {
    session_id: request.sessionId,
    owner_id: request.ownerId,
    lease_token: request.leaseToken,
    lease_ms: request.leaseMs,
    state: request.state ?? null,
    metadata: toRpcJsonValue(request.metadata ?? null)
  }
}

export function toRpcFinishConnectorSessionRequest(
  request: FinishConnectorSessionRequest
): FinishConnectorSessionWire {
  return {
    session_id: request.sessionId,
    owner_id: request.ownerId,
    lease_token: request.leaseToken,
    state: request.state,
    metadata: toRpcJsonValue(request.metadata ?? null),
    error: toRpcJsonValue(request.error ?? null)
  }
}

export function toRpcListConnectorSessionsRequest(
  request: ListConnectorSessionsRequest
): ListConnectorSessionsWire {
  return {
    connector_id: request.connectorId ?? null,
    state: request.state ?? null,
    owner_id: request.ownerId ?? null,
    limit: request.limit ?? null
  }
}

export function fromRpcConnectorSessionRecord(value: JsonValue): ConnectorSessionRecord {
  const r = rpcRecord(value, "connector_session", "connector session")
  return withOptionalFields(
    {
      id: r.str("id"),
      connectorId: r.str("connector_id"),
      credentialId: r.str("credential_id"),
      state: expectConnectorSessionState(r.raw.state),
      ownerId: r.str("owner_id"),
      leaseToken: r.str("lease_token"),
      leaseExpiresAt: r.num("lease_expires_at"),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    {
      metadata: r.optJson("metadata"),
      lastError: r.optJson("last_error"),
      finishedAt: r.optNum("finished_at")
    }
  )
}
