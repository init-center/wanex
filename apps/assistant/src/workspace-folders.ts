import type { MutableState, StateCoordinator } from "./state/assistant.js"
import { resolveSessionId } from "./state/assistant.js"
import type { ConfigureWorkspacePermissionsRequest, WorkspaceApprovalScopeRequest, WorkspacePermissionsReadModel } from "./workspace-permissions.js"

/** Access the user chose for a folder they added to a conversation. */
export type WorkspaceFolderAccess = "read" | "read_write"

export type WorkspaceFolderInheritanceMode = "none" | "read" | "same"

/**
 * Trusted Host port for folders the user grants to one conversation.
 * The Host owns directory selection. Canonical paths are display-only Surface
 * metadata; mutations still identify folders exclusively by opaque grant IDs.
 */
export interface WorkspaceFolderPort {
  readPermissions?(sessionId?: string): Promise<WorkspacePermissionsReadModel>
  configurePermissions?(request: ConfigureWorkspacePermissionsRequest & { readonly sessionId: string }): Promise<void>
  runApproval?<T>(request: WorkspaceApprovalScopeRequest, action: () => Promise<T>): Promise<T>
  /** True when this Host can show a trusted directory picker. */
  readonly canPick: boolean
  /** Without a Session only recent folders are returned. */
  listFolders(request: { readonly sessionId?: string }): Promise<WorkspaceFolderListing>
  /** Read-only bounded filename search within active Session folder grants. */
  searchFiles?(request: { readonly sessionId?: string; readonly query: string; readonly limit?: number }): Promise<{ readonly hits: readonly WorkspaceFileMentionHit[]; readonly truncated: boolean }>
  /** Mints independent grants on targetSessionId for active user folders of sourceSessionId. */
  inheritFolders?(request: {
    readonly sourceSessionId: string
    readonly targetSessionId: string
    readonly mode: "read" | "same"
    readonly idempotencyKey: string
  }): Promise<readonly WorkspaceFolderReadModel[]>
  /** Returns undefined when the user dismissed the picker. */
  grantFolder(request: WorkspaceFolderGrantRequest): Promise<WorkspaceFolderReadModel | undefined>
  regrantFolder(request: WorkspaceFolderRegrantRequest): Promise<WorkspaceFolderReadModel>
  setFolderAccess(request: WorkspaceFolderAccessRequest): Promise<WorkspaceFolderReadModel>
  revokeFolder(request: WorkspaceFolderRevokeRequest): Promise<void>
}

export interface WorkspaceFolderGrantRequest {
  readonly sessionId: string
  readonly access: WorkspaceFolderAccess
  readonly idempotencyKey: string
}

export interface WorkspaceFolderRegrantRequest {
  readonly sessionId: string
  readonly recentRef: string
  readonly idempotencyKey: string
}

export interface WorkspaceFolderRevokeRequest {
  readonly sessionId: string
  readonly grantId: string
  readonly idempotencyKey: string
}

export interface WorkspaceFolderAccessRequest {
  readonly sessionId: string
  readonly grantId: string
  readonly access: WorkspaceFolderAccess
  readonly idempotencyKey: string
}

export interface WorkspaceFolderReadModel {
  readonly grantId: string
  readonly name: string
  /** Host-canonical absolute path for the user's UI, never a mutation target. */
  readonly displayPath: string
  readonly access: WorkspaceFolderAccess
}

export interface RecentWorkspaceFolderReadModel {
  readonly recentRef: string
  readonly name: string
  readonly access: WorkspaceFolderAccess
}

export interface WorkspaceFolderListing {
  readonly folders: readonly WorkspaceFolderReadModel[]
  readonly recent: readonly RecentWorkspaceFolderReadModel[]
}

export interface WorkspaceFoldersReadModel extends WorkspaceFolderListing {
  readonly permissions?: WorkspacePermissionsReadModel
  readonly kind: "assistant.workspace-folders"
  readonly available: boolean
  readonly canPick: boolean
  readonly sessionId?: string
}

export interface ListWorkspaceFoldersRequest {
  readonly sessionId?: string
}

export interface WorkspaceFileMentionHit {
  readonly folderName: string
  readonly relativePath: string
  readonly name: string
  readonly insertPath: string
}

export interface SearchWorkspaceFilesRequest {
  readonly sessionId?: string
  readonly query: string
  readonly limit?: number
}

export interface WorkspaceFileSearchReadModel {
  readonly kind: "assistant.workspace-file-search"
  readonly query: string
  readonly hits: readonly WorkspaceFileMentionHit[]
  readonly truncated: boolean
}

export interface GrantWorkspaceFolderRequest {
  readonly sessionId?: string
  readonly access: WorkspaceFolderAccess
  readonly idempotencyKey: string
}

export interface RegrantWorkspaceFolderRequest {
  readonly sessionId?: string
  readonly recentRef: string
  readonly idempotencyKey: string
}

export interface RevokeWorkspaceFolderRequest {
  readonly sessionId?: string
  readonly grantId: string
  readonly idempotencyKey: string
}

