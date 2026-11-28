import { randomUUID } from "node:crypto"
import type { JsonValue } from "@wanex/protocol"
import { StorageTransportError } from "@wanex/storage"
import type {
  StorageRpcRequestEnvelope,
  StorageWireTransport
} from "@wanex/storage"

export interface RemoteStorageControlPlaneRequest {
  readonly method: string
  readonly headers: Readonly<Record<string, string | undefined>>
  readonly body: unknown
}

export interface RemoteStorageControlPlaneResponse {
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  readonly body: JsonValue
}

export interface RemoteStorageAuthenticatedSubject {
  readonly subjectId: string
  readonly metadata?: Readonly<Record<string, JsonValue>>
}

export interface RemoteStorageControlPlaneOptions<
  TSubject extends RemoteStorageAuthenticatedSubject = RemoteStorageAuthenticatedSubject
> {
  readonly authenticateBearerToken: (token: string) => Promise<TSubject | null>
  readonly resolveStorageWireTransport: (
    subject: TSubject
  ) => Promise<StorageWireTransport>
}

export interface RemoteStorageControlPlane<
  TSubject extends RemoteStorageAuthenticatedSubject = RemoteStorageAuthenticatedSubject
> {
  handle(
    request: RemoteStorageControlPlaneRequest
  ): Promise<RemoteStorageControlPlaneResponse>
}

const JSON_HEADERS = {
  "content-type": "application/json"
} as const

const FORBIDDEN_STORE_SELECTOR_KEYS = new Set([
  "store",
  "storeDir",
  "storePath",
  "tenant",
  "tenantId",
  "database",
  "databaseName"
])

export function createRemoteStorageControlPlane<
  TSubject extends RemoteStorageAuthenticatedSubject = RemoteStorageAuthenticatedSubject
>(
  options: RemoteStorageControlPlaneOptions<TSubject>
): RemoteStorageControlPlane<TSubject> {
  return {
    async handle(request) {
      if (request.method.toUpperCase() !== "POST") {
        return jsonResponse(405, {
          ok: false,
          error: {
            code: "method_not_allowed",
            message: "remote storage control plane requires POST"
          }
        })
      }

      const token = parseBearerToken(request.headers)
      if (token === undefined) {
        return jsonResponse(401, {
          ok: false,
          error: {
            code: "unauthorized",
            message: "missing bearer token"
          }
        })
      }

      const subject = await options.authenticateBearerToken(token)
      if (subject === null) {
        return jsonResponse(401, {
          ok: false,
          error: {
            code: "unauthorized",
            message: "invalid bearer token"
          }
        })
      }

      const parsed = parseRemoteStorageBody(request.body)
      if (!parsed.ok) {
        return jsonResponse(parsed.status, {
          ok: false,
          error: {
            code: parsed.code,
            message: parsed.message
          }
        })
      }

      let transport: StorageWireTransport
      try {
        transport = await options.resolveStorageWireTransport(subject)
      } catch (error) {
        return jsonResponse(503, {
          ok: false,
          error: {
            code: "storage_unavailable",
            message: error instanceof Error ? error.message : "storage transport unavailable"
          }
        })
      }
      // Independent HTTP clients share a downstream wire, not a request-ID namespace.
      const requestId = randomUUID()
      let envelope: unknown
      try {
        envelope = await transport.exchange({ ...parsed.request, request_id: requestId })
      } catch (error) {
        if (
          error instanceof StorageTransportError &&
          error.code === "storage_rpc_request_id_mismatch"
        ) {
          throw error
        }
        return jsonResponse(502, {
          ok: false,
          error: {
            code: "storage_transport_failed",
            message: error instanceof Error ? error.message : "downstream storage exchange failed"
          }
        })
      }
      if (!isRecord(envelope) || envelope.request_id !== requestId) {
        throw new StorageTransportError("remote storage response ID mismatch", {
          code: "storage_rpc_request_id_mismatch"
        })
      }
      return jsonResponse(200, {
        ...envelope, request_id: parsed.request.request_id
      } as JsonValue)
    }
  }
}

export function parseBearerToken(
  headers: Readonly<Record<string, string | undefined>>
): string | undefined {
  const authorization = getHeader(headers, "authorization")
  if (authorization === undefined) {
    return undefined
  }
  const match = /^bearer\s+(.+)$/iu.exec(authorization.trim())
  if (match === null) {
    return undefined
  }
  const token = match[1]?.trim() ?? ""
  return token.length === 0 ? undefined : token
}

function parseRemoteStorageBody(
  body: unknown
):
  | {
      readonly ok: true
      readonly request: StorageRpcRequestEnvelope
    }
  | {
      readonly ok: false
      readonly status: number
      readonly code: string
      readonly message: string
    } {
  if (!isRecord(body)) {
    return {
      ok: false,
      status: 400,
      code: "invalid_body",
      message: "remote storage body must be an object"
    }
  }

  for (const key of Object.keys(body)) {
    if (FORBIDDEN_STORE_SELECTOR_KEYS.has(key)) {
      return {
        ok: false,
        status: 400,
        code: "client_store_selector_forbidden",
        message: "remote storage clients cannot select stores"
      }
    }
  }

  if (!("request" in body)) {
    return {
      ok: false,
      status: 400,
      code: "missing_request",
      message: "remote storage body missing request"
    }
  }

  if (!isRecord(body.request) || typeof body.request.request_id !== "string" ||
      body.request.request_id.length === 0) {
    return {
      ok: false, status: 400, code: "invalid_request_id",
      message: "remote storage request requires a nonempty request ID"
    }
  }

  return {
    ok: true,
    request: body.request as unknown as StorageRpcRequestEnvelope
  }
}

function getHeader(
  headers: Readonly<Record<string, string | undefined>>,
  name: string
): string | undefined {
  const direct = headers[name]
  if (direct !== undefined) {
    return direct
  }
  const lower = name.toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) {
      return value
    }
  }
  return undefined
}

function jsonResponse(
  status: number,
  body: JsonValue
): RemoteStorageControlPlaneResponse {
  return {
    status,
    headers: JSON_HEADERS,
    body
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
