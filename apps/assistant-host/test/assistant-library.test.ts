import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { createStorageTestStore } from "@wanex/storage/testing";
import {
  createStoredAssistantLibrary,
  readStoredAssistantVersion,
} from "../src/assistants/store.js";

const serviceBin = join(import.meta.dirname, "../../../target/debug/wanex-system-service");
const definition = {
  name: "写作助手",
  description: "整理讨论",
  identity: "保留用户表达。",
  workingRules: "先核对来源。\n再形成结论。",
  access: "read_only" as const,
  avatarId: "pearl" as const,
};

it("keeps stable identity, exact revisions and conflict evidence across native storage restart", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wanex-assistant-library-"));
  const options = {
    kind: "local-system-service" as const,
    mode: "persistent" as const,
    storeDir: dir,
    serviceBin,
  };
  let storage = createStorageTestStore(options);
  try {
    let library = createStoredAssistantLibrary(storage);
    const first = await library.save({
      id: "asst_writer",
      expectedRevision: null,
      definition,
      archived: false,
    });
    expect(first).toMatchObject({
      kind: "assistant.saved",
      assistant: { id: "asst_writer", revision: 1, ...definition },
    });
    expect(
      await library.save({
        id: "asst_writer",
        expectedRevision: null,
        definition,
        archived: false,
      }),
    ).toEqual(first);
    const results = await Promise.all(
      ["A", "B"].map((identity) =>
        library.save({
          id: "asst_writer",
          expectedRevision: 1,
          definition: { ...definition, identity, avatarId: "leonardo" },
          archived: false,
        }),
      ),
    );
    expect(results.map((result) => result.kind).sort()).toEqual([
      "assistant.conflict",
      "assistant.saved",
    ]);
    const saved = results.find((result) => result.kind === "assistant.saved")!;
    if (saved.kind !== "assistant.saved") throw new Error("Missing saved profile");
    expect(saved.assistant.revision).toBe(2);
    expect(saved.assistant.avatarId).toBe("leonardo");
    expect(await readStoredAssistantVersion(storage, "asst_writer", 1)).toMatchObject({
      ...definition,
      revision: 1,
    });
    expect(await library.list()).toMatchObject({
      assistants: [{ id: "asst_writer", revision: 2 }],
    });
    await storage.dispose();
    storage = createStorageTestStore(options);
    library = createStoredAssistantLibrary(storage);
    expect((await library.list()).assistants).toEqual([saved.assistant]);
    const {
      id: _id,
      revision: _revision,
      archived: _archived,
      updatedAt: _at,
      ...currentDefinition
    } = saved.assistant;
    expect(
      await library.save({
        id: "asst_writer",
        expectedRevision: 2,
        definition: currentDefinition,
        archived: true,
      }),
    ).toMatchObject({
      kind: "assistant.saved",
      assistant: { id: "asst_writer", archived: true, revision: 3 },
    });
    expect(await readStoredAssistantVersion(storage, "asst_writer", 2)).toMatchObject({
      ...saved.assistant,
      archived: false,
    });
    expect((await library.list()).assistants).toHaveLength(1);
  } finally {
    await storage.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

it("rejects malformed identities, unexpected authority and unavailable model references before writes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wanex-assistant-validation-"));
  const storage = createStorageTestStore({
    kind: "local-system-service",
    mode: "persistent",
    storeDir: dir,
    serviceBin,
  });
  try {
    const library = createStoredAssistantLibrary(storage);
    await expect(
      library.save({ id: "../escape", expectedRevision: null, definition, archived: false }),
    ).rejects.toThrow(/identity/);
    await expect(
      library.save({
        id: "asst_bad",
        expectedRevision: null,
        definition: { ...definition, modelEndpointId: "missing" },
        archived: false,
      }),
    ).rejects.toThrow(/model/);
    await expect(
      library.save({
        id: "asst_bad",
        expectedRevision: null,
        definition: { ...definition, permission: "all" } as typeof definition,
        archived: false,
      }),
    ).rejects.toThrow(/field/);
    expect((await library.list()).assistants).toEqual([]);
  } finally {
    await storage.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

it("commits initial memberships together, rolls back a failed Session, and fences changed assistant configuration", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wanex-group-provision-"));
  const storage = createStorageTestStore({
    kind: "local-system-service",
    mode: "persistent",
    storeDir: dir,
    serviceBin,
  });
  try {
    const library = createStoredAssistantLibrary(storage);
    await library.save({ id: "asst_writer", expectedRevision: null, definition, archived: false });
    await storage.createSession({ id: "private-session", kind: "agent" });
    const conversation = {
      id: "atomic-group",
      principalId: "user",
      mode: "orchestrated" as const,
      idempotencyKey: "atomic-group",
    };
    const participants = [
      {
        id: "writer",
        conversationId: conversation.id,
        principalId: "writer",
        kind: "agent" as const,
        displayName: "Writer",
        agentSessionId: "writer-session",
      },
      {
        id: "reviewer",
        conversationId: conversation.id,
        principalId: "reviewer",
        kind: "agent" as const,
        displayName: "Reviewer",
        agentSessionId: "private-session",
      },
    ];
    const request = {
      conversation,
      participants,
      leadParticipantId: "writer",
      admissionConditions: [{ key: "assistant.library.profile.asst_writer", expectedRevision: 1 }],
    };
    await expect(storage.provisionTeamConversation(request)).rejects.toThrow();
    expect(await storage.getTeamConversation(conversation.id)).toBeNull();
    expect(await storage.getSession("writer-session")).toBeNull();
    expect(await storage.listTeamParticipants({ conversationId: conversation.id })).toEqual([]);
    const valid = {
      ...request,
      participants: [participants[0]!, { ...participants[1]!, agentSessionId: "reviewer-session" }],
    };
    const first = await storage.provisionTeamConversation(valid);
    expect(first.leadParticipantId).toBe("writer");
    await library.save({ id: "asst_writer", expectedRevision: 1, definition, archived: true });
    expect(await storage.provisionTeamConversation(valid)).toEqual(first);
    const stale = {
      ...valid,
      conversation: { ...conversation, id: "stale-group", idempotencyKey: "stale-group" },
      participants: valid.participants.map((member) => ({
        ...member,
        id: member.id + "2",
        conversationId: "stale-group",
        agentSessionId: member.agentSessionId + "2",
      })),
      leadParticipantId: "writer2",
    };
    await expect(storage.provisionTeamConversation(stale)).rejects.toThrow(/configuration changed/);
    expect(await storage.getTeamConversation("stale-group")).toBeNull();
    expect(await storage.getSession("writer-session2")).toBeNull();
  } finally {
    await storage.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});