export interface WorkspaceFolderCommands {
  configureWorkspacePermissions(request: ConfigureWorkspacePermissionsRequest): Promise<WorkspaceFoldersReadModel>
  listWorkspaceFolders(request?: ListWorkspaceFoldersRequest): Promise<WorkspaceFoldersReadModel>
  searchWorkspaceFiles(request: SearchWorkspaceFilesRequest): Promise<WorkspaceFileSearchReadModel>
  grantWorkspaceFolder(request: GrantWorkspaceFolderRequest): Promise<WorkspaceFoldersReadModel>
  regrantWorkspaceFolder(request: RegrantWorkspaceFolderRequest): Promise<WorkspaceFoldersReadModel>
  setWorkspaceFolderAccess(request: SetWorkspaceFolderAccessRequest): Promise<WorkspaceFoldersReadModel>
  revokeWorkspaceFolder(request: RevokeWorkspaceFolderRequest): Promise<WorkspaceFoldersReadModel>
}

export interface SetWorkspaceFolderAccessRequest {
  readonly sessionId?: string
  readonly grantId: string
  readonly access: WorkspaceFolderAccess
  readonly idempotencyKey: string
}

/**
 * Folders belong to a conversation. A new conversation has no Session yet, so
 * the first folder reserves the Session id that its first message will create.
 */
export function createWorkspaceFolderService(options: {
  readonly state: StateCoordinator
  readonly port?: WorkspaceFolderPort
  readonly createSessionId?: () => string
}): WorkspaceFolderCommands {
  const createSessionId = options.createSessionId ?? (() => `ses_${globalThis.crypto.randomUUID()}`)

  function conversationSessionId(state: MutableState, requested: string | undefined): string | undefined {
    return resolveSessionId(state, requested) ?? state.newConversationSessionId
  }

  async function listing(sessionId: string | undefined): Promise<WorkspaceFoldersReadModel> {
    const port = options.port
    if (port === undefined) {
      return { kind: "assistant.workspace-folders", available: false, canPick: false, folders: [], recent: [] }
    }
    const listed = await port.listFolders(sessionId === undefined ? {} : { sessionId })
    return {
      kind: "assistant.workspace-folders",
      available: true,
      canPick: port.canPick,
      ...(sessionId === undefined ? {} : { sessionId }),
      folders: listed.folders,
      recent: listed.recent
      ,...(port.readPermissions === undefined ? {} : { permissions: await port.readPermissions(sessionId) })
    }
  }

  async function reserved(requested: string | undefined): Promise<string> {
    return await options.state.mutate(async (state) => {
      const existing = conversationSessionId(state, requested)
      if (existing !== undefined) return { value: existing }
      const sessionId = createSessionId()
      return { value: sessionId, next: { ...state, newConversationSessionId: sessionId } }
    })
  }

  function requirePort(): WorkspaceFolderPort {
    if (options.port === undefined) throw new Error("workspace folders are unavailable")
    return options.port
  }

  return {
    async configureWorkspacePermissions(request) {
      const port = requirePort()
      if (port.configurePermissions === undefined) throw new Error("workspace permission settings are unavailable")
      const sessionId = await reserved(request.sessionId)
      await port.configurePermissions({ ...request, sessionId })
      return await listing(sessionId)
    },
    async listWorkspaceFolders(request) {
      return await listing(conversationSessionId(options.state.state, request?.sessionId))
    },
    async searchWorkspaceFiles(request) {
      const port = options.port
      const query = request.query.trim()
      if (port?.searchFiles === undefined) {
        return { kind: "assistant.workspace-file-search", query, hits: [], truncated: false }
      }
      const sessionId = conversationSessionId(options.state.state, request.sessionId)
      const result = await port.searchFiles({
        ...(sessionId === undefined ? {} : { sessionId }),
        query,
        ...(request.limit === undefined ? {} : { limit: request.limit })
      })
      return {
        kind: "assistant.workspace-file-search",
        query,
        hits: result.hits,
        truncated: result.truncated
      }
    },
    async grantWorkspaceFolder(request) {
      const port = requirePort()
      const sessionId = await reserved(request.sessionId)
      await port.grantFolder({ sessionId, access: request.access, idempotencyKey: request.idempotencyKey })
      return await listing(sessionId)
    },
    async regrantWorkspaceFolder(request) {
      const port = requirePort()
      const sessionId = await reserved(request.sessionId)
      await port.regrantFolder({ sessionId, recentRef: request.recentRef, idempotencyKey: request.idempotencyKey })
      return await listing(sessionId)
    },
    async setWorkspaceFolderAccess(request) {
      const port = requirePort()
      const sessionId = conversationSessionId(options.state.state, request.sessionId)
      if (sessionId === undefined) throw new Error("this conversation has no folders")
      await port.setFolderAccess({ ...request, sessionId })
      return await listing(sessionId)
    },
    async revokeWorkspaceFolder(request) {
      const port = requirePort()
      const sessionId = conversationSessionId(options.state.state, request.sessionId)
      if (sessionId === undefined) throw new Error("this conversation has no folders")
      await port.revokeFolder({ sessionId, grantId: request.grantId, idempotencyKey: request.idempotencyKey })
      return await listing(sessionId)
    }
  }
}
