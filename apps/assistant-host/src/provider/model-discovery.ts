import type { ModelReasoning } from "@wanex/protocol"
import { discoveredReasoning } from "./reasoning-discovery.js"
import type { LocalProviderModelDiscoveryRequest, LocalProviderModelList } from "../model.js"
import { LocalModelCatalogResolver } from "./catalog/resolver.js"
import { hasOfficialLifecycleExclusion, projectCandidateMetadata } from "./catalog/candidate-evidence.js"
import { knownImageModel } from "./connection-model.js"
import {
  resolveModelDiscoveryIdentity,
  type ProviderModelDiscoveryIdentityOwner
} from "./model-discovery-connection.js"
import {
  isRecord,
  parseProviderModelDiscoveryRequest,
  ProviderModelDiscoveryError
} from "./model-discovery-input.js"

export const PROVIDER_MODEL_DISCOVERY_TIMEOUT_MS = 10_000
export const PROVIDER_MODEL_DISCOVERY_MAX_BYTES = 1024 * 1024
export const PROVIDER_MODEL_DISCOVERY_MAX_MODELS = 512
export const PROVIDER_MODEL_DISCOVERY_MAX_PAGES = 8

export type ProviderModelDiscoveryFetch = (
  url: string,
  init: {
    readonly method: "GET"
    readonly headers: Readonly<Record<string, string>>
    readonly redirect: "error"
    readonly signal: AbortSignal
  }
) => Promise<Response>

export function createProviderModelDiscovery(options: ProviderModelDiscoveryIdentityOwner & {
  readonly fetch?: ProviderModelDiscoveryFetch
  readonly timeoutMs?: number
  readonly candidateCatalog?: Pick<LocalModelCatalogResolver, "isConversationModelCandidate">
  readonly includeMedia?: boolean
}): (request: LocalProviderModelDiscoveryRequest) => Promise<LocalProviderModelList> {
  const candidateCatalog = options.candidateCatalog ?? new LocalModelCatalogResolver()
  const timeoutMs = options.timeoutMs ?? PROVIDER_MODEL_DISCOVERY_TIMEOUT_MS
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 ||
    timeoutMs > PROVIDER_MODEL_DISCOVERY_TIMEOUT_MS) {
    throw new Error("Provider model discovery timeout must be from 1 to 10000 ms")
  }
  return async (input) => {
    const request = parseProviderModelDiscoveryRequest(input)
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort()
        reject(new ProviderModelDiscoveryError("provider_model_discovery_timeout"))
      }, timeoutMs)
    })
    try {
      return await Promise.race([
        discover({ owner: options, request, signal: controller.signal, candidateCatalog, includeMedia: options.includeMedia === true }),
        deadline
      ])
    } catch (error) {
      if (controller.signal.aborted) {
        throw new ProviderModelDiscoveryError("provider_model_discovery_timeout")
      }
      if (error instanceof ProviderModelDiscoveryError) throw error
      throw new ProviderModelDiscoveryError("provider_model_discovery_failed")
    } finally {
      clearTimeout(timer)
    }
  }
}

