import type { BorrowedExecutionScope } from "@wanex/runtime/execution"

export type McpProtocolPreference = "auto" | "legacy" | "2026-07-28"
export type McpRemoteTransportPreference = "auto" | "streamable_http" | "sse"
export interface McpConnectionInfo {
  readonly transport: "stdio" | "streamable_http" | "sse"
  readonly protocolVersion: string
}

export type WanexMcpClientTransportConfig =
  | WanexMcpStdioClientTransportConfig
  | WanexMcpHttpClientTransportConfig

export interface WanexMcpStdioClientTransportConfig {
  readonly kind: "stdio"
  readonly command: string
  readonly args?: readonly string[]
  readonly cwd: string
  readonly env?: Readonly<Record<string, string>>
  readonly execution: Pick<BorrowedExecutionScope, "binding" | "process">
  readonly maxBufferSize?: number
}

export interface WanexMcpHttpClientTransportConfig {
  readonly kind: "streamable_http"
  readonly mode?: McpRemoteTransportPreference
  readonly url: string
  readonly authProvider?: import("./auth.js").McpOAuthProvider
  readonly fetch?: typeof globalThis.fetch
  readonly headers?: Readonly<Record<string, string>>
}

export interface WanexMcpRuntimeClientOptions {
  readonly id: string
  readonly capabilityRevision: string
  readonly transport: WanexMcpClientTransportConfig
  readonly namePrefix?: string
  readonly connectTimeoutMs: number
  readonly requestTimeoutMs: number
  readonly protocolVersion?: McpProtocolPreference
}

export interface WanexMcpClientStatus {
  readonly started: boolean
  readonly disposed: boolean
  readonly connection?: McpConnectionInfo
}

export interface McpCatalog {
  readonly capabilities: { readonly tools: boolean; readonly resources: boolean; readonly prompts: boolean };
  readonly tools: readonly { readonly name: string; readonly title?: string; readonly description?: string; readonly inputSchema: import("@wanex/protocol").JsonValue }[];
  readonly resources: readonly { readonly name: string; readonly uri: string; readonly description?: string; readonly mimeType?: string }[];
  readonly prompts: readonly { readonly name: string; readonly description?: string; readonly arguments: readonly { readonly name: string; readonly description?: string; readonly required: boolean }[] }[];
}
export interface McpContentPreview { readonly text: string; readonly truncated: boolean }
