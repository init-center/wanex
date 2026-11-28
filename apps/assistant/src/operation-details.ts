import { memoryText } from "./memories.js";
import type { WorkspaceChangeReadModel } from "./workspace-review.js";

export interface OperationDetailRequest {
  readonly sessionId: string;
  readonly detailRef: string;
}
export interface OperationDetailPort {
  readDetail(request: OperationDetailRequest): Promise<OperationDetailReadModel>;
}
export const OPERATION_DETAIL_NOTICE_CODES = [
  "read_version_changed",
  "read_range_invalid",
  "read_encoding_invalid",
  "edit_basis_invalid",
  "edit_version_changed",
  "edit_no_match",
  "edit_ambiguous",
  "edit_overlap",
  "edit_attributes_unsupported",
  "edit_access_denied",
  "edit_save_failed",
  "output_pending",
  "details_unavailable",
  "target_directory_invalid",
  "tool_input_invalid",
  "directory_access_unavailable",
  "directory_edit_required",
  "program_not_allowed",
  "command_failed",
  "file_unavailable",
  "file_too_large",
  "operation_timed_out",
  "operation_failed",
  "operation_denied",
  "operation_cancelled",
  "recovery_required",
  "additional_change_groups",
] as const;
export type OperationDetailNoticeCode = (typeof OPERATION_DETAIL_NOTICE_CODES)[number];
export type OperationDetailBlock =
  | { readonly type: "saved_memory"; readonly text: string }
  | {
      readonly type: "text";
      readonly title: string;
      readonly text: string;
      readonly truncated: boolean;
    }
  | {
      readonly type: "list";
      readonly title: string;
      readonly entries: readonly { readonly name: string; readonly kind: string }[];
      readonly truncated: boolean;
    }
  | {
      readonly type: "folders";
      readonly entries: readonly { readonly name: string }[];
      readonly truncated: boolean;
    }
  | {
      readonly type: "command";
      readonly command: string;
      readonly cwd: string;
      readonly output: string;
      readonly stdout?: string;
      readonly stderr?: string;
      readonly truncated: boolean;
      readonly exitCode?: number;
      readonly durationMs?: number;
    }
  | {
      readonly type: "image";
      readonly resourceId: string;
      readonly sha256: string;
      readonly label: string;
    }
  | {
      readonly type: "preview";
      readonly id: string;
      readonly url: string;
      readonly expiresAt: number;
    }
  | {
      readonly type: "changes";
      readonly change: Pick<WorkspaceChangeReadModel, "status" | "files" | "totalFileCount">;
    }
  | {
      readonly type: "text_edits";
      readonly files: WorkspaceChangeReadModel["files"];
      readonly totalFileCount: number;
    }
  | {
      readonly type: "change_plan";
      readonly files: WorkspaceChangeReadModel["files"];
      readonly totalFileCount: number;
    }
  | { readonly type: "notice"; readonly code: OperationDetailNoticeCode };
export interface OperationDetailReadModel {
  readonly kind: "assistant.operation-detail";
  readonly detailRef: string;
  readonly revision: string;
  readonly blocks: readonly OperationDetailBlock[];
  /** Optional source-owned labels; captured blocks remain unchanged. */
  readonly blockMessages?: readonly OperationDetailBlockMessage[];
}
export interface OperationDetailBlockMessage {
  readonly blockIndex: number;
  readonly code:
    | "returned_file_content"
    | "directory_entries"
    | "operation_image"
    | "workspace_directory";
}
export const OPERATION_DETAIL_LIMITS = Object.freeze({
  blocks: 16,
  bytes: 262_144,
  textBytes: 65_536,
  entries: 128,
});

export function parseOperationDetailRequest(value: unknown): OperationDetailRequest {
  if (
    !record(value) ||
    Object.keys(value).some((key) => !["sessionId", "detailRef"].includes(key)) ||
    !text(value.sessionId, 512) ||
    !text(value.detailRef, 4096)
  )
    throw new Error("invalid operation detail reference");
  return { sessionId: value.sessionId, detailRef: value.detailRef };
}

