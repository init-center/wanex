import type { IncomingMessage, ServerResponse } from "node:http"
import type { LocalProviderCommands } from "../../model.js"
import {
  parseProviderModelDiscoveryRequest,
  ProviderModelDiscoveryError
} from "../../provider/model-discovery-input.js"
import { readJsonBody } from "../request-body.js"
import { sendJson } from "../response.js"

export async function handleProviderModelDiscovery(request: {
  readonly providers?: LocalProviderCommands | undefined
  readonly maxBodyBytes: number
  readonly request: IncomingMessage
  readonly response: ServerResponse
}): Promise<void> {
  try {
    const discover = request.providers?.discoverModels
    if (discover === undefined) {
      throw new ProviderModelDiscoveryError("provider_model_discovery_unavailable")
    }
    let input: unknown
    try {
      input = await readJsonBody(request.request, Math.min(request.maxBodyBytes, 24_576))
    } catch {
      throw new ProviderModelDiscoveryError("invalid_provider_model_discovery")
    }
    // Validate here even for an injected command, without passing normalized
    // standard URLs back as renderer-supplied overrides.
    const parsed = parseProviderModelDiscoveryRequest(input)
    const models = await discover.call(request.providers, {
      presetId: parsed.presetId,
      ...(parsed.presetId === "openai-compatible" ? { baseUrl: parsed.baseUrl } : {}),
      ...(parsed.connectionId === undefined ? {} : { connectionId: parsed.connectionId }),
      ...(parsed.credential === undefined ? {} : { credential: parsed.credential })
    })
    sendJson(request.response, 200, { ok: true, models })
  } catch (error) {
    const safe = error instanceof ProviderModelDiscoveryError ? error
      : new ProviderModelDiscoveryError("provider_model_discovery_failed")
    sendJson(request.response, safe.statusCode, {
      ok: false, error: { code: safe.code, message: safe.message }
    })
  }
}
