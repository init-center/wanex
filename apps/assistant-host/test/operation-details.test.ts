import { describe, expect, it, vi } from "vitest";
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
    expect(projectCapturedDetail(preflight, impl)).toEqual([{ type: "notice", code: "target_directory_invalid" }]);
    expect(projectCapturedDetail({ ...preflight, input: { changes: [{ rootId: "root", path: 1 }] } }, impl)).toEqual([{ type: "notice", code: "tool_input_invalid" }]);
    expect(projectCapturedDetail({ ...preflight, attemptCount: 1 }, impl)).toEqual([{ type: "notice", code: "operation_denied" }]);
    expect(projectCapturedDetail({ ...preflight, permission: { status: "deny", reason: "workspace_read_only" } }, impl)).toEqual([{ type: "notice", code: "operation_denied" }]);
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
