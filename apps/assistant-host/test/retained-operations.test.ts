import { describe, expect, it, vi } from "vite-plus/test"
import { createHash } from "node:crypto"
import type { CoreStore } from "@wanex/storage"
import type { WorkspaceStore } from "@wanex/storage/workspace"
import type { SessionMessageRecord, ToolExecutionRecord } from "@wanex/protocol"
import type { WorkspaceReviewPort } from "@wanex/assistant"
import type { WorkspaceGeneration } from "../src/workspace/model.js"
import { createRetainedOperations } from "../src/workspace/retained-operations.js"
import { toolResultContentDigest } from "@wanex/runtime/tools"

function changeRef(source: string, turn: string, changeSetId = "changeset") {
  const body = Buffer.from(JSON.stringify({ sessionId: "session", turnId: turn, sourceMessageId: source, toolCallId: "reused_call", changeSetId, changeKind: "direct" })).toString("base64url")
  return `wcr_${body}.${createHash("sha256").update(`session\0${body}`).digest("hex").slice(0, 24)}`
}

function fixture(count = 1) {
  const messages = Array.from({ length: count }, (_, i) => ({ id: `message_${i}`, sessionId: "session", turnId: `turn_${i}`, sequence: i + 1, role: "assistant", content: [{ id: `part_${i}`, type: "tool_call", toolCallId: "reused_call", toolName: "workspace_apply_changeset", input: { changes: [{ rootId: "root", path: "note.md" }] } }] })) as unknown as SessionMessageRecord[]
  const executions = messages.map(message => ({ id: message.id, principalId: "principal", sessionId: "session", turnId: message.turnId, sourceMessageId: message.id, toolCallId: "reused_call", toolName: "workspace_apply_changeset", input: { changes: [{ rootId: "root", path: "note.md" }] }, descriptor: { risk: "mutating" }, state: "succeeded", attemptCount: 1 })) as unknown as ToolExecutionRecord[]
  const storage = {
    readSessionHistory: vi.fn(async () => ({ revisions: [{ id: "revision", fromSequence: 1, throughSequence: count }] })),
    listSessionMessages: vi.fn(async () => messages),
    listSessionInputs: vi.fn(async () => [{ id: "current_input", sessionId: "session", principalId: "principal" }]),
    getToolExecutionByCall: vi.fn(async (ref: { sourceMessageId: string }) => executions.find(execution => execution.sourceMessageId === ref.sourceMessageId) ?? null),
  }
  const assertReads = vi.fn(async () => new Set(executions.map(execution => execution.id)))
  const review = { listChanges: vi.fn(async (request: { toolCalls: { sourceMessageId: string; turnId: string }[] }) => [{ key: "retained", changes: [{ changeRef: changeRef(request.toolCalls[0]!.sourceMessageId, request.toolCalls[0]!.turnId), available: true, status: "applied", totalFileCount: 1, files: [{ path: "note.md", kind: "update" }] }] }]) }
  const workspaceStore = { getWorkspaceChangeSet: vi.fn(async ({ changeSetId }: { changeSetId: string }) => ({ id: changeSetId, principalId: "principal", workspaceId: "generation:root", changeSet: { changes: [{ path: "note.md", kind: "update" }] } })) }
  const requireGrant = vi.fn(async () => { throw new Error("turn-scoped grant cannot cross turns") })
  const retained = createRetainedOperations({ storage: storage as unknown as CoreStore, workspaceStore: workspaceStore as unknown as WorkspaceStore, review: review as unknown as WorkspaceReviewPort,
    generation: { roots: [{ root: { id: "root" } }] } as unknown as WorkspaceGeneration, generationKey: "generation", subject: { sessionId: "session", turnId: "current_turn", inputId: "current_input" },
    assertReads, requireGrant, assertAuthority: vi.fn(async () => {}) })
  const context = async () => {
    const part = (await retained.context("session"))[0]!
    if (part.type !== "text") throw new Error("missing text")
    return JSON.parse(part.text.slice(part.text.indexOf("\n") + 1))
  }
  return { retained, context, storage, workspaceStore, executions, messages, review, assertReads, requireGrant }
}

