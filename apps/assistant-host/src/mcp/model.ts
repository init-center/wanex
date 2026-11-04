import type { McpProtocolPreference, McpRemoteTransportPreference, McpConnectionInfo, McpConnectionFailure } from "@wanex/mcp/client"
import type { ToolRegistry } from "@wanex/runtime/tools"

export type LocalMcpValueSource =
  | { readonly kind: "literal"; readonly value: string }
  | { readonly kind: "credential"; readonly ref: string }

export interface LocalMcpNamedValue {
  readonly name: string
  readonly source: LocalMcpValueSource
}

export type LocalMcpTransportDefinition =
  | {
      readonly kind: "stdio"
      readonly command: string
      readonly args: readonly string[]
      readonly cwd: string
      readonly environment: readonly LocalMcpNamedValue[]
      readonly maxBufferBytes?: number
    }
  | {
      readonly kind: "streamable_http"
      readonly mode?: McpRemoteTransportPreference
      readonly url: string
      readonly oauth?: boolean
      readonly headers: readonly LocalMcpNamedValue[]
    }

export interface LocalMcpServerDefinition {
  readonly kind: "assistant-host.mcp-server"
  readonly serverId: string
  readonly label: string
  readonly enabled: boolean
  readonly capabilityRevision: string
  readonly connectTimeoutMs: number
  readonly requestTimeoutMs: number
  readonly protocolVersion?: McpProtocolPreference
  readonly transport: LocalMcpTransportDefinition
}

export type LocalMcpServerState = "ready" | "failed" | "stopped"

export type LocalMcpFailureCategory = McpConnectionFailure
  | "invalid_definition"
  | "server_limit_exceeded"
  | "credential_unavailable"
  | "execution_unavailable"
  | "connect_failed"
  | "discovery_failed"
  | "tool_collision"
  | "authentication_required"

export interface LocalMcpServerStatus {
  readonly serverId?: string
  readonly label?: string
  readonly state: LocalMcpServerState
  readonly transport?: LocalMcpTransportDefinition["kind"]
  readonly toolCount: number
  readonly connection?: McpConnectionInfo
  readonly failure?: LocalMcpFailureCategory
}

export interface LocalMcpComposition {
  readonly fingerprint: string
  readonly tools?: ToolRegistry
  catalog?(serverId: string, capabilityRevision?: string): Promise<import("@wanex/mcp/client").McpCatalog>
  previewResource?(serverId: string, uri: string, capabilityRevision?: string): Promise<import("@wanex/mcp/client").McpContentPreview>
  previewPrompt?(serverId: string, name: string, args: Readonly<Record<string, string>>, capabilityRevision?: string): Promise<import("@wanex/mcp/client").McpContentPreview>
  status(): readonly LocalMcpServerStatus[]
  dispose(): Promise<void>
}
