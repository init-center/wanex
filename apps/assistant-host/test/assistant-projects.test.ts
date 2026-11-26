import { mkdir, mkdtemp, rename, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { createStorageTestStore } from "@wanex/storage/testing";
import { createStoredGroupFolders } from "../src/assistants/group-folders.js";
import { assertConversationFolder } from "../src/directories/catalog.js";
import { createStoredAssistantLibrary } from "../src/assistants/store.js";
import { createStoredAssistantMemory, recallMemories } from "../src/assistants/memory.js";
import { prepareMemoryContext, readMemoryContext } from "../src/assistants/memory-context.js";
import { createWorkspaceFolderPort } from "../src/workspace/folders.js";
import { createWorkspaceAccessStore } from "../src/workspace/access.js";

it("binds directory knowledge explicitly, preserves scope through restart, revokes the next request and never grants file authority", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wanex-project-"));
  const directory = join(dir, "project"),
    alias = join(dir, "alias");
  await mkdir(directory);
  await symlink(directory, alias);
  const options = {
    kind: "local-system-service" as const,
    mode: "persistent" as const,
    storeDir: join(dir, "store"),
    serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service"),
  };
  let storage = createStorageTestStore(options),
    chosen: string | undefined = directory;
  try {
    let projects = createStoredGroupFolders(storage, storage, async () => chosen);
    const picked = await projects.pick();
    if (!picked.folder) throw new Error("Missing selected project");
    const project = picked.folder;
    chosen = alias;
    expect(await projects.pick()).toEqual(picked);
    chosen = undefined;
    expect(await projects.pick()).toEqual({ kind: "assistant.group-folder-picked", folder: null });
    expect(await storage.listSessions({})).toEqual([]);
    const accessStore = createWorkspaceAccessStore(storage, { hostId: "shared-folder-test" });
    const folderPort = createWorkspaceFolderPort({ storage, accessStore, selectDirectory: async () => directory });
    await folderPort.grantFolder({ sessionId: "private-conversation", access: "read", idempotencyKey: "user-folder" });
    await createStoredAssistantLibrary(storage).save({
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
    for (const id of ["first", "second", "foreign"]) {
      await storage.putTeamConversation({
        id,
        principalId: id === "foreign" ? "someone-else" : "assistant-host-team",
        mode: "peer",
      });
      await storage.putTeamParticipant({
        id: `user-${id}`,
        conversationId: id,
        principalId: "user",
        kind: "user",
      });
    }
    const memory = createStoredAssistantMemory(storage, storage),
      scope = { kind: "folder" as const, id: project.id };
    await memory.save({
      scope,
      id: "mem_project",
      expectedRevision: null,
      text: "project-only-781",
      state: "saved",
    });
    expect(await recallMemories(storage, storage, "asst_worker", "first", "project shared")).toEqual([]);
    await expect(
      projects.link({ conversationId: "foreign", folderId: project.id, expectedRevision: null }),
    ).rejects.toThrow(/unavailable/);
    expect(
      await projects.link({
        conversationId: "first",
        folderId: project.id,
        expectedRevision: null,
      }),
    ).toMatchObject({ kind: "assistant.group-folder-linked", link: { revision: 1, folder: project } });
    expect((await projects.read({ conversationId: "first" })).folders).toEqual([project]);
    expect(await accessStore.listGrants({ sessionId: "first", state: "active" })).toEqual([]);
    expect((await accessStore.listGrants({ sessionId: "private-conversation", state: "active" })).map(grant => grant.effects)).toEqual([["read"]]);
    expect(
      await projects.link({ conversationId: "first", folderId: null, expectedRevision: null }),
    ).toMatchObject({ kind: "assistant.group-folder-link-conflict" });
    expect(
      (await recallMemories(storage, storage, "asst_worker", "first", "project shared")).map((record) => record.text),
    ).toEqual(["project-only-781"]);
    expect(await recallMemories(storage, storage, "asst_worker", "second", "project shared")).toEqual([]);
    await storage.admitTeamMessage({
      id: "source-first",
      conversationId: "first",
      authorParticipantId: "user-first",
      targets: [{ kind: "all" }],
      content: [{ type: "text", id: "part-first", text: "A deliberately shared project fact." }],
      idempotencyKey: "first-source",
    });
    await memory.save({
      scope,
      id: "mem_shared",
      expectedRevision: null,
      text: "Explicitly shared",
      state: "saved",
      sourceMessageId: "source-first",
    });
    await storage.admitTeamMessage({
      id: "source-second",
      conversationId: "second",
      authorParticipantId: "user-second",
      targets: [{ kind: "all" }],
      content: [{ type: "text", id: "part-second", text: "Private to the unlinked group" }],
      idempotencyKey: "second-source",
    });
    await expect(
      memory.save({
        scope,
        id: "mem_cross",
        expectedRevision: null,
        text: "Should not share",
        state: "saved",
        sourceMessageId: "source-second",
      }),
    ).rejects.toThrow(/outside/);
    const member = await storage.provisionTeamParticipant({
      id: "member",
      conversationId: "first",
      principalId: "assistant",
      kind: "agent",
      agentSessionId: "member-session",
    });
    await prepareMemoryContext(storage, storage, member, "asst_worker", "turn", "source-first");
    const frozen = await readMemoryContext(storage, storage, member, "asst_worker", "turn");
    await frozen.verify();
    expect(frozen.records.some((record) => record.scope.kind === "folder")).toBe(true);
    await projects.link({ conversationId: "first", folderId: null, expectedRevision: 1 });
    await expect(frozen.verify()).rejects.toThrow(/access changed/);
    expect(await recallMemories(storage, storage, "asst_worker", "first", "project shared")).toEqual([]);
    await projects.link({
      conversationId: "second",
      folderId: project.id,
      expectedRevision: null,
    });
    await storage.dispose();
    storage = createStorageTestStore(options);
    projects = createStoredGroupFolders(storage, storage);
    expect((await projects.read({ conversationId: "second" })).link.folder).toEqual(project);
    expect(
      (await recallMemories(storage, storage, "asst_worker", "second", "project shared")).map((record) => record.id),
    ).toContain("mem_project");
    await rename(directory, join(dir, "moved"));
    await mkdir(directory);
    await expect(assertConversationFolder(storage, project.id)).rejects.toThrow(/identity changed/);
    await expect(recallMemories(storage, storage, "asst_worker", "second", "project shared")).rejects.toThrow(
      /identity changed/,
    );
  } finally {
    await storage.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});
