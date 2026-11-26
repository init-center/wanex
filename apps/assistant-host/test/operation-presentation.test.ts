import { describe, expect, it, vi } from "vite-plus/test";
import type { CoreStore } from "@wanex/storage";
import type { ToolExecutionRecord } from "@wanex/protocol";
import { isOperationDetailReadModel, type ConversationToolPart } from "@wanex/assistant";
import { createOperationPresentationPort, projectOperationDetailMessages } from "../src/operation-presentation.js";
import { createOperationDetailPort } from "../src/operation-details.js";
import { workspaceActivity } from "../src/workspace/activity.js";

const execution = (overrides: Partial<ToolExecutionRecord> = {}): ToolExecutionRecord => ({
  id: "execution", sessionId: "session", turnId: "turn", inputId: "input", sourceMessageId: "message", principalId: "principal", toolCallId: "call", toolName: "workspace_read_text",
  input: { path: "note.txt", grantId: "PRIVATE_GRANT" }, descriptor: { runtimeBinding: { implementationId: "wanex.assistant.workspace.read" } }, permission: {},
  state: "succeeded", attemptCount: 1, idempotencyKey: "effect-key", approvalRevision: 0, recoveryRevision: 0, createdAt: 1, updatedAt: 2,
  content: [{ type: "json", value: { text: "PRIVATE FILE BODY", totalBytes: 15, retainedBytes: 15, truncated: false } }], ...overrides,
});
const reference = (value = execution()) => Buffer.from(JSON.stringify({ sessionId: value.sessionId, turnId: value.turnId, sourceMessageId: value.sourceMessageId, toolCallId: value.toolCallId, toolName: value.toolName })).toString("base64url");
function fixture(value = execution(), toolOverrides: Partial<ConversationToolPart> = {}) {
  const getToolExecutionByCall = vi.fn(async () => value);
  const getSessionTurn = vi.fn(async () => ({ sessionId: value.sessionId, state: "running" }));
  const assertWorkspaceRead = vi.fn(async () => {});
  const storage = { getToolExecutionByCall, getSessionTurn } as unknown as CoreStore;
  const port = createOperationPresentationPort({ storage, assertWorkspaceRead });
  const tool: ConversationToolPart = { key: "tool", type: "tool", name: value.toolName, state: "succeeded", detailRef: reference(value), ...toolOverrides };
  return { port, request: { sessionId: value.sessionId, tools: [tool] }, storage, getToolExecutionByCall, getSessionTurn, assertWorkspaceRead };
}

