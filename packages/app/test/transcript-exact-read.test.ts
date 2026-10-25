import { expect, it, vi } from "vite-plus/test";
import type { SessionMessageRecord } from "@wanex/protocol";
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
    listSessionInputs: vi.fn(() => { throw new Error("exact reads must not load queued inputs"); }),
    listToolActivities: vi.fn(() => { throw new Error("exact reads must not expand tool output"); }),
    listSessionContextEvents: vi.fn(() => { throw new Error("exact reads must not expand context output"); }),
  };
  const commands = createWanexAppSystemCommands({ runtime: { storage }, assertActive() {} } as unknown as WanexAppCommandContext, () => false);
  const result = await commands.readSessionTranscript({ sessionId: "session", atSequence: 50_000, includeSuperseded: true });
  expect(result.rows).toHaveLength(1);
  expect(storage.listSessionMessages).toHaveBeenCalledExactlyOnceWith({ sessionId: "session", beforeSequence: 50_001, limit: 1, includeSuperseded: true });
  expect(storage.listSessionTurns).toHaveBeenCalledExactlyOnceWith({ sessionId: "session", turnIds: ["long-turn"] });
  expect(storage.listSessionInputs).not.toHaveBeenCalled();
  expect(storage.listToolActivities).not.toHaveBeenCalled();
  expect(storage.listSessionContextEvents).not.toHaveBeenCalled();
});