async function discover(options: {
  readonly owner: ProviderModelDiscoveryIdentityOwner & { readonly fetch?: ProviderModelDiscoveryFetch }
  readonly request: LocalProviderModelDiscoveryRequest & { readonly baseUrl: string }
  readonly signal: AbortSignal
  readonly candidateCatalog: Pick<LocalModelCatalogResolver, "isConversationModelCandidate">
  readonly includeMedia: boolean
}): Promise<LocalProviderModelList> {
  const identity = await resolveModelDiscoveryIdentity(
    options.owner, options.request, options.signal
  )
  const anthropic = options.request.presetId === "anthropic"
  const google = options.request.presetId === "google"
  const headers: Record<string, string> = { accept: "application/json" }
  if (anthropic) headers["anthropic-version"] = "2023-06-01"
  if (identity.credential !== undefined) {
    if (anthropic) headers["x-api-key"] = identity.credential
    else if (google) headers["x-goog-api-key"] = identity.credential
    else headers.authorization = `Bearer ${identity.credential}`
  }
  const reasoning = new Map<string, ModelReasoning | null>()
  const models = new Map<string, LocalProviderModelList["models"][number]>()
  const excluded = new Set<string>()
  const seenCursors = new Set<string>()
  let cursor: string | undefined
  let totalBytes = 0
  let totalModels = 0
  for (let page = 0; page < PROVIDER_MODEL_DISCOVERY_MAX_PAGES; page += 1) {
    await identity.verify()
    const url = new URL(`${options.request.baseUrl}/models`)
    if (anthropic) {
      url.searchParams.set("limit", "100")
      if (cursor !== undefined) url.searchParams.set("after_id", cursor)
    }
    if (google) {
      url.searchParams.set("pageSize", "100")
      if (cursor !== undefined) url.searchParams.set("pageToken", cursor)
    }
    let response: Response
    try {
      response = await (options.owner.fetch ?? globalThis.fetch)(url.toString(), {
        method: "GET", headers, redirect: "error", signal: options.signal
      })
    } catch {
      throw new ProviderModelDiscoveryError("provider_model_discovery_transport_failed")
    }
    try {
      await identity.verify()
      if (!response.ok || response.redirected) {
        if (!response.redirected && (response.status === 401 || response.status === 403)) {
          throw new ProviderModelDiscoveryError("provider_model_discovery_authentication_failed")
        }
        if (!response.redirected && (response.status === 404 || response.status === 405)) {
          throw new ProviderModelDiscoveryError("provider_model_discovery_unsupported")
        }
        throw new ProviderModelDiscoveryError("provider_model_discovery_unexpected_status")
      }
      const bytes = await readBoundedBody(
        response, PROVIDER_MODEL_DISCOVERY_MAX_BYTES - totalBytes, options.signal
      )
      totalBytes += bytes.byteLength
      await identity.verify()
      let body: unknown
      try {
        body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
      } catch {
        throw malformed()
      }
      if (!isRecord(body)) throw malformed()
      const data = google ? body.models : body.data
      if (!Array.isArray(data)) throw malformed()
      totalModels += data.length
      if (totalModels > PROVIDER_MODEL_DISCOVERY_MAX_MODELS) {
        throw new ProviderModelDiscoveryError("provider_model_discovery_model_limit_exceeded")
      }
      const privateValues = [identity.credential, identity.secretRef].filter(
        (value): value is string => value !== undefined
      )
      for (const rawEntry of data) {
        if (!isRecord(rawEntry)) throw malformed()
        const entry = google ? { ...rawEntry, id: typeof rawEntry.name === "string" ? rawEntry.name.replace(/^models\//, "") : undefined } : rawEntry
        if (!validId(entry.id)) throw malformed()
        const id = entry.id
        const capability = discoveredReasoning(entry, options.request.presetId)
        if (capability !== undefined) {
          if (privateValues.some(value => JSON.stringify(capability).includes(value))) throw malformed()
          if (reasoning.has(id) && JSON.stringify(reasoning.get(id)) !== JSON.stringify(capability)) throw malformed()
          reasoning.set(id, capability)
        }
        if (privateValues.some((value) => id.includes(value))) throw malformed()
        const rawName = google ? entry.displayName : anthropic ? entry.display_name : entry.name
        if (rawName !== undefined && (
          typeof rawName !== "string" || rawName.trim().length === 0 ||
          Buffer.byteLength(rawName, "utf8") > 256 ||
          /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(rawName) ||
          privateValues.some((value) => rawName.includes(value))
        )) throw malformed()
        // Validate and count every entry before filtering. A later duplicate
        // cannot restore an ID carrying explicit negative metadata on any page.
        const metadata = projectCandidateMetadata(entry)
        const media = options.includeMedia && knownImageModel(options.request.presetId, id) !== undefined
        const catalogProvider = options.request.presetId === "openai-compatible" ? undefined : options.request.presetId
        if (metadata?.lifecycle !== undefined || catalogProvider !== undefined && hasOfficialLifecycleExclusion(catalogProvider, id) || metadata?.purpose !== undefined && !media ||
          !media && catalogProvider !== undefined && !options.candidateCatalog.isConversationModelCandidate(catalogProvider, id) ||
          google && (!Array.isArray(entry.supportedGenerationMethods) || !entry.supportedGenerationMethods.includes("generateContent"))) {
          excluded.add(id)
          models.delete(id)
        }
        if (excluded.has(id)) continue
        if (!models.has(entry.id)) {
          models.set(entry.id, {
            id: entry.id,
            ...(rawName === undefined ? {} : { name: (rawName as string).trim() })
          })
        }
      }
      if (google) {
        if (body.nextPageToken === undefined || body.nextPageToken === "") return await finish()
        if (typeof body.nextPageToken !== "string" || body.nextPageToken.length > 2048 || /[\x00-\x1f\x7f]/.test(body.nextPageToken) || seenCursors.has(body.nextPageToken)) throw malformed()
        cursor = body.nextPageToken
        seenCursors.add(cursor)
        continue
      }
      if (!anthropic) {
        // Do not silently return a partial list from an unsupported paging API.
        if (body.has_more !== undefined && body.has_more !== false) throw malformed()
        return await finish()
      }
      if (typeof body.has_more !== "boolean") throw malformed()
      if (!body.has_more) return await finish()
      const last = data[data.length - 1] as unknown
      if (!validId(body.last_id) || !isRecord(last) || last.id !== body.last_id ||
        seenCursors.has(body.last_id)) throw malformed()
      cursor = body.last_id
      seenCursors.add(cursor)
    } finally {
      cancelBody(response)
    }
  }
  throw new ProviderModelDiscoveryError("provider_model_discovery_page_limit_exceeded")

  async function finish(): Promise<LocalProviderModelList> {
    await identity.verify()
    return {
      kind: "assistant-host.provider-model-list",
      models: [...models.values()].map(model => ({ ...model, ...(reasoning.has(model.id) ? { reasoning: reasoning.get(model.id)! } : {}) })).sort((left, right) =>
        left.id < right.id ? -1 : left.id > right.id ? 1 : 0
      ),
      source: "provider"
    }
  }
}

async function readBoundedBody(
  response: Response, maxBytes: number, signal: AbortSignal
): Promise<Uint8Array> {
  const declared = response.headers.get("content-length")
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > maxBytes)) {
    throw new ProviderModelDiscoveryError("provider_model_discovery_response_too_large")
  }
  if (response.body === null) throw malformed()
  const reader = response.body.getReader()
  const cancel = () => { void reader.cancel().catch(() => {}) }
  signal.addEventListener("abort", cancel, { once: true })
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    signal.throwIfAborted()
    while (true) {
      const next = await reader.read()
      signal.throwIfAborted()
      if (next.done) break
      total += next.value.byteLength
      if (total > maxBytes) {
        throw new ProviderModelDiscoveryError("provider_model_discovery_response_too_large")
      }
      chunks.push(next.value)
    }
  } catch (error) {
    cancel()
    if (error instanceof ProviderModelDiscoveryError) throw error
    throw new ProviderModelDiscoveryError("provider_model_discovery_transport_failed")
  } finally {
    signal.removeEventListener("abort", cancel)
    reader.releaseLock()
  }
  if (total === 0) throw malformed()
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

function cancelBody(response: Response): void {
  if (response.body !== null && !response.body.locked) {
    void response.body.cancel().catch(() => {})
  }
}

function validId(value: unknown): value is string {
  return typeof value === "string" && value.length <= 256 &&
    /^[A-Za-z0-9][A-Za-z0-9._:/@+\-]*$/.test(value)
}

function malformed(): ProviderModelDiscoveryError {
  return new ProviderModelDiscoveryError("provider_model_discovery_malformed_response")
}