describe("first-party activity display semantics", () => {
  it("labels an existing single-day weather receipt with its captured local date", async () => {
    const f = fixture(execution({
      toolName: "weather_forecast", input: { city: "Shenzhen", date: "today" },
      descriptor: { runtimeBinding: { implementationId: "wanex.assistant-host.weather-forecast", implementationRevision: "1" } },
      content: [{ type: "json", value: { kind: "public_query.weather", status: "found", date: "2026-11-20" } }],
    }));
    expect(await f.port.listPresentations(f.request)).toMatchObject([{ presentation: {
      summary: { code: "check_weather" }, targets: ["Shenzhen · 2026-11-20"],
    } }]);
  });

  it.each([
    ["approval_required", "running", "approval_required"],
    ["approved", "running", "approved"],
    ["approved", "failed", "not_continued"],
    ["approved", "cancelled", "cancelled"],
  ] as const)("keeps captured access messages for %s / %s (%s)", async (state, turnState, displayState) => {
    const { content: _content, ...value } = execution({ toolName: "workspace_request_access", state,
      descriptor: { runtimeBinding: { implementationId: "wanex.assistant.workspace.access" } },
    });
    const f = fixture(value, { state: displayState });
    f.getSessionTurn.mockResolvedValue({ sessionId: "session", state: turnState });
    expect(await f.port.listPresentations(f.request)).toMatchObject([{ presentation: { summary: { code: "request_access" } } }]);
    expect(value.state).toBe(state);
  });

  it.each([
    ["saved", "memory_saved"],
    ["candidate", "memory_pending"],
    ["forgotten", "memory_forgotten"],
    ["skipped", "memory_skipped"],
  ] as const)("shows the result of a memory write with state %s", async (state, code) => {
    const f = fixture(execution({
      toolName: "manage_conversation_memory",
      descriptor: { runtimeBinding: { implementationId: "wanex.assistant.conversation-memory-write" } },
      input: { text: "PRIVATE PREFERENCE" },
      content: [{ type: "json", value: { state } }],
    }));
    const result = await f.port.listPresentations(f.request);
    expect(result).toEqual([{ detailRef: f.request.tools[0]!.detailRef, presentation: { summary: { code }, details: [] } }]);
    expect(JSON.stringify(result)).not.toContain("PRIVATE PREFERENCE");
  });

  it.each([
    { input: { intent: "explicit", text: "temporary wording" }, receipt: { state: "saved", savedText: "喜欢辣味。" }, expected: "喜欢辣味。" },
    { input: { intent: "correct", text: "  喜欢辣味。 " }, receipt: { state: "saved" }, expected: "喜欢辣味。" },
    { input: { intent: "explicit", timeDependent: true, text: "29" }, receipt: { state: "saved" }, expected: undefined },
    { input: { intent: "review", text: "private" }, receipt: { state: "candidate" }, expected: undefined },
    { input: { intent: "forget", text: "private" }, receipt: { state: "forgotten" }, expected: undefined },
    { input: { intent: "explicit", text: "private" }, receipt: { state: "skipped" }, expected: undefined },
  ])("reads only the verified saved value on disclosure ($receipt.state)", async ({ input, receipt, expected }) => {
    const value = execution({
      toolName: "manage_conversation_memory",
      descriptor: { runtimeBinding: { implementationId: "wanex.assistant.conversation-memory-write" } },
      input: { ...input, evidence: "PRIVATE QUOTE" }, content: [{ type: "json", value: receipt }],
    });
    const f = fixture(value);
    const [entry] = await f.port.listPresentations(f.request);
    expect(entry?.presentation.detailBody).toBe(expected === undefined ? undefined : "operation");
    expect(entry?.presentation.details).toEqual([]);
    const result = await createOperationDetailPort({ storage: f.storage }).readDetail({ sessionId: value.sessionId, detailRef: reference(value) });
    expect(result.blocks).toEqual(expected === undefined ? [] : [{ type: "saved_memory", text: expected }]);
  });

  it("shows the fixed historical evidence error without leaking input or a raw tool exception", async () => {
    const f = fixture(execution({
      toolName: "manage_conversation_memory",
      descriptor: { runtimeBinding: { implementationId: "wanex.assistant.conversation-memory-write" } },
      state: "failed",
      error: { error: "tool_exception", message: "Memory evidence does not appear in the current user message", telemetry: "PRIVATE INPUT" },
    }), { state: "failed" });
    const [result] = await f.port.listPresentations(f.request);
    expect(result?.presentation).toEqual({
      summary: { code: "update_memory" },
      details: [{
        label: { type: "message", message: { code: "reason" } },
        value: { type: "message", message: { code: "memory_source_mismatch" } },
      }],
    });
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE|tool_exception/);
  });

  it("rejects stale pending status when the owning turn ends during enrichment", async () => {
    const f = fixture(execution({ state: "approved" }), { state: "approved" });
    f.getSessionTurn.mockResolvedValueOnce({ sessionId: "session", state: "running" })
      .mockResolvedValueOnce({ sessionId: "session", state: "failed" });
    expect(await f.port.listPresentations(f.request)).toEqual([]);
  });

  it("uses captured structured values, never bodies/paths/grants or durable writes", async () => {
    const value = execution(), before = structuredClone(value), f = fixture(value);
    const result = await f.port.listPresentations(f.request);
    expect(result).toEqual([{ detailRef: reference(value), presentation: { summary: { code: "read_file" }, detailBody: "operation", details: [
      { label: { type: "message", message: { code: "outcome" } }, value: { type: "message", message: { code: "completed" } } },
      { label: { type: "message", message: { code: "file_bytes" } }, value: { type: "number", value: 15 } },
      { label: { type: "message", message: { code: "returned_bytes" } }, value: { type: "number", value: 15 } },
    ] } }]);
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE|note.txt|principal|effect-key/);
    expect(f.getToolExecutionByCall).toHaveBeenCalledTimes(2);
    expect(f.assertWorkspaceRead).toHaveBeenCalledTimes(2);
    expect(value).toEqual(before);
    expect(Object.keys(f.storage)).toEqual(["getToolExecutionByCall", "getSessionTurn"]);
  });

  it.each(["sessionId", "turnId", "sourceMessageId", "toolCallId", "toolName"] as const)("rejects a forged %s before authority enrichment", async field => {
    const f = fixture();
    expect(await f.port.listPresentations({ ...f.request, tools: [{ ...f.request.tools[0]!, detailRef: reference(execution({ [field]: "forged" })) }] })).toEqual([]);
    expect(f.assertWorkspaceRead).not.toHaveBeenCalled();
  });

  it.each(["", "%%%%", "null", Buffer.from("null").toString("base64url"), reference() + "=", "a".repeat(4097)])("rejects noncanonical/malformed refs without storage: %s", async detailRef => {
    const f = fixture();
    expect(await f.port.listPresentations({ ...f.request, tools: [{ ...f.request.tools[0]!, detailRef }] })).toEqual([]);
    expect(f.getToolExecutionByCall).not.toHaveBeenCalled();
  });

  it("requires both the owned implementation and exact tool name, not an English summary or name alone", async () => {
    const f = fixture(execution({ descriptor: { runtimeBinding: { implementationId: "custom.tool" } }, activity: { call: { summary: "Read file" } } }));
    expect(await f.port.listPresentations(f.request)).toEqual([]);
    const renamed = fixture(execution({ toolName: "custom_read" }));
    expect(await renamed.port.listPresentations(renamed.request)).toEqual([]);
    expect(f.assertWorkspaceRead).not.toHaveBeenCalled();
    expect(renamed.assertWorkspaceRead).not.toHaveBeenCalled();
  });

  it("retains only static action/capability on missing or revoked authority while detail reads stay denied", async () => {
    const f = fixture();
    const safe = [{ detailRef: reference(), presentation: { summary: { code: "read_file" }, detailBody: "operation", details: [] } }];
    expect(await createOperationPresentationPort({ storage: f.storage }).listPresentations(f.request)).toEqual(safe);
    f.assertWorkspaceRead.mockRejectedValueOnce(new Error("/private/grant revoked"));
    expect(await f.port.listPresentations(f.request)).toEqual(safe);
    f.assertWorkspaceRead.mockResolvedValueOnce().mockRejectedValueOnce(new Error("/private/grant revoked"));
    expect(await f.port.listPresentations(f.request)).toEqual(safe);
    f.assertWorkspaceRead.mockRejectedValue(new Error("/private/grant revoked"));
    await expect(createOperationDetailPort(f).readDetail({ sessionId: "session", detailRef: reference() })).rejects.toThrow("Operation details are unavailable or access has changed.");
    f.getSessionTurn.mockResolvedValueOnce({ sessionId: "other", state: "running" });
    expect(await f.port.listPresentations(f.request)).toEqual([]);
  });

  it("does not trust static labels when evidence changed during a denied read", async () => {
    const f = fixture();
    f.assertWorkspaceRead.mockRejectedValue(new Error("revoked"));
    f.getToolExecutionByCall.mockResolvedValueOnce(execution()).mockResolvedValueOnce(execution({ updatedAt: 3 }));
    expect(await f.port.listPresentations(f.request)).toEqual([]);
  });

  it("keeps real captured image activity localizable when result access is revoked", async () => {
    const value = execution({ toolName: "workspace_read_image",
      descriptor: { runtimeBinding: { implementationId: "wanex.assistant.workspace.read-image" } },
      input: { path: "/private/alpine-lake.png", grantId: "PRIVATE_GRANT" },
      content: [{ type: "json", value: { mediaType: "image/png", sizeBytes: 2717260 } }],
    });
    const hooks = workspaceActivity(value.toolName, { roots: [] });
    const call = hooks.presentCall!(value.input);
    const result = hooks.presentResult!({ input: value.input, result: { outcome: "succeeded", toolCallId: value.toolCallId, content: value.content! } });
    const f = fixture({ ...value, activity: { call, result } }, { presentation: result });
    expect(result).toMatchObject({ summary: "Read image", targets: ["alpine-lake.png"], details: [
      { label: "Outcome", value: "Completed" }, { label: "Format", value: "image/png" }, { label: "Image bytes", value: "2717260" },
    ] });
    expect((await f.port.listPresentations(f.request))[0]?.presentation.summary).toEqual({ code: "read_image" });
    f.assertWorkspaceRead.mockRejectedValue(new Error("PRIVATE revocation"));
    expect(await f.port.listPresentations(f.request)).toEqual([{ detailRef: reference(value), presentation: {
      summary: { code: "read_image" }, detailBody: "operation", details: [],
    } }]);
    await expect(createOperationDetailPort(f).readDetail({ sessionId: "session", detailRef: reference(value) })).rejects.toThrow("unavailable");
    expect(f.request.tools[0]?.presentation).toBe(result);
  });

  it.each([
    { updatedAt: 3 }, { state: "failed" as const }, { contentDigest: "changed" },
    { descriptor: { runtimeBinding: { implementationId: "custom.tool" } } },
    { content: [{ type: "json" as const, value: { totalBytes: 999 } }] },
    { input: { grantId: "other" } },
  ])("rejects changed evidence even when identity still matches: %o", async changed => {
    const f = fixture();
    f.getToolExecutionByCall.mockResolvedValueOnce(execution()).mockResolvedValueOnce(execution(changed));
    expect(await f.port.listPresentations(f.request)).toEqual([]);
  });

  it("does not attach terminal results to a running projection or mismatched activity evidence", async () => {
    const running = fixture(execution(), { state: "running" });
    expect(await running.port.listPresentations(running.request)).toEqual([]);
    const stale = fixture(execution({ activity: { call: { summary: "Read file", action: "read" } } }), { presentation: { summary: "Old summary", action: "read" } });
    expect(await stale.port.listPresentations(stale.request)).toEqual([]);
    expect(stale.assertWorkspaceRead).not.toHaveBeenCalled();
  });

  it("rejects in-place evidence changes during an authority check", async () => {
    const value = execution(), f = fixture(value);
    f.assertWorkspaceRead.mockImplementationOnce(async () => {
      Object.assign(value, { content: [{ type: "json", value: { totalBytes: 999 } }] });
    });
    expect(await f.port.listPresentations(f.request)).toEqual([]);
  });

  it("rechecks batch authority and captured evidence without retaining authorization between reads", async () => {
    const value = execution(), f = fixture(value);
    const assertWorkspaceReads = vi.fn(async (executions: readonly ToolExecutionRecord[]) => new Set(executions.map(item => item.id)));
    const port = createOperationPresentationPort({ storage: f.storage, assertWorkspaceReads });
    expect((await port.listPresentations(f.request))[0]?.presentation.details.length).toBeGreaterThan(0);
    expect(assertWorkspaceReads).toHaveBeenCalledTimes(2);
    assertWorkspaceReads.mockResolvedValue(new Set());
    expect((await port.listPresentations(f.request))[0]?.presentation.details).toEqual([]);
    expect(assertWorkspaceReads).toHaveBeenCalledTimes(4);
    assertWorkspaceReads.mockImplementationOnce(async executions => new Set(executions.map(item => item.id)))
      .mockImplementationOnce(async executions => {
        Object.assign(value, { content: [{ type: "json", value: { totalBytes: 999 } }] });
        return new Set(executions.map(item => item.id));
      });
    expect(await port.listPresentations(f.request)).toEqual([]);
  });

  it("shares turn reads across a long history while independently fencing every captured call", async () => {
    const values = Array.from({ length: 22 }, (_, index) => execution({ id: `execution-${index}`, toolCallId: `call-${index}` }));
    const byCall = new Map(values.map(item => [item.toolCallId, item]));
    const getToolExecutionByCall = vi.fn(async (ref: { toolCallId: string }) => byCall.get(ref.toolCallId) ?? null);
    const getSessionTurn = vi.fn(async () => ({ sessionId: "session" }));
    const assertWorkspaceReads = vi.fn(async (items: readonly ToolExecutionRecord[]) => new Set(items.map(item => item.id)));
    const storage = { getToolExecutionByCall, getSessionTurn } as unknown as CoreStore;
    const port = createOperationPresentationPort({ storage, assertWorkspaceReads });
    const tools: ConversationToolPart[] = values.map(item => ({ key: item.id, type: "tool", name: item.toolName, state: "succeeded", detailRef: reference(item) }));
    expect(await port.listPresentations({ sessionId: "session", tools })).toHaveLength(22);
    expect(getSessionTurn).toHaveBeenCalledTimes(1);
    expect(getToolExecutionByCall).toHaveBeenCalledTimes(44);
    expect(assertWorkspaceReads.mock.calls.map(([items]) => items.length)).toEqual([22, 22]);
  });

  it("batches captured call reads while preserving fresh evidence and authority on both sides", async () => {
    const values = Array.from({ length: 22 }, (_, index) => execution({ id: `execution-${index}`, toolCallId: `call-${index}` }));
    const listToolExecutions = vi.fn(async () => values);
    const getToolExecutionByCall = vi.fn();
    const getSessionTurn = vi.fn(async () => ({ sessionId: "session", state: "succeeded" }));
    const assertWorkspaceReads = vi.fn(async (items: readonly ToolExecutionRecord[]) => new Set(items.map(item => item.id)));
    const storage = { listToolExecutions, getToolExecutionByCall, getSessionTurn } as unknown as CoreStore;
    const port = createOperationPresentationPort({ storage, assertWorkspaceReads });
    const tools: ConversationToolPart[] = values.map(item => ({ key: item.id, type: "tool", name: item.toolName, state: "succeeded", detailRef: reference(item) }));
    expect(await port.listPresentations({ sessionId: "session", tools })).toHaveLength(22);
    expect(listToolExecutions).toHaveBeenCalledTimes(2);
    expect(getToolExecutionByCall).not.toHaveBeenCalled();
    expect(assertWorkspaceReads.mock.calls.map(([items]) => items.length)).toEqual([22, 22]);
    listToolExecutions.mockResolvedValueOnce(values).mockResolvedValueOnce(values.map(item => ({ ...item, updatedAt: 3 })));
    expect(await port.listPresentations({ sessionId: "session", tools })).toEqual([]);
    expect(listToolExecutions).toHaveBeenCalledTimes(4);
  });

  it("keeps previews bounded, names raw and ordered, and distinguishes absent results from empty lists", async () => {
    const value = execution({ toolName: "workspace_list_directory", descriptor: { runtimeBinding: { implementationId: "wanex.assistant.workspace.list-directory" } }, content: [{ type: "json", value: { entries: Array.from({ length: 100 }, (_, i) => ({ name: i < 2 ? "same" : "界".repeat(1000), kind: i === 0 ? "directory" : "file", private: "PRIVATE" })), truncated: true } }] });
    const f = fixture(value), result = await f.port.listPresentations(f.request);
    const details = result[0]!.presentation.details;
    expect(details).toHaveLength(15);
    expect(details[2]?.value).toEqual({ type: "text", text: "same" });
    expect(details[3]?.value).toEqual({ type: "text", text: "same" });
    expect(details[2]?.label).toEqual({ type: "message", message: { code: "directory_index", index: 1 } });
    expect(details[14]?.value).toEqual({ type: "message", message: { code: "more_entries", count: 88 } });
    expect(JSON.stringify(result)).not.toContain("PRIVATE");
    expect(JSON.stringify(result).length).toBeLessThan(6000);
    const missing = fixture({ ...value, content: [] });
    expect((await missing.port.listPresentations(missing.request))[0]?.presentation.details).toHaveLength(1);
    const empty = fixture({ ...value, content: [{ type: "json", value: { entries: [] } }] });
    expect((await empty.port.listPresentations(empty.request))[0]?.presentation.details[1]?.value).toEqual({ type: "number", value: 0 });
  });

  it("projects applied roots and canonical Git status without translating arbitrary captured strings", async () => {
    const value = execution({ toolName: "workspace_apply_changeset", descriptor: { runtimeBinding: { implementationId: "wanex.assistant.workspace.apply-changeset" } }, content: [{ type: "json", value: { roots: [{ outcome: "succeeded", content: [{ type: "json", value: { status: "applied", files: [{ path: "/private/project/hello.md", kind: "create" }] } }] }] } }] });
    const f = fixture(value), messages = (await f.port.listPresentations(f.request))[0]!.presentation;
    expect(messages.detailBody).toBe("operation");
    expect(messages.summary).toEqual({ code: "applied_changes" });
    expect(messages.details[0]?.value).toEqual({ type: "message", message: { code: "roots_applied", completed: 1, total: 1 } });
    expect(messages.details[1]).toEqual({ label: { type: "text", text: "hello.md" }, value: { type: "message", message: { code: "create" } } });
    expect(JSON.stringify(messages)).not.toContain("private/project");
  });

  it("describes an already matching file as a no-op rather than another write", async () => {
    const value = execution({ toolName: "workspace_apply_changeset", descriptor: { runtimeBinding: { implementationId: "wanex.assistant.workspace.apply-changeset" } }, content: [{ type: "json", value: { roots: [{ outcome: "succeeded", content: [{ type: "json", value: { status: "already_applied", files: [{ path: "note.md", kind: "update" }] } }] }] } }] });
    const f = fixture(value), messages = (await f.port.listPresentations(f.request))[0]!.presentation;
    expect(messages.summary).toEqual({ code: "already_matches" });
    expect(messages.details[1]?.value).toEqual({ type: "message", message: { code: "already_matches" } });
    const hooks = workspaceActivity(value.toolName, { roots: [] });
    expect(hooks.presentResult!({ input: value.input, result: { outcome: "succeeded", toolCallId: value.toolCallId, content: value.content! } }).summary).toBe("Already matches; no file write needed");
  });

  it("keeps uncertain/cancelled states truthful without claiming no side effects", async () => {
    for (const [source, projected, code] of [["recovery_required", "needs_attention", "needs_recovery"], ["cancelled", "cancelled", "stopped"], ["denied", "failed", "denied"]] as const) {
      const f = fixture(execution({ state: source }), { state: projected });
      const result = await f.port.listPresentations(f.request);
      expect(result[0]?.presentation.details[0]?.value).toEqual({ type: "message", message: { code } });
      expect(JSON.stringify(result)).not.toMatch(/effects.*none|safe.*retry/i);
    }
    const ambiguous = fixture(execution({ toolName: "workspace_apply_changeset", descriptor: { runtimeBinding: { implementationId: "wanex.assistant.workspace.apply-changeset" } }, state: "recovery_required", content: [{ type: "json", value: { roots: [{ outcome: "succeeded", content: [{ type: "json", value: { status: "applied" } }] }] } }] }), { state: "needs_attention" });
    const messages = (await ambiguous.port.listPresentations(ambiguous.request))[0]?.presentation;
    expect(messages?.summary).toEqual({ code: "apply_changes" });
    expect(messages?.details[0]?.value).toEqual({ type: "message", message: { code: "needs_recovery" } });
  });

  it("covers owned image/capability/delegation semantics without workspace I/O or prompt disclosure", async () => {
    for (const [implementation, name, code] of [["wanex.app.image-generate", "image_generate", "generate_image"], ["wanex.app.image-analyze", "image_analyze", "analyze_image"], ["wanex.app.tool.capability-request", "capability_request", "check_capability"], ["wanex.team.tool.delegate", "team_delegate", "delegate_work"]] as const) {
      const f = fixture(execution({ toolName: name, descriptor: { runtimeBinding: { implementationId: implementation } }, input: { images: ["resource"], prompt: "PRIVATE", operation: "image.generate" } }));
      const result = await createOperationPresentationPort({ storage: f.storage }).listPresentations(f.request);
      expect(result[0]?.presentation.summary).toEqual({ code });
      expect(JSON.stringify(result)).not.toMatch(/PRIVATE|resource|principal|grant/);
      expect(f.assertWorkspaceRead).not.toHaveBeenCalled();
    }
  });

  it("presents image reads and distinguishes automatic access from a fresh user approval", async () => {
    const image = fixture(execution({
      toolName: "workspace_read_image",
      descriptor: { runtimeBinding: { implementationId: "wanex.assistant.workspace.read-image" } },
      content: [
        { type: "json", value: { path: "/private/image.png", mediaType: "image/png", sizeBytes: 68 } },
        { type: "resource", resourceId: "image", sha256: "a".repeat(64), sizeBytes: 68, kind: "image", mediaType: "image/png" }
      ]
    }));
    const imagePresentation = (await image.port.listPresentations(image.request))[0]?.presentation;
    expect(imagePresentation?.summary).toEqual({ code: "read_image" });
    expect(imagePresentation?.details).toContainEqual({
      label: { type: "message", message: { code: "format" } },
      value: { type: "text", text: "image/png" }
    });
    expect(JSON.stringify(imagePresentation)).not.toContain("/private/");

    for (const [authorization, summary] of [
      ["automatic_full_access", "access_granted_automatically"],
      ["existing_grant", "access_granted"],
      ["user_approval", "access_granted"]
    ] as const) {
      const access = fixture(execution({
        toolName: "workspace_request_access",
        descriptor: { runtimeBinding: { implementationId: "wanex.assistant.workspace.access" } },
        permission: { status: "allow", reason: authorization === "automatic_full_access" ? "workspace_full_access_ceiling" : "workspace_existing_grant" },
        content: [{ type: "json", value: { grantId: "grant", rootId: "root", effects: ["read"], scope: "turn", authorization } }]
      }));
      expect((await access.port.listPresentations(access.request))[0]?.presentation.summary).toEqual({ code: summary });
    }
  });

  it("bounds batches at 64, deduplicates references and keeps storage exceptions private", async () => {
    const f = fixture();
    expect(await f.port.listPresentations({ ...f.request, tools: Array.from({ length: 65 }, () => f.request.tools[0]!) })).toEqual([]);
    expect(f.getToolExecutionByCall).not.toHaveBeenCalled();
    expect(await f.port.listPresentations({ ...f.request, tools: [f.request.tools[0]!, f.request.tools[0]!] })).toHaveLength(1);
    expect(f.getToolExecutionByCall).toHaveBeenCalledTimes(2);
    f.getToolExecutionByCall.mockRejectedValueOnce(new Error("/private/database.db"));
    expect(await f.port.listPresentations(f.request)).toEqual([]);
  });

  it("adds title/approval semantics only with trusted owners and canonical permission reasons", async () => {
    const value = execution({ toolName: "workspace_request_access", state: "approval_required", approvalRevision: 7, descriptor: { runtimeBinding: { implementationId: "wanex.assistant.workspace.access" } }, input: { path: "/PRIVATE/PATH", effects: ["read", "write"], scope: "session", reason: "User-owned reason" }, permission: { reason: "workspace_access_requires_user_approval", presentation: { summary: "Allow access?", details: [{ label: "Directory", value: "/Users/example/Downloads" }] } } });
    const f = fixture(value, { state: "approval_required" }), result = await f.port.listPresentations(f.request);
    expect(result[0]?.review).toMatchObject({ executionId: "execution", revision: 7, kind: "approval", title: { code: "request_access" }, presentation: { summary: { code: "allow_access_session" } } });
    expect(result[0]?.review?.presentation?.details[0]?.value).toEqual({ type: "text", text: "/Users/example/Downloads" });
    expect(JSON.stringify(result[0]?.review)).toContain("User-owned reason");
    expect(JSON.stringify(result[0]?.review)).not.toContain("PRIVATE");
    const otherPolicy = fixture({ ...value, permission: { reason: "custom_policy" } }, { state: "approval_required" });
    expect((await otherPolicy.port.listPresentations(otherPolicy.request))[0]?.review?.presentation).toBeUndefined();
    const recovery = fixture(execution({ state: "recovery_required", recoveryRevision: 9, error: { message: "PRIVATE_DIAGNOSTIC" } }), { state: "needs_attention" });
    expect((await recovery.port.listPresentations(recovery.request))[0]?.review).toEqual({ executionId: "execution", kind: "recovery", revision: 9, title: { code: "read_file" } });
  });
});

