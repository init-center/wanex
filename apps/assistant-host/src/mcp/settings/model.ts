import type { McpProtocolPreference, McpRemoteTransportPreference } from "@wanex/mcp/client"
import type {
  LocalMcpManagementResultBase,
  LocalMcpRemoveServerResult,
  LocalMcpSaveServerResult,
  LocalMcpServersReadModel,
  LocalMcpSetEnabledResult,
} from "../management.js"

export type LocalMcpSettingsTransportKind = "stdio" | "streamable_http"

export type LocalMcpSettingsValueInput = { readonly kind: "credential"; readonly setupId: string } | { readonly kind: "keep" } | { readonly kind: "empty" };

export interface LocalMcpSettingsNamedValueInput {
  readonly name: string
  readonly source: LocalMcpSettingsValueInput
}

export type LocalMcpSettingsTransportInput =
  | {
      readonly kind: "stdio"
      readonly command: string
      readonly args: readonly string[]
      readonly cwd: string
      readonly environment: readonly LocalMcpSettingsNamedValueInput[]
      readonly maxBufferBytes?: number
    }
  | {
      readonly kind: "streamable_http"
      readonly mode?: McpRemoteTransportPreference
      readonly url: string
      readonly oauth?: boolean
      readonly headers: readonly LocalMcpSettingsNamedValueInput[]
    }

export interface LocalMcpSettingsSaveServerRequest {
  readonly serverId: string
  readonly expectedRevision: number | null
  readonly label: string
  readonly enabled: boolean
  readonly connectTimeoutMs: number
  readonly requestTimeoutMs: number
  readonly protocolVersion?: McpProtocolPreference
  readonly transport: LocalMcpSettingsTransportInput
}

export interface LocalMcpSettingsUpdateServerRequest {
  readonly serverId: string
  readonly expectedRevision: number
  readonly label: string
}

export interface LocalMcpCredentialSetupRequest {
  readonly serverId: string
  readonly transport: LocalMcpSettingsTransportKind
  readonly name: string
  readonly value: string
}

export interface LocalMcpCredentialSetupResult {
  readonly kind: "assistant-host.mcp-credential-setup"
  readonly setupId: string
  readonly expiresAt: number
}

export type LocalMcpSettingsSaveServerResult = LocalMcpSaveServerResult & {
  readonly credentialCleanupPending: boolean
}

export type LocalMcpSettingsUpdateServerResult = LocalMcpSaveServerResult & {
  readonly credentialCleanupPending: boolean
}

export type LocalMcpSettingsRemoveServerResult = LocalMcpRemoveServerResult & {
  readonly credentialCleanupPending: boolean
}

export interface LocalMcpServerDetail {
  readonly serverId: string;
  readonly revision: number;
  readonly label: string;
  readonly enabled: boolean;
  readonly connectTimeoutMs: number;
  readonly requestTimeoutMs: number;
  readonly protocolVersion?: McpProtocolPreference
  readonly transport: LocalMcpSettingsTransportInput;
}
export interface LocalMcpSettingsPort {
  beginAuth?(request: { readonly serverId: string; readonly expectedRevision: number }): Promise<{ readonly state: string; readonly authorizationUrl: string }>;
  authStatus?(request: { readonly state: string }): Promise<{ readonly status: "pending" | "complete" | "failed" | "cancelled" }>;
  waitAuth?(request: { readonly state: string }, signal?: AbortSignal): Promise<{ readonly status: "pending" | "complete" | "failed" | "cancelled" }>;
  cancelAuth?(request: { readonly state: string }): Promise<void>;
  readDetail?(request: { readonly serverId: string }): Promise<LocalMcpServerDetail>;
  catalog?(request: { readonly serverId: string }): Promise<import("@wanex/mcp/client").McpCatalog>;
  previewResource?(request: { readonly serverId: string; readonly uri: string }): Promise<import("@wanex/mcp/client").McpContentPreview>;
  previewPrompt?(request: { readonly serverId: string; readonly name: string; readonly arguments: Readonly<Record<string, string>> }): Promise<import("@wanex/mcp/client").McpContentPreview>;
  readServers(): Promise<LocalMcpServersReadModel>
  stageCredential(
    request: LocalMcpCredentialSetupRequest
  ): Promise<LocalMcpCredentialSetupResult>
  saveServer(
    request: LocalMcpSettingsSaveServerRequest
  ): Promise<LocalMcpSettingsSaveServerResult>
  updateServer(
    request: LocalMcpSettingsUpdateServerRequest
  ): Promise<LocalMcpSettingsUpdateServerResult>
  setServerEnabled(request: {
    readonly serverId: string
    readonly enabled: boolean
    readonly expectedRevision: number
  }): Promise<LocalMcpSetEnabledResult>
  removeServer(request: {
    readonly serverId: string
    readonly expectedRevision: number
  }): Promise<LocalMcpSettingsRemoveServerResult>
  reloadServers(options?: import("../generation-controller.js").LocalMcpReloadRequest): Promise<LocalMcpManagementResultBase>
  reconcileCredentials(): Promise<{
    readonly credentialCleanupPending: boolean
  }>
}