/** Validate the renderer boundary, including payload budgets and resource identities. */
export function isOperationDetailReadModel(value: unknown): value is OperationDetailReadModel {
  if (
    !record(value) ||
    value.kind !== "assistant.operation-detail" ||
    !text(value.detailRef, 4096) ||
    !text(value.revision, 256) ||
    !Array.isArray(value.blocks) ||
    value.blocks.length > OPERATION_DETAIL_LIMITS.blocks
  )
    return false;
  try {
    if (new TextEncoder().encode(JSON.stringify(value)).length > OPERATION_DETAIL_LIMITS.bytes)
      return false;
  } catch {
    return false;
  }
  if (!keys(value, ["kind", "detailRef", "revision", "blocks", "blockMessages"])) return false;
  if (value.blockMessages !== undefined) {
    if (!Array.isArray(value.blockMessages) || value.blockMessages.length > value.blocks.length)
      return false;
    const indexes = new Set<number>();
    const blocks = value.blocks;
    for (const entry of value.blockMessages) {
      if (
        !record(entry) ||
        !keys(entry, ["blockIndex", "code"]) ||
        !Number.isSafeInteger(entry.blockIndex)
      )
        return false;
      const index = entry.blockIndex as number;
      if (index < 0 || index >= blocks.length || indexes.has(index)) return false;
      indexes.add(index);
      const block = blocks[index];
      if (
        !record(block) ||
        !(
          (entry.code === "returned_file_content" && block.type === "text") ||
          (entry.code === "directory_entries" && block.type === "list") ||
          (entry.code === "operation_image" && block.type === "image") ||
          (entry.code === "workspace_directory" && block.type === "command")
        )
      )
        return false;
    }
  }
  return value.blocks.every((block) => {
    if (!record(block)) return false;
    switch (block.type) {
      case "saved_memory":
        try {
          return keys(block, ["type", "text"]) && memoryText(block.text) === block.text;
        } catch {
          return false;
        }
      case "text":
        return (
          keys(block, ["type", "title", "text", "truncated"]) &&
          text(block.title, 1024) &&
          body(block.text) &&
          typeof block.truncated === "boolean"
        );
      case "list":
        return (
          keys(block, ["type", "title", "entries", "truncated"]) &&
          text(block.title, 1024) &&
          typeof block.truncated === "boolean" &&
          Array.isArray(block.entries) &&
          block.entries.length <= OPERATION_DETAIL_LIMITS.entries &&
          block.entries.every(
            (entry) =>
              record(entry) &&
              keys(entry, ["name", "kind"]) &&
              text(entry.name, 1024) &&
              ["file", "directory", "symlink", "other"].includes(String(entry.kind)),
          )
        );
      case "command":
        return (
          keys(block, [
            "type",
            "command",
            "cwd",
            "output",
            "stdout",
            "stderr",
            "truncated",
            "exitCode",
            "durationMs",
          ]) &&
          text(block.command, 8192) &&
          text(block.cwd, 1024) &&
          body(block.output) &&
          (block.stdout === undefined || body(block.stdout)) &&
          (block.stderr === undefined || body(block.stderr)) &&
          typeof block.truncated === "boolean" &&
          (block.exitCode === undefined || Number.isSafeInteger(block.exitCode)) &&
          (block.durationMs === undefined ||
            (typeof block.durationMs === "number" &&
              Number.isFinite(block.durationMs) &&
              block.durationMs >= 0))
        );
      case "image":
        return (
          keys(block, ["type", "resourceId", "sha256", "label"]) &&
          text(block.resourceId, 512) &&
          typeof block.sha256 === "string" &&
          /^[a-f0-9]{64}$/.test(block.sha256) &&
          text(block.label, 1024)
        );
      case "preview":
        return (
          keys(block, ["type", "id", "url", "expiresAt"]) &&
          typeof block.id === "string" &&
          /^wprev_[a-f0-9]{64}$/u.test(block.id) &&
          loopbackPreviewUrl(block.url) &&
          typeof block.expiresAt === "number" &&
          Number.isSafeInteger(block.expiresAt) &&
          block.expiresAt > 0
        );
      case "folders":
        return (
          keys(block, ["type", "entries", "truncated"]) &&
          typeof block.truncated === "boolean" &&
          Array.isArray(block.entries) &&
          block.entries.length <= OPERATION_DETAIL_LIMITS.entries &&
          block.entries.every(
            (entry) => record(entry) && keys(entry, ["name"]) && text(entry.name, 1024),
          )
        );
      case "notice":
        return (
          keys(block, ["type", "code"]) &&
          OPERATION_DETAIL_NOTICE_CODES.some((code) => code === block.code)
        );
      case "changes":
        return keys(block, ["type", "change"]) && validChange(block.change);
      case "text_edits":
      case "change_plan":
        return (
          keys(block, ["type", "files", "totalFileCount"]) &&
          validChange({
            status: "proposed",
            files: block.files,
            totalFileCount: block.totalFileCount,
          })
        );
      default:
        return false;
    }
  });
}
function loopbackPreviewUrl(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    new TextEncoder().encode(value).length > 2048 ||
    /[\u0000-\u001f\u007f]/.test(value)
  )
    return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "http:" &&
      url.hostname === "127.0.0.1" &&
      url.port.length > 0 &&
      url.username.length === 0 &&
      url.password.length === 0 &&
      url.hash.length === 0
    );
  } catch {
    return false;
  }
}
function validChange(value: unknown): boolean {
  if (
    !record(value) ||
    !keys(value, ["status", "files", "totalFileCount"]) ||
    ![
      "applied",
      "undone",
      "conflicted",
      "proposed",
      "approved",
      "rejected",
      "failed",
      "needs_attention",
    ].includes(String(value.status)) ||
    !Number.isSafeInteger(value.totalFileCount) ||
    (value.totalFileCount as number) < 0 ||
    !Array.isArray(value.files) ||
    value.files.length > 128 ||
    (value.totalFileCount as number) < value.files.length
  )
    return false;
  return value.files.every(
    (file) =>
      record(file) &&
      keys(file, ["path", "kind", "before", "after"]) &&
      text(file.path, 4096) &&
      ["create", "update", "delete"].includes(String(file.kind)) &&
      [file.before, file.after].every(
        (preview) =>
          preview === undefined ||
          (record(preview) &&
            keys(preview, ["text", "truncated"]) &&
            typeof preview.truncated === "boolean" &&
            (preview.text === undefined || body(preview.text))),
      ),
  );
}
function keys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function text(value: unknown, limit: number): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    new TextEncoder().encode(value).length <= limit &&
    !/[\u0000-\u001f\u007f]/.test(value)
  );
}
function body(value: unknown): value is string {
  return (
    typeof value === "string" &&
    new TextEncoder().encode(value).length <= OPERATION_DETAIL_LIMITS.textBytes &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
  );
}
