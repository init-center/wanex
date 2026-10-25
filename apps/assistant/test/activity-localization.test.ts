import { describe, expect, it, vi } from "vite-plus/test";
import type { ConversationActivityPresentationEntry, ConversationActivityPresentationPort, ConversationOperationReadModel, ConversationToolPart, TrustedConversationOperationReference } from "../src/conversation/model.js";
import { attachConversationActivityMessages, attachConversationOperationActivityMessages } from "../src/conversation/activity-localization.js";
import { conversationApprovalId, conversationOperationId, conversationRecoveryId } from "../src/conversation/projection.js";

const tool = (ref = "reference", overrides: Partial<ConversationToolPart> = {}): ConversationToolPart => ({ key: `tool-${ref}`, type: "tool", name: "workspace_read_text", state: "succeeded", detailRef: ref, presentation: { summary: "Read file", targets: ["原始文件.txt"], details: [{ label: "File bytes", value: "100" }] }, ...overrides });
const presentation = { summary: { code: "read_file" as const }, details: [] };
const entry = (detailRef = "reference"): ConversationActivityPresentationEntry => ({ detailRef, presentation });
const reference: TrustedConversationOperationReference = { sessionId: "session", turnId: "turn", inputId: "input", jobId: "job" };
const reviewTool = { name: "workspace_read_text", title: "Raw tool title", risk: "read_only" as const, idempotent: true };
const operation = (): ConversationOperationReadModel => ({
  kind: "assistant.conversation-operation", sessionId: "session", operationId: conversationOperationId(reference), state: "waiting", createdAt: 1, updatedAt: 2,
  transcript: { rows: [{ key: "row", kind: "message", role: "assistant", status: "waiting", createdAt: 1, updatedAt: 2, parts: [tool()], capabilityRequests: [] }], totalRows: 1, truncated: false },
  capabilities: { cancellable: true, regeneratable: false, steerable: false, terminal: false },
  approvals: { truncated: false, items: [{ approvalId: conversationApprovalId(reference, "execution"), approvalRevision: 7, tool: reviewTool, presentation: { summary: "Raw permission summary", summaryTruncated: false, details: [{ label: "Scope", labelTruncated: false, value: "session", valueTruncated: false }], detailsTruncated: false }, attemptCount: 0, createdAt: 1, updatedAt: 2, availableDecisions: ["approve_once", "deny"] }] },
  recovery: { truncated: false, items: [{ recoveryId: conversationRecoveryId(reference, "execution"), recoveryRevision: 8, tool: reviewTool, evidence: { message: "Original technical diagnosis", messageTruncated: false, reconciliationRef: "opaque" }, attemptCount: 1, attempts: [], attemptsTruncated: false, availableDecisions: ["abandon_turn"] }] },
});

