export type WorkspacePermissionPreset = "read_only" | "workspace_edit" | "full_access"
export type WorkspaceNetworkApproval = "selected_routes"

export interface WorkspacePermissionsReadModel {
  readonly hostId: string
  readonly revision: number | null
  readonly preset: WorkspacePermissionPreset
  readonly network: WorkspaceNetworkApproval
  readonly allowedPresets: readonly WorkspacePermissionPreset[]
  readonly reviewer: "user"
  readonly enforcement: "library_guard"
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
