import {
  Client, SdkError, SdkErrorCode, SdkHttpError, SseError, UnauthorizedError,
  UnsupportedProtocolVersionError, StreamableHTTPClientTransport, SSEClientTransport,
  type Transport,
} from "@modelcontextprotocol/client"
import { boundedMcpFetch } from "./http-fetch.js"
import { WanexManagedStdioClientTransport } from "./managed-stdio-transport.js"
import type { McpConnectionInfo, WanexMcpRuntimeClientOptions } from "./types.js"

export type McpConnectionFailure = "command_not_found" | "process_start_failed" | "connection_timeout"
  | "authentication_required" | "access_denied" | "protocol_unsupported" | "endpoint_unavailable" | "connect_failed"

/** Safe semantic diagnostics; upstream bodies, process output and credentials stay private. */
export class McpConnectionError extends Error {
  constructor(readonly category: McpConnectionFailure) { super(category); this.name = "McpConnectionError" }
}

export async function connectMcpClient(options: WanexMcpRuntimeClientOptions): Promise<{ client: Client; connection: McpConnectionInfo }> {
  const deadline = Date.now() + options.connectTimeoutMs
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(new McpConnectionError("connection_timeout")), options.connectTimeoutMs)
  let connecting = true
  let fallbackToSse = false
  let httpStatus: number | undefined
  const config = options.transport
  const fetchImpl = config.kind === "stdio" ? undefined : boundedMcpFetch(config.fetch)
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const response = await fetchImpl!(input, {
      ...init,
      ...(connecting ? { signal: init?.signal ? AbortSignal.any([init.signal, abort.signal]) : abort.signal } : {}),
    })
    if (connecting && init?.method?.toUpperCase() === "POST") {
      httpStatus = response.status
      fallbackToSse = [400, 404, 405].includes(response.status)
      if (fallbackToSse) {
        // A structured protocol error is evidence to diagnose, never permission
        // to switch transports. In particular do not downgrade modern errors.
        const body: unknown = await response.clone().json().catch(() => undefined)
        if (body && typeof body === "object" && "error" in body) fallbackToSse = false
      }
    }
    return response
  }
  let client: Client | undefined
  let transport: Transport | undefined
  async function attempt(kind: McpConnectionInfo["transport"], legacy = false) {
    const remaining = deadline - Date.now()
    if (remaining <= 0 || abort.signal.aborted) throw new McpConnectionError("connection_timeout")
    const preference = legacy || kind === "sse" ? "legacy" : options.protocolVersion ?? "auto"
    client = new Client({ name: `wanex-${options.id}`, version: "0.0.0" }, {
      capabilities: {},
      listMaxPages: 16,
      versionNegotiation: { mode: preference === "2026-07-28" ? { pin: preference } : preference,
        probe: { timeoutMs: preference === "2026-07-28" ? remaining : Math.max(1, Math.min(2000, Math.floor(remaining / 2))) } },
    })
    transport = config.kind === "stdio" ? new WanexManagedStdioClientTransport(config, abort.signal)
      : kind === "sse" ? new SSEClientTransport(new URL(config.url), { fetch, ...(config.authProvider ? { authProvider: config.authProvider } : {}), requestInit: { headers: { ...config.headers } } })
        : new StreamableHTTPClientTransport(new URL(config.url), { fetch, ...(config.authProvider ? { authProvider: config.authProvider } : {}), requestInit: { headers: { ...config.headers } } })
    await client.connect(transport, { timeout: remaining, signal: abort.signal })
    if (abort.signal.aborted) throw new McpConnectionError("connection_timeout")
    const protocolVersion = client.getNegotiatedProtocolVersion()
    if (!protocolVersion) throw new McpConnectionError("protocol_unsupported")
    return { client, connection: { transport: kind, protocolVersion } }
  }
  async function closeAttempt() {
    // connect may fail before Protocol attaches the transport. Both ownership
    // paths must join native cleanup before any fallback can launch a child.
    await client?.close().catch(() => undefined)
    await transport?.close()
  }
  try {
    if (config.kind !== "stdio" && config.mode === "sse" && options.protocolVersion === "2026-07-28") throw new McpConnectionError("protocol_unsupported")
    const kind = config.kind === "stdio" ? "stdio" : config.mode === "sse" ? "sse" : "streamable_http"
    try { return await attempt(kind) }
    catch (error) {
      const closedProbe = transport instanceof WanexManagedStdioClientTransport && transport.closedWhileProbing
      await closeAttempt()
      if (config.kind === "stdio" && (options.protocolVersion ?? "auto") === "auto" && closedProbe && !abort.signal.aborted) {
        // Only an observed probe close permits a fresh legacy process. SDK 2.4
        // uses distinct probe IDs, so ignored/late replies need no process retry.
        return await attempt("stdio", true)
      }
      if (config.kind !== "stdio" && (config.mode ?? "auto") === "auto" && options.protocolVersion !== "2026-07-28" && fallbackToSse && !abort.signal.aborted) return await attempt("sse", true)
      throw error
    }
  } catch (error) {
    await closeAttempt()
    throw new McpConnectionError(abort.signal.aborted ? "connection_timeout" : connectionFailure(error, config.kind === "stdio", httpStatus))
  } finally { connecting = false; clearTimeout(timer) }
}

function connectionFailure(error: unknown, stdio: boolean, httpStatus?: number, depth = 0): McpConnectionFailure {
  if (depth > 4) return "connect_failed"
  if (error instanceof McpConnectionError) return error.category
  if (error instanceof UnauthorizedError) return "authentication_required"
  if (error instanceof UnsupportedProtocolVersionError) return "protocol_unsupported"
  if (error instanceof SseError) {
    if (error.code === 401) return "authentication_required"
    if (error.code === 403) return "access_denied"
    if (error.code === 404 || error.code === 405) return "endpoint_unavailable"
  }
  if (error instanceof SdkHttpError) {
    if (error.data.status === 401) return "authentication_required"
    if (error.data.status === 403) return "access_denied"
    if ([404, 405].includes(error.data.status)) return "endpoint_unavailable"
  }
  if (error instanceof SdkError) {
    if (error.code === SdkErrorCode.RequestTimeout) return "connection_timeout"
    if (error instanceof SdkHttpError && error.data.status >= 500) return "endpoint_unavailable"
    if (httpStatus === 401) return "authentication_required"
    if (httpStatus === 403) return "access_denied"
    if (error.data && typeof error.data === "object" && "cause" in error.data) return connectionFailure(error.data.cause, stdio, undefined, depth + 1)
    if (error.code === SdkErrorCode.EraNegotiationFailed) return "protocol_unsupported"
  }
  if (stdio && error && typeof error === "object") {
    const code = "code" in error ? error.code : undefined
    if (code === "ENOENT") return "command_not_found"
    if (["EACCES", "EPERM", "ENOEXEC"].includes(String(code))) return "process_start_failed"
    if ("cause" in error && error.cause) return connectionFailure(error.cause, stdio, undefined, depth + 1)
    if (code === "startup_timeout") return "connection_timeout"
    if (code === "spawn_failed" || code === "helper_exited") return "process_start_failed"
  }
  return "connect_failed"
}