describe("typed detail display labels", () => {
  const blocks = [{ type: "text", title: "Original label", text: "raw body", truncated: false }, { type: "image", resourceId: "image", sha256: "a".repeat(64), label: "Operation image" }] as const;
  const result = { kind: "assistant.operation-detail", detailRef: "ref", revision: "revision", blocks };
  it("keeps captured block content intact and tags only source-owned titles", () => {
    expect(projectOperationDetailMessages(blocks, "wanex.assistant.workspace.read", {})).toEqual([{ blockIndex: 0, code: "returned_file_content" }, { blockIndex: 1, code: "operation_image" }]);
    expect(projectOperationDetailMessages(blocks, "custom.tool", {})).toEqual([{ blockIndex: 1, code: "operation_image" }]);
    expect(blocks[0].title).toBe("Original label");
    expect(isOperationDetailReadModel({ ...result, blockMessages: [{ blockIndex: 0, code: "returned_file_content" }] })).toBe(true);
  });
  it.each([
    [{ blockIndex: -1, code: "returned_file_content" }], [{ blockIndex: 2, code: "operation_image" }],
    [{ blockIndex: 0, code: "operation_image" }], [{ blockIndex: 0, code: "custom" }],
    [{ blockIndex: 0, code: "returned_file_content" }, { blockIndex: 0, code: "returned_file_content" }],
    [{ blockIndex: 0, code: "returned_file_content", private: "value" }],
  ].map(blockMessages => ({ blockMessages })))("rejects unknown, duplicated or misbound block labels: %o", ({ blockMessages }) => {
    expect(isOperationDetailReadModel({ ...result, blockMessages })).toBe(false);
  });
});

