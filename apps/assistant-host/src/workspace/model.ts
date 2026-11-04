import type { ExecutionPolicySnapshot, SessionTurnAdmissionCondition } from "@wanex/protocol";
import type { ConfigEntryRecord, CoreStore } from "@wanex/storage";
import type { InstructionSnapshot, SkillSnapshot } from "@wanex/runtime/context";
import type { ToolDefinition } from "@wanex/runtime/tools";
import type { WorkspaceStore } from "@wanex/storage/workspace";
import type { WorkspaceTaskProfile } from "@wanex/workspace/tasks";
import type { ExecutionEnvironment } from "@wanex/runtime/execution";
import type { WorkspaceAccessStore } from "./access.js";
import type { WorkspaceAccessCoordinator } from "./access-coordinator.js";
import type { WorkspacePreviewManager } from "./previews/manager.js";

export interface WorkspaceRoot {
  readonly id: string;
  readonly path: string;
  /** Read is the default. Write effects must be explicitly granted. */
  readonly effects?: readonly WorkspaceFileEffect[];
}

export type WorkspaceFileEffect = "read" | "write" | "create" | "remove";

export interface WorkspaceTaskProfilePolicy {
  readonly allowedPrograms: ReadonlySet<string>;
  readonly authorize: (request: {
    readonly profile: WorkspaceTaskProfile;
    readonly digest: string;
    readonly rootId: string;
    readonly rootPath: string;
    readonly device: string;
    readonly inode: string;
  }) => Promise<boolean>;
}

export interface WorkspaceHostOptions {
  readonly hostId: string;
  /** Trusted Host execution backend. Command execution requires macOS Seatbelt. */
  readonly executionEnvironment?: "native" | "macos-seatbelt";
  /** Exact command aliases available outside full access. Empty disables command execution. */
  readonly commandPrograms?: readonly string[];
  /** Host-local persistent isolation directory; never supplied by a remote client. */
  readonly worktreeDirectory?: string;
  /** Host-owned default workspace, prepared at first admission, never by a client. */
  readonly taskDirectory?: string;
  /** Trusted Host ceiling for automatic exact directory grants in full-access mode. */
  readonly fullAccessRoots?: readonly string[];
  readonly permissionCeiling?: import("@wanex/assistant").WorkspacePermissionPreset;
  /** Code-owned trust policy for optional project task profile commands. */
  readonly taskProfilePolicy?: WorkspaceTaskProfilePolicy;
  /** Used only to initialize an absent authority record. Never reapplied on restart. */
  readonly initialRoots?: readonly WorkspaceRoot[];
  /**
   * Trusted native directory picker (Desktop main). When absent, users cannot add
   * folders themselves; the model can still request access in the conversation.
   */
  readonly selectDirectory?: () => Promise<string | undefined>;
  /** Project identity picker; selecting it does not create a tool grant. */
  readonly selectProjectDirectory?: () => Promise<string | undefined>;
}

export interface WorkspaceControllerDependencies {
  readonly serviceBin: string;
  readonly workspaceStore: WorkspaceStore;
  readonly delegationStore?: import("@wanex/storage/delegation").DelegationStore;
  readonly taskProfilePolicy?: WorkspaceTaskProfilePolicy;
  readonly createMutationTools?: (
    options: WorkspaceToolFactoryOptions,
  ) => readonly ToolDefinition[];
}

export interface WorkspaceToolFactoryOptions {
  readonly coreStore: CoreStore;
  readonly generation: WorkspaceGeneration;
  readonly generationKey: string;
  readonly environment: ExecutionEnvironment;
  readonly serviceBin: string;
  readonly workspaceStore: WorkspaceStore;
  readonly taskProfilePolicy?: WorkspaceControllerDependencies["taskProfilePolicy"];
  readonly previews?: WorkspacePreviewManager;
  readonly accessStore: WorkspaceAccessStore;
  readonly accessCoordinator: WorkspaceAccessCoordinator;
  readonly assertAuthority: () => Promise<void>;
}

