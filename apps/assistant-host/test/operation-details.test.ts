import { describe, expect, it, vi } from "vite-plus/test";
import type { CoreStore } from "@wanex/storage";
import type { ToolExecutionRecord } from "@wanex/protocol";
import type { WorkspaceReviewPort, WorkspaceChangeReadModel } from "@wanex/assistant";
import { createOperationDetailPort } from "../src/operation-details.js";
import { commandPreview, projectCapturedDetail } from "../src/operation-detail-projection.js";

const execution = (overrides: Partial<ToolExecutionRecord> = {}): ToolExecutionRecord => ({
  id: "execution", sessionId: "session", turnId: "turn", inputId: "input", sourceMessageId: "message", principalId: "principal", toolCallId: "call", toolName: "workspace_read_text",
  input: { path: "note.txt" }, descriptor: { runtimeBinding: { implementationId: "wanex.assistant.workspace.read" } }, permission: {},
  state: "succeeded", attemptCount: 1, idempotencyKey: "effect-key", approvalRevision: 0, recoveryRevision: 0, createdAt: 1, updatedAt: 2,
  content: [{ type: "json", value: { text: "historical body", totalBytes: 15, retainedBytes: 15, truncated: false } }, { type: "json", value: { text: "PRIVATE INSTRUCTIONS" } }], ...overrides,
});
const reference = (value = execution()) => Buffer.from(JSON.stringify({ sessionId: value.sessionId, turnId: value.turnId, sourceMessageId: value.sourceMessageId, toolCallId: value.toolCallId, toolName: value.toolName })).toString("base64url");
function fixture(value = execution(), workspaceReview?: WorkspaceReviewPort) {
  const getToolExecutionByCall = vi.fn(async () => value);
  const getSessionTurn = vi.fn(async () => ({ sessionId: value.sessionId }));
  const assertWorkspaceRead = vi.fn(async () => {});
  const storage = { getToolExecutionByCall, getSessionTurn } as unknown as CoreStore;
  const port = createOperationDetailPort({ storage, assertWorkspaceRead, ...(workspaceReview === undefined ? {} : { workspaceReview }) });
  const request = { sessionId: value.sessionId, detailRef: reference(value) };
  return { port, request, storage, getToolExecutionByCall, getSessionTurn, assertWorkspaceRead };
}

