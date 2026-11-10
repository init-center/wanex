import { expect, it } from "vite-plus/test";
import { createStorageTestStore } from "@wanex/storage/testing";
import { prepareGoalConversation, readGoalConversation } from "../src/goal-conversation.js";
import { createStoreDir, serviceBin } from "./helpers.js";

it("keeps the original Goal input and session across retries and rejects reused or changed evidence", async () => {
  const storage = createStorageTestStore({
    kind: "local-system-service",
    mode: "oneshot",
    storeDir: await createStoreDir(),
    serviceBin,
  });
  const request = {
    sessionId: "goal-session",
    objective: "Verify the result",
    successCriteria: ["The result is complete"],
    idempotencyKey: "goal-seed",
    conversation: {
      requestFingerprint: "trusted-original-draft",
      content: [
        { type: "text" as const, text: "Verify the result" },
        { type: "resource" as const, resourceId: "original-resource" },
      ],
      modelEndpointId: "chosen-model",
      reasoningOptionId: "high",
      metadata: { assistantId: "selected-assistant", assistantRevision: 2 },
    },
  };
  try {
    const seed = (await prepareGoalConversation(storage, request))!;
    const replay = await prepareGoalConversation(storage, {
      ...request,
      sessionId: "later-selected-session",
      conversation: { ...request.conversation, content: [{ type: "text", text: "A later draft" }] },
    });
    expect(replay).toEqual(seed);
    expect(await storage.listSessions({})).toHaveLength(1);
    const objective = { ...seed, objective: request.objective };
    expect(await readGoalConversation(storage, objective)).toEqual(request.conversation);
    await expect(
      prepareGoalConversation(storage, {
        ...request,
        conversation: { ...request.conversation, requestFingerprint: "a-different-draft" },
      }),
    ).rejects.toThrow("identity was reused");
    await expect(
      readGoalConversation(storage, { ...objective, sessionId: "another-session" }),
    ).rejects.toThrow("missing or changed");
    const key = `wanex.app.goal-conversation.${seed.id}`;
    const entry = (await storage.getConfigEntry(key))!;
    await storage.compareAndApplyConfigMutations({
      conditions: [{ key, expectedRevision: entry.revision }],
      puts: [{ key, value: entry.value }],
      deletes: [],
    });
    await expect(readGoalConversation(storage, objective)).rejects.toThrow("missing or changed");
  } finally {
    await storage.dispose();
  }
});

it("rejects oversized Goal seeds before allocating a session", async () => {
  const storage = createStorageTestStore({
    kind: "local-system-service",
    mode: "oneshot",
    storeDir: await createStoreDir(),
    serviceBin,
  });
  try {
    await expect(
      prepareGoalConversation(storage, {
        sessionId: "oversized-session",
        objective: "bounded",
        successCriteria: ["bounded"],
        idempotencyKey: "bounded-seed",
        conversation: { content: [{ type: "text", text: "x".repeat(256 * 1024) }] },
      }),
    ).rejects.toThrow("too large");
    expect(await storage.listSessions({})).toHaveLength(0);
  } finally {
    await storage.dispose();
  }
});
