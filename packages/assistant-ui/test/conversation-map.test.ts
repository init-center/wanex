import { expect, it } from "vite-plus/test";
import type { ConversationHistoryRow } from "../src/application/model.js";
import { conversationMapEntries } from "../src/ui/conversation/conversation-map.js";

it("projects only loaded user messages and assistant prose, excluding private process content", () => {
  const row = (id: string, role: "user" | "assistant", parts: ConversationHistoryRow["parts"]): ConversationHistoryRow => ({ id, role, parts, kind: "message", status: "completed", createdAt: 1, updatedAt: 1, capabilityRequests: [] });
  const result = conversationMapEntries([
    row("first", "user", [{ type: "text", key: "q", text: "First question" }]),
    row("a", "assistant", [{ type: "reasoning", key: "r", text: "PRIVATE" }, { type: "text", key: "c", text: "COMMENTARY", outputPhase: "commentary" }, { type: "text", key: "a", text: "Visible answer" }]),
    row("second", "user", [{ type: "text", key: "q", text: "Second question" }]),
  ]);
  expect(result).toEqual([{ id: "first", question: "First question", answer: "Visible answer" }, { id: "second", question: "Second question", answer: "" }]);
  expect(JSON.stringify(result)).not.toMatch(/PRIVATE|COMMENTARY/);
  expect(conversationMapEntries([])).toEqual([]);
});