export interface WorkspaceContext {
  readonly rootIds: readonly string[];
  readonly cwd?: string;
}

export interface WorkspaceEnvironmentContext {
  readonly isolation?: "git_worktree";
  readonly defaultWorkspace?: { readonly rootId: string; readonly kind: "session_owned" };
  readonly permissions?: {
    readonly preset: import("@wanex/assistant").WorkspacePermissionPreset;
    readonly network: import("@wanex/assistant").WorkspaceNetworkApproval;
    readonly reviewer: "user";
    readonly filesystemEnforcement: "library_guard" | "os";
    readonly execution: import("@wanex/assistant").WorkspaceExecutionPermissionsReadModel;
  };
  readonly hostId: string;
  readonly cwd: { readonly rootId: string; readonly relativePath: string } | null;
  readonly roots: readonly {
    readonly rootId: string;
    readonly effects: readonly WorkspaceFileEffect[];
  }[];
}

export interface WorkspaceContextEntry {
  readonly revision: number | null;
  readonly context: WorkspaceContext;
}

export interface WorkspaceAuthorityEntry {
  readonly revision: number;
  readonly roots: readonly WorkspaceRoot[];
}

export interface WorkspaceHostPort {
  readAuthority(): Promise<WorkspaceAuthorityEntry>;
  setAuthority(request: {
    readonly expectedRevision: number;
    readonly roots: readonly WorkspaceRoot[];
  }): Promise<WorkspaceAuthorityEntry>;
  readContext(sessionId: string): Promise<WorkspaceContextEntry>;
  setContext(request: {
    readonly sessionId: string;
    readonly expectedRevision: number | null;
    readonly context: WorkspaceContext;
  }): Promise<WorkspaceContextEntry>;
}

export interface RootIdentity extends WorkspaceRoot {
  readonly effects: readonly WorkspaceFileEffect[];
  readonly device: string;
  readonly inode: string;
}

export interface RootContext {
  readonly root: RootIdentity;
  readonly instructions: InstructionSnapshot;
  readonly skills: SkillSnapshot;
}

export interface WorkspaceGeneration {
  readonly taskDirectory?: WorkspaceTaskDirectoryBinding;
  readonly permissions?: import("./permissions.js").WorkspacePermissionSnapshot;
  readonly hostId: string;
  readonly worktreeDirectory?: string;
  readonly authority: ConfigEntryRecord;
  readonly selection: WorkspaceContext;
  readonly conditions: readonly SessionTurnAdmissionCondition[];
  readonly roots: readonly RootContext[];
  readonly instructions: InstructionSnapshot;
  readonly skills: SkillSnapshot;
}

export interface WorkspaceTaskDirectoryBinding {
  readonly sessionId: string;
  readonly grantId: string;
  readonly root: RootIdentity;
  readonly condition: SessionTurnAdmissionCondition;
}

export function readOnlyPolicy(roots: readonly WorkspaceRoot[]): ExecutionPolicySnapshot {
  return {
    revision: 1,
    filesystem: {
      roots: roots.map(({ id }) => ({ id, effects: ["read"] })),
      maxReadBytes: 4 * 1024 * 1024,
      maxDirectoryEntries: 1024,
    },
    process: {
      oneShot: false,
      managed: false,
      cleanup: "runtime_process_tree",
      environmentVariables: [],
    },
    network: "unrestricted",
    isolation: "none",
    pty: false,
  };
}

export function writablePolicy(roots: readonly RootIdentity[]): ExecutionPolicySnapshot {
  return {
    revision: 1,
    filesystem: {
      roots: roots.map(({ id, effects }) => ({ id, effects })),
      maxReadBytes: 4 * 1024 * 1024,
      maxDirectoryEntries: 1024,
    },
    // The transaction helper is a supervised control-plane process. No model
    // command execution is exposed through this scope.
    process: {
      oneShot: true,
      managed: true,
      cleanup: "runtime_process_tree",
      environmentVariables: [],
    },
    network: "unrestricted",
    isolation: "none",
    pty: false,
  };
}