describe("read-only operation evidence", () => {
  it.each([
    { error: { message: "offsetBytes must be a UTF-8 boundary within the file; use nextOffsetBytes" }, code: "read_range_invalid" },
    { error: { message: "workspace read startLine exceeds file line count" }, code: "read_range_invalid" },
    { data: { code: "workspace_read_invalid_range", effects: "none", message: "private diagnostic" }, code: "read_range_invalid" },
    { data: { code: "workspace_read_version_changed", effects: "none" }, code: "read_version_changed" },
    { data: { code: "workspace_read_invalid_utf8", effects: "none" }, code: "read_encoding_invalid" }
  ])("shows safe actionable read errors for current and persisted failures: $code", ({ error, data, code }) => {
    const value = execution({ state: "failed", ...(error === undefined ? {} : { error }), content: data === undefined ? [] : [{ type: "json", value: data }] });
    expect(projectCapturedDetail(value, "wanex.assistant.workspace.read")).toEqual([{ type: "notice", code }]);
  });

  it.each([
    ["workspace_edit_access_denied", "edit_access_denied"],
    ["workspace_edit_save_failed", "edit_save_failed"],
  ])("projects settled %s failures without exposing diagnostics", (code, notice) => {
    const value = execution({ state: "failed", toolName: "workspace_apply_changeset", input: { changes: [{ rootId: "root", path: "note.md", kind: "create", targetText: "new" }] }, content: [{ type: "json", value: { roots: [{ rootId: "root", outcome: "failed", content: [{ type: "json", value: { code, effects: "targets_unchanged", phase: "prepare", transactionId: "private-id", message: "/private/diagnostic" } }] }] } }] });
    const detail = projectCapturedDetail(value, "wanex.assistant.workspace.apply-changeset");
    expect(detail).toContainEqual({ type: "notice", code: notice });
    expect(JSON.stringify(detail)).not.toMatch(/private|diagnostic|transactionId/);
  });

  it("projects bounded snippet intent and owned matching errors without presenting them as applied files", () => {
    const value = execution({ toolName: "workspace_apply_changeset", state: "failed", input: { changes: [{ path: "note.md", kind: "update", edits: [{ oldText: "<old>", newText: "<new>" }] }] }, content: [{ type: "json", value: { roots: [{ outcome: "failed", content: [{ type: "json", value: { code: "workspace_edit_ambiguous_match", effects: "none" } }] }] } }] });
    expect(projectCapturedDetail(value, "wanex.assistant.workspace.apply-changeset")).toEqual([
      { type: "text_edits", totalFileCount: 1, files: [{ path: "note.md", kind: "update", before: { text: "<old>", truncated: false }, after: { text: "<new>", truncated: false } }] },
      { type: "notice", code: "edit_ambiguous" }
    ]);
  });

  it("reads only the captured first file body, verifies authority twice, and leaves execution untouched", async () => {
    const value = execution(), before = structuredClone(value), f = fixture(value);
    const result = await f.port.readDetail(f.request);
    expect(result.blocks).toEqual([{ type: "text", title: "Returned file content", text: "historical body", truncated: false }]);
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE|principal|effect-key|note.txt/);
    expect(f.assertWorkspaceRead).toHaveBeenCalledTimes(2);
    expect(f.getToolExecutionByCall).toHaveBeenCalledTimes(2);
    expect(value).toEqual(before);
  });
  it.each(["sessionId", "turnId", "sourceMessageId", "toolCallId", "toolName"] as const)("rejects a mismatched %s even if a storage adapter returns a record", async field => {
    const f = fixture();
    const forged = reference(execution({ [field]: "forged" }));
    await expect(f.port.readDetail({ ...f.request, detailRef: forged })).rejects.toThrow("unavailable");
    expect(f.assertWorkspaceRead).not.toHaveBeenCalled();
  });
  it.each(["", "%%%%", Buffer.from("null").toString("base64url"), reference() + "="])("rejects malformed or noncanonical references without storage access: %s", async detailRef => {
    const f = fixture();
    await expect(f.port.readDetail({ ...f.request, detailRef })).rejects.toThrow();
    expect(f.getToolExecutionByCall).not.toHaveBeenCalled();
  });
  it("fails closed without a workspace guard and suppresses private revocation diagnostics", async () => {
    const f = fixture();
    await expect(createOperationDetailPort({ storage: f.storage }).readDetail(f.request)).rejects.toThrow("unavailable");
    f.assertWorkspaceRead.mockRejectedValue(new Error("/private/path grant-secret revoked"));
    await expect(f.port.readDetail(f.request)).rejects.toThrow("Operation details are unavailable or access has changed.");
  });
  it("does not publish evidence revoked during the read", async () => {
    const f = fixture();
    f.assertWorkspaceRead.mockResolvedValueOnce().mockRejectedValueOnce(new Error("revoked"));
    await expect(f.port.readDetail(f.request)).rejects.toThrow("unavailable");
  });
  it("keeps native storage diagnostics private even when the initial identity read fails", async () => {
    const f = fixture();
    f.getToolExecutionByCall.mockRejectedValueOnce(new Error("cannot open /private/database.db"));
    await expect(f.port.readDetail(f.request)).rejects.toThrow("Operation details are unavailable or access has changed.");
    f.getSessionTurn.mockRejectedValueOnce(new Error("cannot read /private/database.db"));
    await expect(f.port.readDetail(f.request)).rejects.toThrow("Operation details are unavailable or access has changed.");
  });
  it("rejects cross-session Turns and evidence that changed while reading", async () => {
    const f = fixture();
    f.getSessionTurn.mockResolvedValueOnce({ sessionId: "other" });
    await expect(f.port.readDetail(f.request)).rejects.toThrow("unavailable");
    f.getToolExecutionByCall.mockResolvedValueOnce(execution()).mockResolvedValueOnce(execution({ updatedAt: 3 }));
    await expect(f.port.readDetail(f.request)).rejects.toThrow("unavailable");
  });
  it("projects bounded historical diffs without forwarding mutation actions or internal change references", async () => {
    const change: WorkspaceChangeReadModel = { kind: "assistant.workspace-change", changeRef: "internal", changeKind: "direct", folder: "private-folder", status: "applied", available: true, actions: ["undo"], totalFileCount: 16,
      files: Array.from({ length: 16 }, (_, i) => ({ path: `file-${i}.txt`, kind: "update", before: { text: "a".repeat(65536), truncated: false }, after: { text: "b".repeat(65536), truncated: false } })) };
    const readChange = vi.fn(async () => change);
    const review = { listChanges: vi.fn(async () => [{ key: "source", changes: [change] }]), readChange } as unknown as WorkspaceReviewPort;
    const f = fixture(execution({ toolName: "workspace_apply_changeset", descriptor: { runtimeBinding: { implementationId: "wanex.assistant.workspace.apply" } }, content: [] }), review);
    const result = await f.port.readDetail(f.request);
    const block = result.blocks.find(block => block.type === "changes");
    expect(block?.type).toBe("changes");
    if (block?.type !== "changes") throw new Error("missing diff");
    expect(block.change.files.length).toBeGreaterThan(0);
    expect(block.change.files.length).toBeLessThan(16);
    expect(block.change.files[0]?.before).toEqual({ text: "a".repeat(8192), truncated: true });
    expect(JSON.stringify(result)).not.toMatch(/internal|private-folder|undo|actions/);
    expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(262144);
    readChange.mockResolvedValueOnce({ ...change, available: false });
    await expect(f.port.readDetail(f.request)).rejects.toThrow("unavailable");
  });
});

