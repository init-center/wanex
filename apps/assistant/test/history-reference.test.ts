import { describe, expect, it } from "vite-plus/test";
import { projectHistoryState, projectQuestionReference } from "../src/conversation/history-reference.js";
import { submitConversationOperation } from "../src/conversation/operation.js";
import { createBackendShell } from "../src/backend/index.js";
import { createState, createStateCoordinator } from "../src/state/assistant.js";
import { createMemoryStateStore } from "../src/state/store.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assistantTestModelEndpoint } from "./model-endpoint-fixture.js";

it("keeps the public edit boundary stable across response publication and scopes it to the session", () => {
  const history = { sessionId: "session", latestTurnId: "private-turn", revisions: [] };
  const original = projectHistoryState(history);
  expect(projectHistoryState({ ...history, headMessageId: "later-assistant-message" })).toEqual(original);
  expect(projectHistoryState({ ...history, latestTurnId: "new-turn" }).revision).not.toBe(original.revision);
  expect(projectHistoryState({ ...history, sessionId: "another-session" }).revision).not.toBe(original.revision);
  expect(projectHistoryState({ sessionId: "empty", revisions: [] })).toEqual({ revisions: [] });
});

describe("history edit native race fence", () => {
  it("rejects a replacement when another turn is admitted after trusted source resolution", async () => {
    const storeDir = await mkdtemp(join(tmpdir(), "wanex-edit-race-"));
    const backend = await createBackendShell({
      storage: { kind: "local-system-service", storeDir },
      artifacts: { explicitPath: join(import.meta.dirname, "../../../target/debug/wanex-system-service") },
      modelEndpoint: assistantTestModelEndpoint({ endpointId: "edit-race", modelId: "edit-race" }),
    });
    const sessionId = "edit-race";
    const send = async (text: string) => {
      const receipt = await backend.commands.submitConversationOperation({ sessionId, content: [{ type: "text", text }] });
      await expect.poll(async () => {
        const result = await backend.commands.readConversationOperation(receipt);
        return result.kind === "found" ? result.operation.state : "missing";
      }, { timeout: 10_000 }).toBe("succeeded");
    };
    try {
      await send("Original question");
      const transcript = await backend.commands.readSessionTranscript({ sessionId });
      const source = transcript.rows.find(row => row.editSource !== undefined)!;
      const reference = projectQuestionReference(sessionId, source)!;
      let raced = false;
      const state = createStateCoordinator({ state: createState(undefined, undefined), store: createMemoryStateStore() });
      const request = submitConversationOperation({
        backend: { ...backend, commands: { ...backend.commands,
          async submitConversationOperation(input) {
            // This starts only after the public reference and source were verified.
            raced = true;
            await send("New question from another window");
            return backend.commands.submitConversationOperation(input);
          },
        } },
        state,
        input: { sessionId, text: "Stale replacement", idempotencyKey: "edit-race-once", edit: {
          ...reference, expectedHistoryRevision: projectHistoryState(transcript.history!).revision!,
        } },
      });
      await expect(request).rejects.toThrow("conversation history changed; refresh before editing");
      expect(raced).toBe(true);
      const current = await backend.commands.readSessionTranscript({ sessionId });
      expect(current.history!.revisions).toEqual([]);
      expect(current.rows.filter(row => row.role === "user").map(row => row.text)).toEqual(["Original question", "New question from another window"]);
      expect(state.state.trackedConversationOperations).toEqual({});
    } finally { await backend.dispose(); await rm(storeDir, { recursive: true, force: true }); }
  });
});
