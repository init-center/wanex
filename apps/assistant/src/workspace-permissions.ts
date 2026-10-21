export type WorkspacePermissionPreset = "read_only" | "workspace_edit" | "full_access"
export type WorkspaceNetworkApproval = "selected_routes" | "unrestricted"
export type WorkspaceFileSandboxMode = "read_only" | "workspace_write"
export type WorkspaceCommandAccessMode = "unavailable" | "read_only" | "workspace_write"
export type WorkspaceCommandProgramPolicy = "unavailable" | "exact" | "unrestricted"
export type WorkspaceOutOfScopeApproval = "ask" | "auto_within_host_ceiling"

/**
 * The effective Host execution policy behind one user-facing access preset.
 * Workspace root grants remain separate from these capability rules.
 */
export interface WorkspaceExecutionPermissionsReadModel {
  readonly fileSystem: {
    readonly mode: WorkspaceFileSandboxMode
    readonly scope: "authorized_roots"
    readonly enforcement: "library_guard" | "os"
  }
  readonly commands: {
    readonly available: boolean
    readonly mode: WorkspaceCommandAccessMode
    readonly scope: "selected_root"
    readonly programPolicy: WorkspaceCommandProgramPolicy
    readonly enforcement: "none" | "os"
  }
  readonly network: {
    readonly approval: WorkspaceNetworkApproval
    readonly commandAccess: "denied" | "unrestricted"
  }
  readonly approval: {
    readonly reviewer: "user"
    readonly outOfScope: WorkspaceOutOfScopeApproval
  }
}

export interface WorkspacePermissionsReadModel {
  readonly hostId: string
  readonly revision: number | null
  readonly preset: WorkspacePermissionPreset
  readonly network: WorkspaceNetworkApproval
  readonly allowedPresets: readonly WorkspacePermissionPreset[]
  readonly reviewer: "user"
  readonly enforcement: "library_guard" | "os"
  readonly execution: WorkspaceExecutionPermissionsReadModel
}

export interface ConfigureWorkspacePermissionsRequest {
  readonly sessionId?: string
  readonly hostId: string
  readonly expectedRevision: number | null
  readonly preset: WorkspacePermissionPreset
  readonly confirmFullAccess?: boolean
}

/** Only the Host can resolve execution identities or supply filesystem ceilings. */
export interface WorkspaceApprovalScopeRequest {
  readonly sessionId: string
  readonly executionId: string
  readonly expectedApprovalRevision: number
  readonly scope?: "turn" | "session"
  readonly decision: "approve_once" | "deny"
}
