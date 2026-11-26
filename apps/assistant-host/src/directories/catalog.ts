import { createHash } from "node:crypto";
import { basename } from "node:path";
import type { CoreStore } from "@wanex/storage";
import { isConversationFolder, type ConversationFolder } from "@wanex/assistant/folders";
import { inspectDirectory, sameDirectory, type DirectoryIdentity } from "./identity.js";

// Stable on-disk version-one identity. Renaming a product concept must not change
// directory IDs in admitted memory/Skill evidence or create a second registry.
export const FOLDER_CATALOG_PREFIX = "assistant.knowledge-project.";
const PREFIX = FOLDER_CATALOG_PREFIX;
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

export async function readConversationFolder(
  storage: CoreStore,
  id: string,
): Promise<ConversationFolder | null> {
  const entry = await storage.getConfigEntry(PREFIX + id);
  if (!entry) return null;
  const value = entry.value as Record<string, unknown>;
  if (
    entry.revision !== 1 ||
    !value ||
    typeof value !== "object" ||
    !isConversationFolder(value.project) ||
    value.project.id !== id ||
    value.project.displayPath !== value.path ||
    Object.keys(value).some((key) => !["path", "device", "inode", "project"].includes(key)) ||
    typeof value.path !== "string" ||
    typeof value.device !== "string" ||
    typeof value.inode !== "string" ||
    id !== "prj_" + hash([value.path, value.device, value.inode])
  )
    throw new Error("Folder identity evidence changed");
  return value.project;
}
export async function assertConversationFolder(storage: CoreStore, id: string): Promise<void> {
  const project = await readConversationFolder(storage, id);
  if (!project) throw new Error("Folder is unavailable");
  const entry = (await storage.getConfigEntry(PREFIX + id))!;
  const current = await inspectDirectory(project.displayPath);
  const value = entry.value as Record<string, unknown>;
  if (
    !sameDirectory(current, { path: String(value.path), device: String(value.device), inode: String(value.inode) })
  )
    throw new Error("Folder directory identity changed; choose it again");
}

export async function registerConversationFolder(storage: CoreStore, directory: DirectoryIdentity): Promise<ConversationFolder> {
  const id = "prj_" + hash([directory.path, directory.device, directory.inode]);
  const project = { id, name: basename(directory.path) || directory.path, displayPath: directory.path };
  const key = PREFIX + id;
  const result = await storage.compareAndApplyConfigMutations({
    conditions: [{ key, expectedRevision: null }],
    puts: [{ key, value: { path: directory.path, device: directory.device, inode: directory.inode, project } }],
    deletes: [],
  });
  const stored = await readConversationFolder(storage, id);
  if (!stored) throw new Error("Folder was not saved");
  // A concurrent insert may win; the canonical record, not the local draft, owns display metadata.
  if (result.kind !== "applied" && stored.displayPath !== directory.path) throw new Error("Folder identity changed");
  return stored;
}

export async function listConversationFolders(storage: CoreStore): Promise<readonly ConversationFolder[]> {
  const folders: ConversationFolder[] = [];
  let afterKey: string | undefined;
  for (;;) {
    const entries = await storage.listConfigEntries({ prefix: PREFIX, limit: 100, ...(afterKey === undefined ? {} : { afterKey }) });
    for (const entry of entries) {
      const folder = await readConversationFolder(storage, entry.key.slice(PREFIX.length));
      if (folder) folders.push(folder);
    }
    if (folders.length > 1000) throw new Error("Folder list exceeds its limit");
    if (entries.length < 100) return folders;
    afterKey = entries.at(-1)!.key;
  }
}
