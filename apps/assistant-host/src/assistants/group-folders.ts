import { readConversationFolder, assertConversationFolder, registerConversationFolder, listConversationFolders } from "../directories/catalog.js";
import { inspectDirectory } from "../directories/identity.js";
import type { CoreStore } from "@wanex/storage";
import type { TeamStore } from "@wanex/storage/team";
import {
  parseReadGroupFolders,
  parseLinkGroupFolder,
  type GroupFoldersPort,
} from "@wanex/assistant/group-folders";
const LINKS = "assistant.project-link.";
async function ownGroup(teams: TeamStore, id: string) {
  if ((await teams.getTeamConversation(id))?.principalId !== "assistant-host-team")
    throw new Error("Project group is unavailable");
}
export async function readGroupFolderLink(
  storage: CoreStore,
  teams: TeamStore,
  conversationId: string,
) {
  await ownGroup(teams, conversationId);
  const key = LINKS + conversationId;
  const entry = await storage.getConfigEntry(key);
  if (!entry) return { revision: null, folder: null } as const;
  const value = entry.value as Record<string, unknown>;
  if (
    !value ||
    typeof value !== "object" ||
    Object.keys(value).length !== 1 ||
    (value.projectId !== null && typeof value.projectId !== "string")
  )
    throw new Error("Project link evidence changed");
  const project =
    value.projectId === null
      ? null
      : await readConversationFolder(storage, value.projectId as string);
  if (value.projectId !== null && !project) throw new Error("Linked project is unavailable");
  return { revision: entry.revision, folder: project };
}
export function createStoredGroupFolders(
  storage: CoreStore,
  teams: TeamStore,
  selectDirectory?: () => Promise<string | undefined>,
): GroupFoldersPort {
  return {
    async read(input) {
      const request = parseReadGroupFolders(input);
      await ownGroup(teams, request.conversationId);
      const folders = await listConversationFolders(storage);
      return {
        kind: "assistant.group-folders",
        canPick: selectDirectory !== undefined,
        folders,
        link: await readGroupFolderLink(storage, teams, request.conversationId),
      };
    },
    async pick() {
      if (!selectDirectory) throw new Error("This Host cannot open a directory picker");
      const path = await selectDirectory();
      if (path === undefined) return { kind: "assistant.group-folder-picked", folder: null };
      const directory = await inspectDirectory(path);
      const stored = await registerConversationFolder(storage, directory);
      return { kind: "assistant.group-folder-picked", folder: stored };
    },
    async link(input) {
      const request = parseLinkGroupFolder(input);
      await ownGroup(teams, request.conversationId);
      if (request.folderId !== null) await assertConversationFolder(storage, request.folderId);
      const key = LINKS + request.conversationId;
      const result = await storage.compareAndApplyConfigMutations({
        conditions: [{ key, expectedRevision: request.expectedRevision }],
        puts: [{ key, value: { projectId: request.folderId } }],
        deletes: [],
      });
      return {
        kind:
          result.kind === "applied"
            ? "assistant.group-folder-linked"
            : "assistant.group-folder-link-conflict",
        link: await readGroupFolderLink(storage, teams, request.conversationId),
      };
    },
  };
}
