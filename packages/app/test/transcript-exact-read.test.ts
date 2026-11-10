import { expect, it, vi } from "vite-plus/test";
import type { SessionInputRecord, SessionMessageRecord } from "@wanex/protocol";
import { createWanexAppSystemCommands } from "../src/commands-system.js";
import type { WanexAppCommandContext } from "../src/command-context.js";

it("bounds exact transcript lookup to one immutable message without expanding a long turn", async () => {
  const message: SessionMessageRecord = {
    id: "message", sessionId: "session", turnId: "long-turn", sequence: 50_000,
    role: "user", status: "completed", content: [{ type: "text", id: "text", text: "question" }],
    executionBindingDigest: "digest", createdAt: 1, updatedAt: 1,
  };
  const storage = {
    listSessionMessages: vi.fn(async () => [message]),
    readSessionHistory: vi.fn(async () => ({ sessionId: "session", latestTurnId: "latest", revisions: [] })),
    listSessionTurns: vi.fn(async () => []),
    readSessionTurnQueue: vi.fn(async () => ({ items: [] })),
    listSessionInputs: vi.fn(() => { throw new Error("exact reads must not load queued inputs"); }),
    listToolActivities: vi.fn(() => { throw new Error("exact reads must not expand tool output"); }),
    listSessionContextEvents: vi.fn(() => { throw new Error("exact reads must not expand context output"); }),
  };
  const commands = createWanexAppSystemCommands({ runtime: { storage }, assertActive() {} } as unknown as WanexAppCommandContext, () => false);
  const result = await commands.readSessionTranscript({ sessionId: "session", atSequence: 50_000, includeSuperseded: true });
  expect(result.rows).toHaveLength(1);
  expect(storage.listSessionMessages).toHaveBeenCalledExactlyOnceWith({ sessionId: "session", beforeSequence: 50_001, limit: 1, includeSuperseded: true });
  expect(storage.listSessionTurns).toHaveBeenCalledExactlyOnceWith({ sessionId: "session", turnIds: ["long-turn"] });
  expect(storage.readSessionTurnQueue).not.toHaveBeenCalled();
  expect(storage.listSessionInputs).not.toHaveBeenCalled();
  expect(storage.listToolActivities).not.toHaveBeenCalled();
  expect(storage.listSessionContextEvents).not.toHaveBeenCalled();
});

it("reads the exact completed input provenance for a paged Plan confirmation", async () => {
  const input: SessionInputRecord = {
    id: "execution-input", sessionId: "session", principalId: "user", inputType: "user",
    idempotencyKey: "execution", status: "completed", createdAt: 1, updatedAt: 2,
    origin: { kind: "plan", sourceRef: "proposal", metadata: { planRevision: 2, conversationMode: "default" } },
    content: [{ id: "protocol", type: "text", text: "Execute approved plan proposal revision 2.\nInternal plan content" }],
  };
  const message: SessionMessageRecord = {
    id: "execution-message", sessionId: "session", turnId: "execution-turn", inputId: input.id,
    sequence: 100, role: "user", status: "completed", content: input.content,
    executionBindingDigest: "binding", createdAt: 1, updatedAt: 2,
  };
  const storage = {
    listSessionMessages: vi.fn(async () => [message]),
    readSessionHistory: vi.fn(async () => ({ sessionId: "session", revisions: [] })),
    listSessionTurns: vi.fn(async () => []),
    readSessionTurnQueue: vi.fn(async () => ({ items: [], lookup: { input } })),
  };
  const commands = createWanexAppSystemCommands({ runtime: { storage }, assertActive() {} } as unknown as WanexAppCommandContext, () => false);
  const result = await commands.readSessionTranscript({ sessionId: "session", atSequence: 100 });
  expect(result.rows).toHaveLength(1);
  expect(result.rows[0]).toMatchObject({ presentation: "plan_execution", text: input.content[0]!.type === "text" ? input.content[0]!.text : "" });
  expect(result.rows[0]).not.toHaveProperty("editSource");
  expect(result.rows[0]?.parts).toMatchObject([{ type: "text", text: "Execute approved plan proposal revision 2.\nInternal plan content" }]);
  expect(storage.readSessionTurnQueue).toHaveBeenCalledExactlyOnceWith({ sessionId: "session", lookupTurnId: "execution-turn" });
});