it.each([['running', 'waiting'], ['failed', 'not_continued'], ['cancelled', 'cancelled']] as const)("labels a frozen first-party call before execution for %s", async (turnState, displayState) => {
  const value = execution({ toolName: "workspace_apply_changeset" });
  const getToolExecutionByCall = vi.fn(async () => null);
  const turn = { sessionId: "session", state: turnState, executionBinding: { toolSnapshot: { tools: [{ descriptor: { name: value.toolName }, runtimeBinding: { implementationId: "wanex.assistant.workspace.apply-changeset" } }] } } };
  const getSessionTurn = vi.fn(async () => turn);
  const assertWorkspaceRead = vi.fn(async () => {});
  const port = createOperationPresentationPort({ storage: { getToolExecutionByCall, getSessionTurn } as unknown as CoreStore, assertWorkspaceRead });
  const request = { sessionId: "session", tools: [{ key: "t", type: "tool" as const, name: value.toolName, state: displayState, detailRef: reference(value) }] };
  expect(await port.listPresentations(request)).toEqual([{ detailRef: reference(value), presentation: { summary: { code: "apply_changes" }, details: [] } }]);
  expect(assertWorkspaceRead).not.toHaveBeenCalled();
  turn.executionBinding.toolSnapshot.tools[0]!.runtimeBinding.implementationId = "third.party";
  expect(await port.listPresentations(request)).toEqual([]);
  turn.executionBinding.toolSnapshot.tools[0]!.runtimeBinding.implementationId = "wanex.assistant.workspace.apply-changeset";
  turn.sessionId = "other";
  expect(await port.listPresentations(request)).toEqual([]);
});
