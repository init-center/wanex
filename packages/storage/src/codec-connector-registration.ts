import type {
  ConnectorRegistrationRecord,
  JsonValue,
  ListConnectorRegistrationsRequest,
  PutConnectorRegistrationRequest,
  UpdateConnectorRegistrationStateRequest
} from "@wanex/protocol"

import { rpcRecord, toRpcJsonValue, withOptionalFields } from "./codec-helpers.js"
import { expectConnectorRegistrationState } from "./codec-connector-enums.js"
import type {
  ListConnectorRegistrationsWire,
  PutConnectorRegistrationWire,
  UpdateConnectorRegistrationStateWire
} from "./generated/storage-rpc.js"

export function toRpcPutConnectorRegistrationRequest(
  request: PutConnectorRegistrationRequest
): PutConnectorRegistrationWire {
  return {
    id: request.id ?? null,
    connector_id: request.connectorId,
    plugin_id: request.pluginId,
    version: request.version ?? null,
    metadata: toRpcJsonValue(request.metadata ?? null),
    idempotency_key: request.idempotencyKey ?? null
  }
}

export function toRpcListConnectorRegistrationsRequest(
  request: ListConnectorRegistrationsRequest
): ListConnectorRegistrationsWire {
  return {
    connector_id: request.connectorId ?? null,
    plugin_id: request.pluginId ?? null,
    state: request.state ?? null,
    limit: request.limit ?? null
  }
}

export function toRpcUpdateConnectorRegistrationStateRequest(
  request: UpdateConnectorRegistrationStateRequest
): UpdateConnectorRegistrationStateWire {
  return { connector_id: request.connectorId, state: request.state }
}

export function fromRpcConnectorRegistrationRecord(
  value: JsonValue
): ConnectorRegistrationRecord {
  const r = rpcRecord(value, "connector_registration", "connector registration")
  return withOptionalFields(
    {
      id: r.str("id"),
      connectorId: r.str("connector_id"),
      pluginId: r.str("plugin_id"),
      pluginVersion: r.str("plugin_version"),
      state: expectConnectorRegistrationState(r.raw.state),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    { metadata: r.optJson("metadata"), disabledAt: r.optNum("disabled_at") }
  )
}