describe("optional app-owned activity enrichment", () => {
  it("preserves original evidence, row/part keys, content and transcript metadata", async () => {
    const originalTool = tool();
    const transcript = { rows: [{ id: "row", role: "assistant", parts: [{ key: "text", type: "text" as const, text: "Original answer" }, originalTool] }], page: { limit: 40, nextCursor: "opaque" } };
    const before = structuredClone(transcript), listPresentations = vi.fn(async () => [entry()]);
    const result = await attachConversationActivityMessages("session", transcript, { listPresentations });
    expect(result).toEqual({ ...before, rows: [{ ...before.rows[0], parts: [before.rows[0]!.parts[0], { ...originalTool, activityMessages: presentation }] }] });
    expect(result.rows[0]?.parts[0]).toBe(transcript.rows[0]!.parts[0]);
    expect(transcript).toEqual(before);
    expect(listPresentations).toHaveBeenCalledExactlyOnceWith({ sessionId: "session", tools: [originalTool] });
    expect((result.rows[0]?.parts[1] as ConversationToolPart).presentation).toBe(originalTool.presentation);
  });

  it("keeps optional failures and unknown references from changing the transcript", async () => {
    const transcript = { rows: [{ parts: [tool()] }] };
    expect(await attachConversationActivityMessages("session", transcript, undefined)).toBe(transcript);
    expect(await attachConversationActivityMessages("session", transcript, { listPresentations: vi.fn(async () => { throw new Error("private failure"); }) })).toBe(transcript);
    expect(await attachConversationActivityMessages("session", transcript, { listPresentations: vi.fn(async () => [entry("foreign")]) })).toBe(transcript);
    const listPresentations = vi.fn(async () => [entry()]);
    const empty = { rows: [{ parts: [{ key: "text", type: "text" as const, text: "Only text" }] }] };
    expect(await attachConversationActivityMessages("session", empty, { listPresentations })).toBe(empty);
    expect(listPresentations).not.toHaveBeenCalled();
  });

  it("enriches every admitted tool in batches of 64 without changing ordering", async () => {
    const transcript = { rows: [{ parts: Array.from({ length: 100 }, (_, index) => tool(`reference-${index}`)) }] };
    const listPresentations = vi.fn<ConversationActivityPresentationPort["listPresentations"]>(async request => request.tools.map(tool => entry(tool.detailRef!)));
    const result = await attachConversationActivityMessages("session", transcript, { listPresentations });
    expect(listPresentations.mock.calls[0]?.[0].tools).toHaveLength(64);
    expect(listPresentations.mock.calls[1]?.[0].tools).toHaveLength(36);
    expect(listPresentations).toHaveBeenCalledTimes(2);
    expect(result.rows[0]?.parts).toHaveLength(100);
    expect(result.rows[0]?.parts[63]?.activityMessages).toBeDefined();
    expect(result.rows[0]?.parts.every(part => part.activityMessages !== undefined)).toBe(true);
    expect(result.rows[0]?.parts.map(part => part.key)).toEqual(transcript.rows[0]!.parts.map(part => part.key));
  });

  it("isolates failed batches and rejects responses for other batches", async () => {
    const transcript = { rows: [{ parts: Array.from({ length: 129 }, (_, index) => tool(`reference-${index}`)) }] };
    const listPresentations = vi.fn<ConversationActivityPresentationPort["listPresentations"]>()
      .mockResolvedValueOnce([entry("reference-64"), entry("reference-128"), entry("reference-0")])
      .mockRejectedValueOnce(new Error("private error"))
      .mockImplementationOnce(async request => request.tools.map(tool => entry(tool.detailRef!)));
    const result = await attachConversationActivityMessages("session", transcript, { listPresentations });
    expect(listPresentations).toHaveBeenCalledTimes(3);
    expect(result.rows[0]?.parts[0]?.activityMessages).toEqual(presentation);
    expect(result.rows[0]?.parts[64]).toBe(transcript.rows[0]!.parts[64]);
    expect(result.rows[0]?.parts[128]?.activityMessages).toEqual(presentation);
  });

  it("uses the last occurrence even when a completed call precedes a later pending part", async () => {
    const first = tool("same"), last = tool("same", { state: "waiting" });
    const transcript = { rows: [{ parts: [first, last] }] };
    const listPresentations = vi.fn(async () => [entry("same")]);
    const result = await attachConversationActivityMessages("session", transcript, { listPresentations });
    expect(listPresentations).toHaveBeenCalledExactlyOnceWith({ sessionId: "session", tools: [last] });
    expect(result.rows[0]?.parts[0]).toBe(first);
    expect(result.rows[0]?.parts[1]?.activityMessages).toEqual(presentation);
  });

  it("never attaches a later duplicate reference's state to an earlier part", async () => {
    const first = tool("same", { state: "running" }), last = tool("same");
    const transcript = { rows: [{ parts: [first, last] }] };
    const result = await attachConversationActivityMessages("session", transcript, { listPresentations: vi.fn(async () => [entry("same")]) });
    expect(result.rows[0]?.parts[0]).toBe(first);
    expect(result.rows[0]?.parts[1]?.activityMessages).toEqual(presentation);
  });

  it("prioritizes pending review calls beyond the completed preview budget without moving rows", async () => {
    const pending = tool("pending", { state: "needs_attention" });
    const transcript = { rows: [{ parts: [...Array.from({ length: 100 }, (_, index) => tool(`old-${index}`)), pending] }] };
    const listPresentations = vi.fn<ConversationActivityPresentationPort["listPresentations"]>(async request => request.tools.map(tool => entry(tool.detailRef!)));
    const result = await attachConversationActivityMessages("session", transcript, { listPresentations });
    expect(listPresentations.mock.calls[0]?.[0].tools[0]).toBe(pending);
    expect(result.rows[0]?.parts[100]?.activityMessages).toEqual(presentation);
    expect(result.rows[0]?.parts.map(part => part.key)).toEqual(transcript.rows[0]!.parts.map(part => part.key));
  });

  it("binds approval display metadata to the exact frozen operation, execution and revision", async () => {
    const source = operation(), before = structuredClone(source);
    const review = { executionId: "execution", kind: "approval" as const, revision: 7, title: { code: "request_access" as const }, presentation: { summary: { code: "allow_access_session" as const }, details: [] } };
    const listPresentations = vi.fn(async () => [{ ...entry(), review }]);
    const result = await attachConversationOperationActivityMessages(source, reference, { listPresentations });
    expect(result.approvals?.items[0]?.tool.titleMessage).toEqual(review.title);
    expect(result.approvals?.items[0]?.presentationMessages).toEqual(review.presentation);
    expect(result.approvals?.items[0]?.presentation).toBe(source.approvals!.items[0]!.presentation);
    expect(result.approvals?.items[0]?.availableDecisions).toBe(source.approvals!.items[0]!.availableDecisions);
    expect(result.recovery?.items[0]).toBe(source.recovery!.items[0]);
    expect(JSON.stringify(result)).not.toContain('"executionId"');
    expect(source).toEqual(before);
    expect(listPresentations).toHaveBeenCalledTimes(1);
    for (const changed of [{ ...reference, turnId: "other" }, { ...reference, sessionId: "other" }, undefined]) {
      expect((await attachConversationOperationActivityMessages(source, changed, { listPresentations })).approvals?.items[0]?.tool.titleMessage).toBeUndefined();
    }
    for (const changed of [{ ...review, revision: 6 }, { ...review, executionId: "other" }]) {
      const port = { listPresentations: vi.fn(async () => [{ ...entry(), review: changed }]) };
      expect((await attachConversationOperationActivityMessages(source, reference, port)).approvals?.items[0]?.tool.titleMessage).toBeUndefined();
    }
    const renamed = { ...source, approvals: { ...source.approvals!, items: source.approvals!.items.map(item => ({ ...item, tool: { ...item.tool, name: "different_tool" } })) } };
    expect((await attachConversationOperationActivityMessages(renamed, reference, { listPresentations })).approvals?.items[0]?.tool.titleMessage).toBeUndefined();
  });

  it("localizes only recovery titles and retains diagnosis, receipts and retry decisions verbatim", async () => {
    const source = operation(), review = { executionId: "execution", kind: "recovery" as const, revision: 8, title: { code: "read_file" as const } };
    const result = await attachConversationOperationActivityMessages(source, reference, { listPresentations: vi.fn(async () => [{ ...entry(), review }]) });
    expect(result.recovery?.items[0]?.tool.titleMessage).toEqual(review.title);
    expect(result.recovery?.items[0]?.evidence).toBe(source.recovery!.items[0]!.evidence);
    expect(result.recovery?.items[0]?.availableDecisions).toBe(source.recovery!.items[0]!.availableDecisions);
    expect(result.approvals?.items[0]).toBe(source.approvals!.items[0]);
  });
});
