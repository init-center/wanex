import { validTabId, type WorkbenchBounds } from "./policy.js";
export type {
  WorkspaceContentMatch,
  WorkspaceContentSearchResult,
  WorkspaceDirectoryEntry,
  WorkspaceDirectoryListing,
  WorkspaceFilePreview,
  WorkspaceFileSearchResult,
  WorkspaceGitCommitResult,
  WorkspaceGitDiff,
  WorkspaceGitEntry,
  WorkspaceGitStatus,
} from "./explorer.js";

export const WORKBENCH_IPC = { request: "wanex:workbench:request", event: "wanex:workbench:event" } as const;
export interface BrowserState { readonly url: string; readonly title: string; readonly loading: boolean; readonly back: boolean; readonly forward: boolean; readonly failed?: boolean }
export type WorkbenchEvent =
  | { readonly kind: "browser"; readonly id: string; readonly state: BrowserState }
  | { readonly kind: "browser-open-tab"; readonly id: string; readonly url: string }
  | { readonly kind: "output"; readonly id: string; readonly sequence: number; readonly data: string }
  | { readonly kind: "exit"; readonly id: string; readonly code: number };
export type WorkbenchRequest =
  | { readonly type: "browser-create"; readonly id: string }
  | { readonly type: "browser-navigate"; readonly id: string; readonly url: string }
  | { readonly type: "browser-action"; readonly id: string; readonly action: "back" | "forward" | "reload" | "stop" }
  | { readonly type: "browser-bounds"; readonly id: string; readonly bounds: WorkbenchBounds | null }
  | { readonly type: "browser-extract"; readonly id: string }
  | { readonly type: "browser-clear-data"; readonly id: string }
  | { readonly type: "terminal-open"; readonly id: string; readonly preferredCwd?: string; readonly sessionId?: string; readonly autoOnly?: boolean }
  | { readonly type: "terminal-input"; readonly id: string; readonly data: string }
  | { readonly type: "terminal-resize"; readonly id: string; readonly cols: number; readonly rows: number }
  | { readonly type: "terminal-ack"; readonly id: string; readonly sequence: number }
  | { readonly type: "files-open"; readonly id: string; readonly preferredCwd?: string; readonly sessionId?: string; readonly autoOnly?: boolean }
  | { readonly type: "files-list"; readonly id: string; readonly relativePath?: string }
  | { readonly type: "files-search"; readonly id: string; readonly query: string; readonly limit?: number }
  | { readonly type: "files-grep"; readonly id: string; readonly query: string; readonly limit?: number }
  | { readonly type: "files-read"; readonly id: string; readonly relativePath: string }
  | { readonly type: "files-reveal"; readonly id: string; readonly relativePath: string }
  | { readonly type: "files-git-status"; readonly id: string }
  | { readonly type: "files-git-diff"; readonly id: string; readonly relativePath: string; readonly staged?: boolean; readonly untracked?: boolean }
  | { readonly type: "files-git-stage"; readonly id: string; readonly paths?: readonly string[] }
  | { readonly type: "files-git-unstage"; readonly id: string; readonly paths?: readonly string[] }
  | { readonly type: "files-git-discard"; readonly id: string; readonly paths: readonly string[] }
  | { readonly type: "files-git-commit"; readonly id: string; readonly message: string }
  | { readonly type: "close"; readonly id: string };
export interface WorkbenchBridge {
  request(value: WorkbenchRequest): Promise<unknown>;
  subscribe(listener: (event: WorkbenchEvent) => void): () => void;
}
export function isWorkbenchEvent(value: unknown): value is WorkbenchEvent {
  if (!value || typeof value !== "object") return false;
  const v = value as WorkbenchEvent;
  if (!validTabId(v.id)) return false;
  if (v.kind === "output") return Number.isSafeInteger(v.sequence) && v.sequence > 0 && typeof v.data === "string" && v.data.length <= 65536;
  if (v.kind === "exit") return Number.isSafeInteger(v.code);
  if (v.kind === "browser-open-tab") return typeof v.url === "string" && v.url.length > 0 && v.url.length <= 4096;
  return v.kind === "browser" && !!v.state && typeof v.state.url === "string" && v.state.url.length <= 4096 && typeof v.state.title === "string" && v.state.title.length <= 200 && typeof v.state.loading === "boolean" && typeof v.state.back === "boolean" && typeof v.state.forward === "boolean";
}
