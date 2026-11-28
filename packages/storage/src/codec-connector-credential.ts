import type {
  ConnectorCredentialRecord,
  JsonValue,
  ListConnectorCredentialsRequest,
  PutConnectorCredentialRequest,
  RevokeConnectorCredentialRequest
} from "@wanex/protocol"

import { rpcRecord, toRpcJsonValue, withOptionalFields } from "./codec-helpers.js"
import { expectConnectorCredentialState } from "./codec-connector-enums.js"
import type {
  ListConnectorCredentialsWire,
  PutConnectorCredentialWire,
  RevokeConnectorCredentialWire
} from "./generated/storage-rpc.js"

export function toRpcPutConnectorCredentialRequest(
  request: PutConnectorCredentialRequest
): PutConnectorCredentialWire {
  return {
    id: request.id ?? null,
    connector_id: request.connectorId,
    kind: request.kind,
    secret_ref: request.secretRef,
    metadata: toRpcJsonValue(request.metadata ?? null),
    idempotency_key: request.idempotencyKey ?? null
  }
}

export function toRpcListConnectorCredentialsRequest(
  request: ListConnectorCredentialsRequest
): ListConnectorCredentialsWire {
  return {
    connector_id: request.connectorId ?? null,
    state: request.state ?? null,
    limit: request.limit ?? null
  }
}

export function toRpcRevokeConnectorCredentialRequest(
  request: RevokeConnectorCredentialRequest
): RevokeConnectorCredentialWire {
  return { credential_id: request.credentialId }
}

export function fromRpcConnectorCredentialRecord(value: JsonValue): ConnectorCredentialRecord {
  const r = rpcRecord(value, "connector_credential", "connector credential")
  return withOptionalFields(
    {
      id: r.str("id"),
      connectorId: r.str("connector_id"),
      kind: r.str("kind"),
      secretRef: r.str("secret_ref"),
      state: expectConnectorCredentialState(r.raw.state),
      createdAt: r.num("created_at"),
      updatedAt: r.num("updated_at")
    },
    { metadata: r.optJson("metadata"), revokedAt: r.optNum("revoked_at") }
  )
}