describe("trusted captured projections", () => {
  it("projects captured folder names without grants or paths and distinguishes missing results from empty lists", () => {
    const value = execution({ toolName: "workspace_list_folders", content: [{ type: "json", value: { folders: [{ name: "project", grantId: "PRIVATE_GRANT", path: "/private/path", access: "read_write" }] } }] });
    expect(projectCapturedDetail(value, "wanex.assistant.workspace.folders")).toEqual([{ type: "folders", entries: [{ name: "project" }], truncated: false }]);
    expect(projectCapturedDetail(execution({ content: [{ type: "json", value: { folders: [] } }] }), "wanex.assistant.workspace.folders")).toEqual([{ type: "folders", entries: [], truncated: false }]);
    expect(projectCapturedDetail(execution({ content: [] }), "wanex.assistant.workspace.folders")).toEqual([{ type: "notice", code: "details_unavailable" }]);
    expect(projectCapturedDetail(execution({ content: [] }), "custom.tool")).toEqual([]);
    const many = execution({ content: [{ type: "json", value: { folders: Array.from({ length: 200 }, () => ({ name: "界".repeat(900), grantId: "PRIVATE" })) } }] });
    const [block] = projectCapturedDetail(many, "wanex.assistant.workspace.folders");
    expect(block).toMatchObject({ type: "folders", truncated: true });
    if (block?.type !== "folders") throw new Error("missing folders");
    expect(block.entries).toHaveLength(128);
    expect(Buffer.byteLength(block.entries[0]!.name)).toBeLessThanOrEqual(1000);
    expect(JSON.stringify(block)).not.toMatch(/PRIVATE|\ufffd/);
  });
  it("limits no-effect notices to trusted pre-mutation evidence and keeps uncertain states authoritative", () => {
    const value = execution({ state: "failed", content: [{ type: "json", value: { code: "workspace_target_directory_invalid", effects: "none" } }] });
    const impl = "wanex.assistant.workspace.apply-changeset";
    expect(projectCapturedDetail(value, impl)).toEqual([{ type: "notice", code: "target_directory_invalid" }]);
    expect(projectCapturedDetail(value, "custom.tool")).toEqual([{ type: "notice", code: "operation_failed" }]);
    expect(projectCapturedDetail(execution({ state: "failed", content: [{ type: "json", value: { error: "tool_exception", message: "workspace read file exceeds limit: 2717260 > 262144" } }] }), "wanex.assistant.workspace.read")).toEqual([{ type: "notice", code: "file_too_large" }]);
    expect(projectCapturedDetail(execution({ state: "failed", content: [{ type: "json", value: { error: "tool_exception", message: "workspace path is outside the current access grants; request its directory with workspace_request_access before retrying" } }] }), "wanex.assistant.workspace.read-image")).toEqual([{ type: "notice", code: "directory_access_unavailable" }]);
    expect(projectCapturedDetail(execution({ state: "denied", permission: { status: "deny", reason: "permission_policy_error:workspace access path is not a directory" }, content: [] }), "wanex.assistant.workspace.access")).toEqual([{ type: "notice", code: "tool_input_invalid" }]);
    for (const [state, code] of [["cancelled", "operation_cancelled"], ["recovery_required", "recovery_required"], ["denied", "operation_denied"]] as const) {
      expect(projectCapturedDetail({ ...value, state }, impl)).toEqual([{ type: "notice", code }]);
    }
    const legacy = execution({ state: "failed", content: [], error: { message: "workspace change requires exactly one of rootId or grantId" } });
    expect(projectCapturedDetail(legacy, impl)).toEqual([{ type: "notice", code: "target_directory_invalid" }]);
    expect(projectCapturedDetail(legacy, "custom.tool")).toEqual([{ type: "notice", code: "operation_failed" }]);
    expect(projectCapturedDetail({ ...legacy, error: { message: "wrapped workspace change requires exactly one of rootId or grantId after mutation" } }, impl)).toEqual([{ type: "notice", code: "operation_failed" }]);
    expect(projectCapturedDetail({ ...value, content: [{ type: "json", value: { code: "workspace_target_directory_invalid" } }] }, impl)).toEqual([{ type: "notice", code: "operation_failed" }]);
    const preflight = execution({ state: "denied", attemptCount: 0, permission: { status: "deny", reason: "invalid_tool_input" }, input: { changes: [{ path: "note.txt", kind: "create" }] }, content: [] });
    const plan = { type: "change_plan", totalFileCount: 1, files: [{ path: "note.txt", kind: "create" }] };
    expect(projectCapturedDetail(preflight, impl)).toEqual([plan, { type: "notice", code: "target_directory_invalid" }]);
    expect(projectCapturedDetail({ ...preflight, permission: { status: "deny", reason: "invalid_tool_input: /changes/0: required rootId" } }, impl))
      .toEqual([plan, { type: "notice", code: "target_directory_invalid" }]);
    expect(projectCapturedDetail({ ...preflight, input: { changes: [{ rootId: "root", path: 1 }] } }, impl)).toEqual([{ type: "notice", code: "tool_input_invalid" }]);
    expect(projectCapturedDetail({ ...preflight, attemptCount: 1 }, impl)).toEqual([plan, { type: "notice", code: "operation_denied" }]);
    expect(projectCapturedDetail({ ...preflight, permission: { status: "deny", reason: "workspace_read_only" } }, impl)).toEqual([plan, { type: "notice", code: "operation_denied" }]);
  });
  it("retains a bounded inert write plan on failure without inventing an applied diff", async () => {
    const value = execution({ toolName: "workspace_apply_changeset", state: "failed", descriptor: { runtimeBinding: { implementationId: "wanex.assistant.workspace.apply-changeset" } },
      input: { changes: [{ grantId: "PRIVATE", path: "描述.md", kind: "create", targetText: "<script>literal</script>" + "界".repeat(5000) }, { path: "/private/outside.md", kind: "create", targetText: "PRIVATE_OUTSIDE" }] }, content: [] });
    const f = fixture(value), result = await f.port.readDetail(f.request);
    expect(result.blocks[0]).toMatchObject({ type: "change_plan", totalFileCount: 2, files: [{ path: "描述.md", kind: "create", after: { truncated: true } }] });
    expect(result.blocks.some(block => block.type === "changes")).toBe(false);
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE|\ufffd/);
    expect(f.assertWorkspaceRead).toHaveBeenCalledTimes(2);
    f.assertWorkspaceRead.mockRejectedValue(new Error("revoked"));
    await expect(f.port.readDetail(f.request)).rejects.toThrow("unavailable");
  });
  it("distinguishes rejected programs, nonzero exits and edit preflight failures using owned evidence", () => {
    const input = { program: "sh", args: ["-c", "echo hello"] };
    const rejected = execution({ state: "failed", input, content: [{ type: "json", value: { error: "program_not_allowed", reason: "PRIVATE_DIAGNOSTIC" } }] });
    expect(projectCapturedDetail(rejected, "wanex.workspace.tool.exec")).toEqual([{ type: "command", command: 'sh -c "echo hello"', cwd: "Workspace", output: "", truncated: false }, { type: "notice", code: "program_not_allowed" }]);
    const exited = { ...rejected, content: [{ type: "json" as const, value: { exitCode: 1, stdout: { text: "before failure" }, stderr: { text: "PermissionError" } } }] };
    expect(projectCapturedDetail(exited, "wanex.workspace.tool.exec")).toContainEqual({ type: "notice", code: "command_failed" });
    expect(projectCapturedDetail(exited, "wanex.workspace.tool.exec")[0]).toMatchObject({ stdout: "before failure", stderr: "PermissionError", exitCode: 1 });
    const quiet = { ...rejected, state: "succeeded" as const, content: [{ type: "json" as const, value: { exitCode: 0, stdout: { text: "" }, stderr: { text: "" } } }] };
    expect(projectCapturedDetail(quiet, "wanex.workspace.tool.exec")[0]).toMatchObject({ output: "", stdout: "", stderr: "", exitCode: 0 });
    const preflight = execution({ state: "failed", content: [{ type: "json", value: { code: "workspace_edit_access_required", effects: "none" } }] });
    expect(projectCapturedDetail(preflight, "wanex.assistant.workspace.apply-changeset")).toEqual([{ type: "notice", code: "directory_edit_required" }]);
    expect(projectCapturedDetail(preflight, "custom.tool")).toEqual([{ type: "notice", code: "operation_failed" }]);
  });
  it("bounds serialized write plans even when file contents and paths require JSON escaping", async () => {
    const value = execution({ toolName: "workspace_apply_changeset", state: "failed", descriptor: { runtimeBinding: { implementationId: "wanex.assistant.workspace.apply-changeset" } },
      input: { changes: Array.from({ length: 32 }, (_, i) => ({ path: `${i}-${'"'.repeat(3000)}.md`, kind: "update", baseText: '"'.repeat(5000), targetText: "\\".repeat(5000) })) }, content: [] });
    const result = await fixture(value).port.readDetail({ sessionId: "session", detailRef: reference(value) });
    const plan = result.blocks.find(block => block.type === "change_plan");
    expect(plan).toMatchObject({ totalFileCount: 32 });
    expect(plan?.type === "change_plan" && plan.files.length).toBeGreaterThan(0);
    expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(125_000);
  });
  it("keeps duplicate directory entries ordered, preserves types, and bounds Unicode previews", () => {
    const value = execution({ content: [{ type: "json", value: { entries: [{ name: "same", kind: "directory" }, { name: "same", kind: "symlink" }, ...Array.from({ length: 200 }, () => ({ name: "界".repeat(900), kind: "unknown" }))] } }] });
    const [block] = projectCapturedDetail(value, "wanex.assistant.workspace.list-directory");
    expect(block?.type).toBe("list");
    if (block?.type !== "list") throw new Error("missing list");
    expect(block.entries.slice(0, 2)).toEqual([{ name: "same", kind: "directory" }, { name: "same", kind: "symlink" }]);
    expect(block.entries).toHaveLength(128);
    expect(block.entries[2]?.name).not.toContain("\ufffd");
    expect(Buffer.byteLength(block.entries[2]!.name)).toBeLessThanOrEqual(1000);
    expect(block.truncated).toBe(true);
  });
  it("redacts common command credentials, bounds output and retains captured exit/duration", () => {
    const value = execution({ input: { program: "curl", args: ["--token", "PRIVATE_TOKEN", "--password=PRIVATE_PASSWORD", "https://user:PRIVATE_PASS@example.com"], cwd: "/private/cwd" }, content: [{ type: "json", value: { stdout: { text: "api_key=PRIVATE_KEY\n" + "界".repeat(30000), truncated: false }, stderr: { text: "", truncated: false }, exitCode: 7, durationMs: 1234 } }] });
    const [block] = projectCapturedDetail(value, "wanex.workspace.tool.exec");
    expect(JSON.stringify(block)).not.toMatch(/PRIVATE|private\/cwd/);
    expect(block).toMatchObject({ type: "command", cwd: "Workspace", exitCode: 7, durationMs: 1234, truncated: true });
    if (block?.type !== "command") throw new Error("missing command");
    expect(Buffer.byteLength(block.output)).toBeLessThanOrEqual(65536);
    expect(block.output).not.toContain("\ufffd");
    expect(commandPreview("echo", ["x".repeat(10000)])).toContain("[command preview shortened]");
  });
  it("never treats an unknown implementation or tool name as permission to reveal raw content", () => {
    const value = execution({ toolName: "shell", input: { credential: "PRIVATE" }, state: "failed", error: { message: "PRIVATE /secret/path" } });
    expect(JSON.stringify(projectCapturedDetail(value, "custom.workspace.read"))).not.toMatch(/PRIVATE|historical body|secret/);
    expect(projectCapturedDetail(value, "custom.workspace.read")).toEqual([{ type: "notice", code: "operation_failed" }]);
  });
  it("redacts complete Authorization headers and reports truncation after redaction expands output", () => {
    expect(commandPreview("curl", ["--header", "Authorization: Bearer PRIVATE_BEARER", "--header", "Authorization: Basic PRIVATE_BASIC"])).not.toMatch(/PRIVATE|Bearer|Basic/);
    const value = execution({ input: { program: "echo", args: [] }, content: [{ type: "json", value: { stdout: { text: "password=x\n".repeat(4500) + "Authorization: Bearer PRIVATE_BEARER" }, stderr: {} } }] });
    const [block] = projectCapturedDetail(value, "wanex.workspace.tool.exec");
    expect(block).toMatchObject({ type: "command", truncated: true });
    expect(JSON.stringify(block)).not.toContain("PRIVATE");
  });
  it("projects only exact loopback previews from isolated task results", () => {
    const id = `wprev_${"a".repeat(64)}`;
    const value = execution({
      content: [{
        type: "json",
        value: {
          preview: {
            status: "ready",
            id,
            url: "http://127.0.0.1:4321/ready",
            expiresAt: 10_000
          }
        }
      }]
    });
    expect(projectCapturedDetail(value, "wanex.assistant.workspace.prepare-isolated-changes")).toEqual([{
      type: "preview",
      id,
      url: "http://127.0.0.1:4321/ready",
      expiresAt: 10_000
    }]);
    expect(projectCapturedDetail({
      ...value,
      content: [{
        type: "json",
        value: {
          preview: {
            status: "ready",
            id,
            url: "http://localhost:4321/ready",
            expiresAt: 10_000
          }
        }
      }]
    }, "wanex.assistant.workspace.prepare-isolated-changes")).toEqual([]);
  });
});
