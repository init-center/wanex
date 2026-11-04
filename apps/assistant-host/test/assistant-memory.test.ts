import { prepareMemoryContext, readMemoryContext } from "../src/assistants/memory-context.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { createStorageTestStore } from "@wanex/storage/testing";
import { createStoredAssistantLibrary } from "../src/assistants/store.js";
import {
  createStoredAssistantMemory,
  proposeGroupMemory,
  recallMemories,
} from "../src/assistants/memory.js";

const serviceBin = join(import.meta.dirname, "../../../target/debug/wanex-system-service");
it("keeps explicit memory, pending proposals and group scopes separate; replaces with CAS and suppresses forgotten sources", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wanex-memory-"));
  const options = {
    kind: "local-system-service" as const,
    mode: "persistent" as const,
    storeDir: dir,
    serviceBin,
  };
  let storage = createStorageTestStore(options);
  try {
    await createStoredAssistantLibrary(storage).save({
      id: "asst_writer",
      expectedRevision: null,
      archived: false,
      definition: {
        name: "Writer",
        description: "",
        identity: "",
        workingRules: "",
        access: "workspace",
      },
    });
    await storage.putTeamConversation({
      id: "group",
      principalId: "assistant-host-team",
      mode: "peer",
    });
    await storage.putTeamConversation({
      id: "foreign-group",
      principalId: "someone-else",
      mode: "peer",
    });
    await storage.putTeamParticipant({
      id: "user",
      conversationId: "group",
      principalId: "user",
      kind: "user",
    });
    await storage.admitTeamMessage({
      id: "source",
      conversationId: "group",
      authorParticipantId: "user",
      targets: [{ kind: "all" }],
      content: [{ type: "text", id: "source-part", text: "The release date is Friday." }],
      idempotencyKey: "source",
    });
    let memory = createStoredAssistantMemory(storage, storage);
    const assistantScope = { kind: "assistant" as const, id: "asst_writer" };
    const groupScope = { kind: "group" as const, id: "group" };
    expect((await memory.read({ scope: assistantScope })).settings).toEqual({
      revision: null,
      recall: true,
      suggestions: false,
    });
    await memory.save({
      scope: assistantScope,
      id: "mem_preference",
      expectedRevision: null,
      text: "Use clear examples.",
      state: "saved",
    });
    await memory.save({
      scope: groupScope,
      id: "mem_release",
      expectedRevision: null,
      text: "Release on Thursday.",
      state: "saved",
      sourceMessageId: "source",
    });
    const proposal = {
      conversationId: "group",
      assistantId: "asst_writer",
      sourceMessageId: "source",
      id: "mem_candidate",
      text: "Release on Friday.",
      replaces: { id: "mem_release", revision: 1 },
    };
    await expect(proposeGroupMemory(storage, storage, proposal)).rejects.toThrow(/disabled/);
    await memory.configure({
      assistantId: "asst_writer",
      expectedRevision: null,
      recall: true,
      suggestions: true,
    });
    expect(await proposeGroupMemory(storage, storage, proposal)).toMatchObject({
      state: "candidate",
      source: { messageId: "source", excerpt: "The release date is Friday." },
    });
    expect(
      (await recallMemories(storage, storage, "asst_writer", "group", "clear examples release")).map((record) => record.text).sort(),
    ).toEqual(["Release on Thursday.", "Use clear examples."]);
    expect(await recallMemories(storage, storage, "asst_writer", "group", "unrelated astronomy")).toEqual([]);
    await expect(
      memory.save({
        scope: assistantScope,
        id: "mem_foreign",
        expectedRevision: null,
        text: "Wrong scope",
        state: "saved",
        sourceMessageId: "source",
      }),
    ).rejects.toThrow(/outside/);
    await expect(memory.read({ scope: { kind: "group", id: "foreign-group" } })).rejects.toThrow(
      /unavailable/,
    );
    expect(
      await memory.decide({
        scope: groupScope,
        id: "mem_candidate",
        expectedRevision: 1,
        decision: "replace",
        replacement: { id: "mem_release", revision: 9 },
      }),
    ).toMatchObject({ kind: "assistant.memory.conflict" });
    expect(
      await memory.decide({
        scope: groupScope,
        id: "mem_candidate",
        expectedRevision: 1,
        decision: "replace",
        replacement: { id: "mem_release", revision: 1 },
      }),
    ).toMatchObject({
      kind: "assistant.memory.saved",
      record: { id: "mem_release", text: "Release on Friday.", revision: 2 },
    });
    const history = await memory.read({ scope: groupScope, recordId: "mem_release" });
    expect(history.history).toMatchObject([{ revision: 1, text: "Release on Thursday." }]);
    expect(
      (await memory.read({ scope: groupScope })).records.find(
        (record) => record.id === "mem_candidate",
      )?.state,
    ).toBe("accepted");
    const member = await storage.provisionTeamParticipant({
      id: "member",
      conversationId: "group",
      principalId: "asst_writer",
      kind: "agent",
      agentSessionId: "member-session",
    });
    await prepareMemoryContext(storage, storage, member, "asst_writer", "running-turn", "source");
    const frozen = await readMemoryContext(storage, storage, member, "asst_writer", "running-turn");
    await frozen.verify();
    expect(frozen.records.map(record => record.id)).toEqual(["mem_release"]);
    await memory.save({ scope: groupScope, id: "mem_release", expectedRevision: 2, text: "Release on Monday.", state: "saved" });
    await prepareMemoryContext(storage, storage, member, "asst_writer", "running-turn", "source");
    expect((await readMemoryContext(storage, storage, member, "asst_writer", "running-turn")).records).toEqual(frozen.records);
    await expect(prepareMemoryContext(storage, storage, member, "asst_writer", "foreign-turn", "missing-source")).rejects.toThrow(/outside/);
    await memory.save({
      scope: groupScope,
      id: "mem_release",
      expectedRevision: 3,
      text: "",
      state: "forgotten",
    });
    await expect(frozen.verify()).rejects.toThrow(/forgotten/);
    expect(
      (await recallMemories(storage, storage, "asst_writer", "group", "clear examples release")).map((record) => record.id),
    ).toEqual(["mem_preference"]);
    await expect(
      proposeGroupMemory(storage, storage, { ...proposal, id: "mem_resurrected" }),
    ).rejects.toThrow(/forgotten/);
    await memory.configure({
      assistantId: "asst_writer",
      expectedRevision: 1,
      recall: false,
      suggestions: false,
    });
    expect(await recallMemories(storage, storage, "asst_writer", "group", "clear examples release")).toEqual([]);
    expect((await memory.read({ scope: assistantScope })).records).toHaveLength(1);
    await storage.dispose();
    storage = createStorageTestStore(options);
    memory = createStoredAssistantMemory(storage, storage);
    expect(
      (await memory.read({ scope: groupScope })).records.find(
        (record) => record.id === "mem_release",
      ),
    ).toMatchObject({ state: "forgotten", text: "", revision: 4 });
    expect((await memory.read({ scope: groupScope, recordId: "mem_release" })).history).toEqual([]);
    await memory.configure({ assistantId: "asst_writer", expectedRevision: 2, recall: true, suggestions: false });
    for (let index = 0; index < 12; index++) {
      await memory.save({ scope: groupScope, id: `mem_short_${index}`, expectedRevision: null, text: `Rollout decision ${index}`, state: "saved" });
      await memory.save({ scope: groupScope, id: `mem_large_${index}`, expectedRevision: null, text: `部署区域${"甲".repeat(1900)}${index}`, state: "saved" });
    }
    expect(await recallMemories(storage, storage, "asst_writer", "group", "rollout")).toHaveLength(10);
    const bounded = await recallMemories(storage, storage, "asst_writer", "group", "部署区域");
    expect(bounded).toHaveLength(2);
    expect(bounded.reduce((sum, record) => sum + Buffer.byteLength(record.text), 0)).toBeLessThanOrEqual(16000);
  } finally {
    await storage.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

it("settles a pending memory exactly once under concurrent confirmation", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wanex-memory-confirm-"));
  const storage = createStorageTestStore({
    kind: "local-system-service",
    mode: "persistent",
    storeDir: dir,
    serviceBin,
  });
  try {
    const library = createStoredAssistantLibrary(storage);
    await library.save({
      id: "asst_worker",
      expectedRevision: null,
      archived: false,
      definition: {
        name: "Worker",
        description: "",
        identity: "",
        workingRules: "",
        access: "workspace",
      },
    });
    await storage.putTeamConversation({
      id: "group",
      principalId: "assistant-host-team",
      mode: "peer",
    });
    await storage.putTeamParticipant({
      id: "user",
      conversationId: "group",
      principalId: "user",
      kind: "user",
    });
    await storage.admitTeamMessage({
      id: "source",
      conversationId: "group",
      authorParticipantId: "user",
      targets: [{ kind: "all" }],
      content: [{ type: "text", id: "source-part", text: "Remember a decision." }],
      idempotencyKey: "source",
    });
    const memory = createStoredAssistantMemory(storage, storage);
    await memory.configure({
      assistantId: "asst_worker",
      expectedRevision: null,
      recall: true,
      suggestions: true,
    });
    await proposeGroupMemory(storage, storage, {
      conversationId: "group",
      assistantId: "asst_worker",
      sourceMessageId: "source",
      id: "mem_pending",
      text: "Use the approved design.",
    });
    const request = {
      scope: { kind: "group" as const, id: "group" },
      id: "mem_pending",
      expectedRevision: 1,
      decision: "confirm" as const,
    };
    const results = await Promise.all([memory.decide(request), memory.decide(request)]);
    expect(results.map((result) => result.kind).sort()).toEqual([
      "assistant.memory.conflict",
      "assistant.memory.saved",
    ]);
    expect(
      (await recallMemories(storage, storage, "asst_worker", "group", "approved design")).map((record) => record.id),
    ).toEqual(["mem_pending"]);
  } finally {
    await storage.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});