describe("retained operation evidence", () => {
  it("does not confuse same-named files in different directories", async () => {
    const f = fixture()
    const input = { changes: [{ rootId: "root", path: "note.md" }, { rootId: "other", path: "note.md" }] }
    f.executions[0] = { ...f.executions[0]!, input }
    f.messages[0] = { ...f.messages[0]!, content: [{ type: "tool_call", id: "part", toolName: "workspace_apply_changeset", toolCallId: "reused_call", input }] }
    f.review.listChanges.mockResolvedValue([{ key: "retained", changes: [{ changeRef: changeRef("message_0", "turn_0"), available: true, status: "applied", totalFileCount: 1, files: [{ path: "note.md", kind: "update" }] }] }])
    const result = await f.context()
    expect(result.operations[0].changes[0].files[0].target).toEqual({ rootId: "root", path: "note.md" })
    expect(JSON.stringify(result)).not.toContain('"rootId":"other"')
  })

  it("paginates old records with reused call IDs while preserving exact source identity", async () => {
    const f = fixture(20), first = await f.context()
    expect(first.operations).toHaveLength(16)
    expect(first.nextOffset).toBe(16)
    expect(first.operations[0].reference).toEqual({ turnId: "turn_19", sourceMessageId: "message_19", toolCallId: "reused_call" })
    const result = await f.retained.tool.invoke({ sessionId: "session", turnId: "current_turn", inputId: "current_input", toolCallId: "review", input: { offset: first.nextOffset } } as never)
    expect(result.outcome).toBe("succeeded")
    if (!("content" in result) || result.content[0]?.type !== "json") throw new Error("missing result")
    expect(result.content[0].value).toMatchObject({ operations: expect.arrayContaining([{ reference: { turnId: "turn_0", sourceMessageId: "message_0", toolCallId: "reused_call" }, toolName: "workspace_apply_changeset", state: "succeeded", effects: "recorded_file_changes", currentState: "not_checked", details: "available", changes: [{ status: "applied", totalFileCount: 1, currentState: "not_checked", files: [{ target: { rootId: "root", path: "note.md" }, kind: "update" }] }] }]) })
  })

  it("does not republish paths after revocation, or borrow an old turn-only grant", async () => {
    const f = fixture()
    f.assertReads.mockResolvedValueOnce(new Set(["message_0"])).mockResolvedValueOnce(new Set())
    expect(JSON.stringify(await f.context())).not.toContain("note.md")
    f.executions[0] = { ...f.executions[0]!, input: { changes: [{ grantId: "old_grant", path: "note.md" }] } }
    f.messages[0] = { ...f.messages[0]!, content: [{ type: "tool_call", id: "part_0", toolCallId: "reused_call", toolName: "workspace_apply_changeset", input: f.executions[0]!.input }] }
    expect((await f.context()).operations[0]).toMatchObject({ effects: "unknown", details: "unavailable" })
    expect(f.requireGrant).toHaveBeenCalledWith(expect.objectContaining({ turnId: "current_turn" }), "old_grant", ["read"])
  })

  it("keeps attempted unknown effects distinct from a zero-attempt pending approval", async () => {
    const f = fixture()
    f.review.listChanges.mockResolvedValue([])
    f.executions[0] = { ...f.executions[0]!, state: "failed" }
    expect((await f.context()).operations[0].effects).toBe("unknown")
    f.executions[0] = { ...f.executions[0]!, state: "approved", attemptCount: 0 }
    expect((await f.context()).operations[0].effects).toBe("not_started")
  })

  it("rejects mismatched source input and corrupt result evidence", async () => {
    const f = fixture()
    f.executions[0] = { ...f.executions[0]!, input: {} }
    await expect(f.context()).rejects.toThrow("source does not match")
    const g = fixture()
    const content = [{ type: "text" as const, text: "captured evidence" }]
    g.executions[0] = { ...g.executions[0]!, content, contentDigest: toolResultContentDigest([{ type: "text", text: "other evidence" }]) }
    await expect(g.context()).rejects.toThrow("digest does not match")
  })
})
