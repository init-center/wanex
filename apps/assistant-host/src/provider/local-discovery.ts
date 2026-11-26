import type {
  LocalDiscoveredProviderServer,
  LocalDiscoveredProviderServerId,
  LocalDiscoveredProviderServerList,
} from "../model.js"
import type { ProviderModelDiscoveryFetch } from "./model-discovery.js"

export const LOCAL_MODEL_SERVER_DISCOVERY_TIMEOUT_MS = 800
export const LOCAL_MODEL_SERVER_DISCOVERY_MAX_TIMEOUT_MS = 2_000
export const LOCAL_MODEL_SERVER_DISCOVERY_MAX_BYTES = 64 * 1024
export const LOCAL_MODEL_SERVER_DISCOVERY_MAX_MODELS = 128

export interface LocalModelServerTarget {
  readonly id: LocalDiscoveredProviderServerId
  readonly label: string
  readonly baseUrl: string
}

/** Fixed loopback-only targets; never accepts arbitrary user-supplied hosts. */
export const LOCAL_MODEL_SERVER_TARGETS: readonly LocalModelServerTarget[] = [
  { id: "ollama", label: "Ollama", baseUrl: "http://127.0.0.1:11434/v1" },
  { id: "lm-studio", label: "LM Studio", baseUrl: "http://127.0.0.1:1234/v1" },
  { id: "vllm", label: "vLLM", baseUrl: "http://127.0.0.1:8000/v1" },
] as const

export async function discoverLocalModelServers(options: {
  readonly fetch?: ProviderModelDiscoveryFetch
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
} = {}): Promise<LocalDiscoveredProviderServerList> {
  const timeoutMs = options.timeoutMs ?? LOCAL_MODEL_SERVER_DISCOVERY_TIMEOUT_MS
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > LOCAL_MODEL_SERVER_DISCOVERY_MAX_TIMEOUT_MS
  ) {
    throw new Error("Local model server discovery timeout must be from 1 to 2000 ms")
  }
  const fetchImpl = options.fetch ?? globalThis.fetch
  if (fetchImpl === undefined || options.signal?.aborted) {
    return { kind: "assistant-host.local-provider-servers", servers: [] }
  }
  const results = await Promise.all(
    LOCAL_MODEL_SERVER_TARGETS.map((target) =>
      probeLocalServer(target, fetchImpl, timeoutMs, options.signal),
    ),
  )
  const servers = results.filter(
    (entry): entry is LocalDiscoveredProviderServer => entry !== null,
  )
  return {
    kind: "assistant-host.local-provider-servers",
    servers,
  }
}

async function probeLocalServer(
  target: LocalModelServerTarget,
  fetchImpl: ProviderModelDiscoveryFetch,
  timeoutMs: number,
  outerSignal?: AbortSignal,
): Promise<LocalDiscoveredProviderServer | null> {
  if (outerSignal?.aborted) return null
  const controller = new AbortController()
  const onOuterAbort = () => controller.abort()
  outerSignal?.addEventListener("abort", onOuterAbort, { once: true })
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetchImpl(`${target.baseUrl}/models`, {
      method: "GET",
      headers: { accept: "application/json" },
      redirect: "error",
      signal: controller.signal,
    })
    if (!response.ok || response.redirected) {
      await response.body?.cancel().catch(() => {})
      return null
    }
    const bytes = await readBoundedBytes(
      response,
      LOCAL_MODEL_SERVER_DISCOVERY_MAX_BYTES,
      controller.signal,
    )
    if (bytes === null) return null
    const parsed = parseOpenAiModelIds(bytes)
    if (parsed === null) return null
    return {
      id: target.id,
      label: target.label,
      baseUrl: target.baseUrl,
      models: parsed,
    }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    outerSignal?.removeEventListener("abort", onOuterAbort)
  }
}

async function readBoundedBytes(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
): Promise<Uint8Array | null> {
  if (response.body === null) {
    const buffer = new Uint8Array(await response.arrayBuffer())
    return buffer.byteLength <= maxBytes ? buffer : null
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      if (signal.aborted) {
        await reader.cancel().catch(() => {})
        return null
      }
      const { done, value } = await reader.read()
      if (done) break
      if (value === undefined) continue
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        return null
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return merged
}

function parseOpenAiModelIds(bytes: Uint8Array): readonly string[] | null {
  let payload: unknown
  try {
    payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
  } catch {
    return null
  }
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return null
  }
  const data = (payload as Record<string, unknown>).data
  if (!Array.isArray(data)) return null
  const seen = new Set<string>()
  const models: string[] = []
  for (const entry of data) {
    if (models.length >= LOCAL_MODEL_SERVER_DISCOVERY_MAX_MODELS) break
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue
    const id = (entry as Record<string, unknown>).id
    if (
      typeof id !== "string" ||
      id.trim().length === 0 ||
      id.length > 256 ||
      id.includes("\0") ||
      seen.has(id)
    ) {
      continue
    }
    seen.add(id)
    models.push(id)
  }
  return models
}
