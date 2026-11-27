import type { ToolExecutionRecord } from "@wanex/protocol";
import { OPERATION_DETAIL_LIMITS, type OperationDetailBlock, type OperationDetailNoticeCode } from "@wanex/assistant";

import { memoryText } from "@wanex/assistant/memories";
import { memoryWriteImplementation, memoryWriteToolName } from "./assistants/conversation-memory-write.js";

/** Only a committed save can disclose the historical value in its own conversation. */
export function capturedSavedMemory(execution: ToolExecutionRecord): string | undefined {
  const binding = record(record(execution.descriptor).runtimeBinding);
  if (binding.implementationId !== memoryWriteImplementation || execution.toolName !== memoryWriteToolName || execution.state !== "succeeded") return;
  const content = execution.content?.find(part => part.type === "json");
  const result = record(content?.value);
  if (result.state !== "saved") return;
  const input = record(execution.input);
  // Older receipts stored only the state. For undated writes the writer used
  // memoryText(input.text) verbatim. Dated and shared text have other sources.
  const legacy = ["explicit", "correct", "preference"].includes(String(input.intent)) && !input.timeDependent;
  const text = result.savedText === undefined && legacy ? input.text : result.savedText;
  try { return memoryText(text); } catch { return undefined; }
}

/** Only known result owners can project rich bodies; unknown tools keep admitted metadata. */
export function projectCapturedDetail(execution: ToolExecutionRecord, implementation: string): OperationDetailBlock[] {
  if (implementation === memoryWriteImplementation) {
    const text = capturedSavedMemory(execution);
    return text === undefined ? [] : [{ type: "saved_memory", text }];
  }
  const blocks: OperationDetailBlock[] = [];
  const json = execution.content?.find(part => part.type === "json");
  const data = record(json?.type === "json" ? json.value : undefined);
  if (implementation === "wanex.assistant.workspace.read" && typeof data.text === "string") {
    const text = bounded(data.text);
    blocks.push({ type: "text", title: "Returned file content", text, truncated: data.truncated === true || text !== data.text });
  } else if (implementation === "wanex.assistant.workspace.list-directory" && Array.isArray(data.entries)) {
    const entries = data.entries.slice(0, OPERATION_DETAIL_LIMITS.entries).map(item => record(item)).filter(item => typeof item.name === "string").map(item => ({ name: label(item.name), kind: ["directory", "file", "symlink"].includes(String(item.kind)) ? String(item.kind) : "other" }));
    blocks.push({ type: "list", title: "Directory entries", entries, truncated: data.truncated === true || data.entries.length > entries.length });
  } else if (implementation === "wanex.assistant.workspace.folders" && Array.isArray(data.folders)) {
    const entries = data.folders.slice(0, OPERATION_DETAIL_LIMITS.entries).map(item => record(item)).filter(item => typeof item.name === "string").map(item => ({ name: label(item.name) }));
    blocks.push({ type: "folders", entries, truncated: data.truncated === true || data.folders.length > entries.length });
  } else if (implementation === "wanex.workspace.tool.exec") {
    const input = record(execution.input);
    const stdout = record(data.stdout), stderr = record(data.stderr);
    const redactedStdout = typeof stdout.text === "string" ? redact(stdout.text) : undefined;
    const redactedStderr = typeof stderr.text === "string" ? redact(stderr.text) : undefined;
    const redacted = [redactedStdout, redactedStderr].filter((text): text is string => text !== undefined && text.length > 0).join("\n");
    const output = bounded(redacted);
    const boundedStdout = redactedStdout === undefined ? undefined : bounded(redactedStdout, 16_384);
    const boundedStderr = redactedStderr === undefined ? undefined : bounded(redactedStderr, 16_384);
    const args = Array.isArray(input.args) ? input.args.filter((arg): arg is string => typeof arg === "string") : [];
    blocks.push({ type: "command", command: commandPreview(typeof input.program === "string" ? input.program : "Command", args), cwd: typeof input.cwd === "string" && !/^([/\\]|[A-Za-z]:)/.test(input.cwd) ? label(input.cwd) : "Workspace", output, truncated: stdout.truncated === true || stderr.truncated === true || output !== redacted || boundedStdout !== redactedStdout || boundedStderr !== redactedStderr,
      ...(boundedStdout !== undefined ? { stdout: boundedStdout } : {}), ...(boundedStderr !== undefined ? { stderr: boundedStderr } : {}),
      ...(typeof data.exitCode === "number" ? { exitCode: data.exitCode } : {}), ...(typeof data.durationMs === "number" ? { durationMs: data.durationMs } : {}) });
  } else if (implementation === "wanex.assistant.workspace.prepare-isolated-changes") {
    const preview = record(data.preview);
    if (preview.status === "ready" && typeof preview.id === "string" && /^wprev_[a-f0-9]{64}$/u.test(preview.id) &&
        loopbackPreviewUrl(preview.url) && typeof preview.expiresAt === "number" && Number.isSafeInteger(preview.expiresAt)) {
      blocks.push({ type: "preview", id: preview.id, url: preview.url, expiresAt: preview.expiresAt });
    }
  }
  for (const part of execution.content ?? []) {
    if (blocks.length >= 8) break;
    if (part.type === "resource" && part.kind === "image") blocks.push({ type: "image", resourceId: part.resourceId, sha256: part.sha256, label: "Operation image" });
  }
  if (["failed", "denied", "cancelled", "recovery_required"].includes(execution.state)) {
    if (["wanex.assistant.workspace.apply-changeset", "wanex.workspace.tool.apply-changeset"].includes(implementation)) {
      const changes = record(execution.input).changes;
      if (Array.isArray(changes)) {
        const snippets: Extract<OperationDetailBlock, { type: "text_edits" }>["files"][number][] = [];
        const totalSnippets = changes.reduce<number>((total, raw) => { const edits = record(raw).edits; return total + (Array.isArray(edits) ? edits.length : 0); }, 0);
        const files: Extract<OperationDetailBlock, { type: "change_plan" }>["files"][number][] = [];
        let snippetsBytes = 2; // "[]"
        let planBytes = Buffer.byteLength(JSON.stringify(blocks)) + (blocks.length > 0 ? 1 : 0) + Buffer.byteLength(JSON.stringify({ type: "change_plan", files: [], totalFileCount: changes.length }));
        for (const raw of changes.slice(0, 16)) {
          const change = record(raw);
          if (typeof change.path !== "string" || change.path.length === 0 || /^([/\\]|[A-Za-z]:)/.test(change.path) || change.path.split(/[\\/]/).includes("..") || /[\p{Cc}]/u.test(change.path) || !["create", "update", "delete"].includes(String(change.kind))) continue;
          if (Array.isArray(change.edits)) {
            for (const rawEdit of change.edits) {
              const edit = record(rawEdit);
              if (snippets.length >= 8 || typeof edit.oldText !== "string" || typeof edit.newText !== "string") continue;
              const before = bounded(edit.oldText, 4096), after = bounded(edit.newText, 4096);
              const snippet = { path: bounded(change.path, 4096), kind: "update" as const, before: { text: before, truncated: before !== edit.oldText }, after: { text: after, truncated: after !== edit.newText } };
              const snippetSize = Buffer.byteLength(JSON.stringify(snippet)) + (snippets.length > 0 ? 1 : 0);
              if (snippetsBytes + snippetSize > 60_000) break;
              snippets.push(snippet);
              snippetsBytes += snippetSize;
            }
            continue;
          }
          const file = { path: bounded(change.path, 4096), kind: change.kind as "create" | "update" | "delete",
            ...Object.fromEntries((["before", "after"] as const).flatMap(side => {
              const value = change[side === "before" ? "baseText" : "targetText"];
              if (typeof value !== "string") return [];
              const text = bounded(value, 4096);
              return [[side, { text, truncated: text !== value }]];
            })) };
          const fileSize = Buffer.byteLength(JSON.stringify(file)) + (files.length > 0 ? 1 : 0);
          if (planBytes + fileSize > 120_000) break;
          files.push(file);
          planBytes += fileSize;
        }
        if (snippets.length > 0) blocks.push({ type: "text_edits", files: snippets, totalFileCount: totalSnippets });
        if (files.length > 0) blocks.push({ type: "change_plan", files, totalFileCount: changes.length });
      }
    }
    const error = record(execution.error);
    const permission = record(execution.permission);
    const capturedReason = typeof data.message === "string"
      ? data.message.slice(0, 4096)
      : typeof data.reason === "string"
        ? data.reason.slice(0, 4096)
        : typeof permission.reason === "string" ? permission.reason.slice(0, 4096) : "";
    const reason = typeof error.message === "string" ? error.message : capturedReason;
    const mutation = ["wanex.assistant.workspace.apply-changeset", "wanex.assistant.workspace.undo-changeset", "wanex.assistant.workspace.reapply-changeset"].includes(implementation);
    const inputRejected = execution.state === "denied" && execution.attemptCount === 0 && permission.status === "deny" && (permission.reason === "invalid_tool_input" || typeof permission.reason === "string" && permission.reason.startsWith("invalid_tool_input:"));
    const invalidDirectoryRequest = implementation === "wanex.assistant.workspace.access" && execution.state === "denied" && /workspace access path is not a directory/.test(reason);
    const input = record(execution.input);
    const targets = implementation === "wanex.assistant.workspace.apply-changeset" && Array.isArray(input.changes) ? input.changes.map(record) : [input];
    const invalidSelection = targets.some(target => (target.rootId === undefined) === (target.grantId === undefined));
    // These exact legacy diagnostics originate before any mutation, never inside it.
    const invalidTarget = mutation && (data.code === "workspace_target_directory_invalid" && data.effects === "none" || ["workspace change requires exactly one of rootId or grantId", "workspace mutation requires exactly one of rootId or grantId"].includes(reason));
    const workspace = implementation.startsWith("wanex.assistant.workspace.") || implementation.startsWith("wanex.workspace.tool.");
    const editCodes: Record<string, OperationDetailNoticeCode> = {
      workspace_edit_invalid_input: "edit_basis_invalid", workspace_edit_missing_basis: "edit_basis_invalid",
      workspace_edit_stale_version: "edit_version_changed", workspace_edit_missing_file: "file_unavailable",
      workspace_edit_no_match: "edit_no_match", workspace_edit_ambiguous_match: "edit_ambiguous",
      workspace_edit_overlapping_edits: "edit_overlap", workspace_edit_materialized_limit: "file_too_large",
      workspace_edit_unsupported_attributes: "edit_attributes_unsupported",
      workspace_edit_access_denied: "edit_access_denied", workspace_edit_save_failed: "edit_save_failed"
    };
    const roots = Array.isArray(data.roots) ? data.roots : [];
    const codes = [data, ...roots.flatMap(root => {
      const content = record(root).content;
      return Array.isArray(content) ? content.filter(part => record(part).type === "json").map(part => record(record(part).value)) : [];
    })].filter(result => result.effects === "none" || result.effects === "targets_unchanged").map(result => editCodes[String(result.code)]).filter((code): code is OperationDetailNoticeCode => code !== undefined);
    if (workspace) for (const code of [...new Set(codes)].slice(0, 6)) blocks.push({ type: "notice", code });
    const code: OperationDetailNoticeCode = execution.state === "recovery_required" ? "recovery_required"
      : inputRejected || invalidDirectoryRequest ? mutation && invalidSelection ? "target_directory_invalid" : "tool_input_invalid"
      : execution.state === "denied" ? "operation_denied"
      : execution.state === "cancelled" ? "operation_cancelled"
      : invalidTarget ? "target_directory_invalid"
      : mutation && data.code === "workspace_edit_access_required" && data.effects === "none" ? "directory_edit_required"
      : implementation === "wanex.workspace.tool.exec" && data.error === "program_not_allowed" ? "program_not_allowed"
      : implementation === "wanex.workspace.tool.exec" && typeof data.exitCode === "number" && data.exitCode !== 0 ? "command_failed"
      : mutation && reason === "workspace transaction requires recovery" ? "recovery_required"
      : ["wanex.assistant.workspace.read", "wanex.workspace.tool.read-text"].includes(implementation) && (data.code === "workspace_read_invalid_range" || reason === "offsetBytes must be a UTF-8 boundary within the file; use nextOffsetBytes" || reason === "workspace read startLine exceeds file line count") ? "read_range_invalid"
      : ["wanex.assistant.workspace.read", "wanex.workspace.tool.read-text"].includes(implementation) && (data.code === "workspace_read_invalid_utf8" || reason === "workspace read target is not UTF-8 text") ? "read_encoding_invalid"
      : ["wanex.assistant.workspace.read", "wanex.workspace.tool.read-text"].includes(implementation) && data.code === "workspace_read_version_changed" ? "read_version_changed"
      : workspace && /workspace (?:read|image) file exceeds limit/.test(reason) ? "file_too_large"
      : workspace && /not authorized|outside the current access grants|grant.*(revoked|expired|missing)/.test(reason) ? "directory_access_unavailable"
      : workspace && /not a file|does not exist/.test(reason) ? "file_unavailable"
      : /timed out|timeout/.test(reason) ? "operation_timed_out"
      : "operation_failed";
    if (codes.length === 0 || !workspace || execution.state === "recovery_required") blocks.push({ type: "notice", code });
  }
  if (blocks.length === 0) {
    if (["running", "waiting", "approval_required", "approved", "retry_ready"].includes(execution.state)) blocks.push({ type: "notice", code: "output_pending" });
    else if (["wanex.assistant.workspace.read", "wanex.assistant.workspace.list-directory", "wanex.assistant.workspace.folders"].includes(implementation)) blocks.push({ type: "notice", code: "details_unavailable" });
  }
  return blocks;
}
export function record(value: unknown): Record<string, unknown> { return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
export function bounded(value: string, maximum: number = OPERATION_DETAIL_LIMITS.textBytes): string {
  // At most `maximum` UTF-16 code units can fit within `maximum` UTF-8 bytes; slice before cleaning/encoding.
  const clipped = value.length > maximum + 2 ? value.slice(0, maximum + 2) : value;
  const cleaned = clipped.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "\ufffd");
  const bytes = Buffer.from(cleaned, "utf8");
  return bytes.byteLength <= maximum ? cleaned : new TextDecoder().decode(bytes.subarray(0, maximum), { stream: true });
}
function label(value: unknown): string { return typeof value === "string" ? bounded(value.replace(/[\p{Cc}]/gu, " "), 1000) || "Unnamed" : "Unnamed"; }
function redact(value: string): string { return value.replace(/(\bauthorization\s*[:=]\s*)(?:(?:bearer|basic)\s+)?[^\s,;"]+/gi, "$1[redacted]").replace(/(\b(?:api[_-]?key|access[_-]?token|password|secret)\s*[:=]\s*)([^\s,;"]+)/gi, "$1[redacted]").replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, "$1[redacted]@"); }
const SECRET_VALUE_FLAG = /^--?(?:(?:access|auth|bearer|refresh|id|session|api|client|oauth|csrf|private|signing|webhook|bot|user|github|gitlab|npm|pat)[-_]?)?(?:token|password|passwd|secret(?:[-_]?key)?|api[-_]?key|apikey|authorization)$/i;
const SECRET_ASSIGN_FLAG = /^--?(?:[a-z0-9]+[-_])*(?:token|password|passwd|secret(?:[-_]?key)?|api[-_]?key|apikey|authorization)=/i;
export function commandPreview(program: string, args: readonly string[]): string {
  let hidden = false;
  const words = args.map(arg => {
    if (hidden) { hidden = false; return "[redacted]"; }
    if (SECRET_VALUE_FLAG.test(arg)) { hidden = true; return arg; }
    if (SECRET_ASSIGN_FLAG.test(arg)) return arg.slice(0, arg.indexOf("=")) + "=[redacted]";
    return redact(arg);
  });
  const command = redact([program, ...words.map(word => /^[A-Za-z0-9_./:=+-]+$/.test(word) ? word : JSON.stringify(word))].join(" ")).replace(/[\p{Cc}]/gu, " ");
  return Buffer.byteLength(command) > 8192 ? bounded(command, 8150) + " [command preview shortened]" : command || "Command";
}
function loopbackPreviewUrl(value: unknown): value is string {
  if (typeof value !== "string" || Buffer.byteLength(value, "utf8") > 2048 || /[\u0000-\u001f\u007f]/u.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "http:" && url.hostname === "127.0.0.1" && url.port.length > 0 && url.username.length === 0 && url.password.length === 0 && url.hash.length === 0;
  } catch { return false; }
}
