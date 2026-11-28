import { ProviderModelDiscoveryError } from "../../provider/model-discovery-input.js"
import { parseProviderConnectionCommand } from "../../provider/connection-input.js"
import type { IncomingMessage, ServerResponse } from "node:http"
import type { Controller } from "@wanex/assistant-ui"
import { readJsonBody } from "../request-body.js"
import { sendJson } from "../response.js"
import type { WebNodeRequestHandlerOptions } from "../types.js"
import { isRecord, WebHostHttpError } from "../http-error.js"

/** One browser configuration owner for conversation and media endpoints. */
export async function handleProviderManagement(request: {
  readonly controller: Controller
  readonly providers?: WebNodeRequestHandlerOptions["providers"]
  readonly maxBodyBytes: number
  readonly request: IncomingMessage
  readonly response: ServerResponse
}): Promise<void> {
  const providers = request.providers
  if (providers === undefined) throw new WebHostHttpError(404, "not_found", "assistant provider management is not available")
  if (request.request.method === "GET") {
    try { sendJson(request.response, 200, { ok: true, kind: "web.provider-list-response", providers: await providers.listProviders() }) }
    catch { throw new WebHostHttpError(500, "provider_read_failed", "Provider connections could not be loaded") }
    return
  }
  const body = await readJsonBody(request.request, request.maxBodyBytes)
  let command: ReturnType<typeof parseProviderConnectionCommand> | undefined
  let connectionId: string | undefined
  if (request.request.method === "DELETE") {
    if (!isRecord(body) || typeof body.connectionId !== "string" || !body.connectionId.trim() || Buffer.byteLength(body.connectionId, "utf8") > 256) throw new WebHostHttpError(400, "invalid_provider_mutation", "invalid provider disconnect request")
    connectionId = body.connectionId
  } else {
    try { command = parseProviderConnectionCommand(body) }
    catch (error) {
      throw new WebHostHttpError(
        400,
        "invalid_provider_mutation",
        error instanceof Error && error.message.length > 0
          ? error.message
          : "invalid provider connection request"
      )
    }
  }
  let result
  try {
    if (connectionId !== undefined) result = await providers.removeProvider({ connectionId })
    else {
      if (providers.configureConnection === undefined || command === undefined) throw new WebHostHttpError(404, "not_found", "connection configuration unavailable")
      result = await providers.configureConnection(command)
    }
  } catch (error) {
    if (error instanceof WebHostHttpError) throw error
    if (error instanceof ProviderModelDiscoveryError) throw new WebHostHttpError(error.statusCode, error.code, error.message)
    throw new WebHostHttpError(500, "provider_mutation_failed", connectionId !== undefined ? "Provider could not be removed" : "Provider could not be saved")
  }
  // An acknowledged mutation must remain acknowledged even when either readback fails.
  // The UI retries reads only; it must never resend a successful credential write.
  const [snapshot, listed] = await Promise.allSettled([request.controller.refresh(), providers.listProviders()])
  sendJson(request.response, 200, { ok: true, kind: "web.provider-management-response", result,
    ...(snapshot.status === "fulfilled" ? { snapshot: snapshot.value } : {}),
    ...(listed.status === "fulfilled" ? { providers: listed.value } : {}),
    ...(snapshot.status === "rejected" || listed.status === "rejected" ? { readbackFailed: true } : {}) })
}
