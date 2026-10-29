import { createHash } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import { basename } from "node:path";
import type { CoreStore } from "@wanex/storage";
import type { TeamStore } from "@wanex/storage/team";
import {
  isKnowledgeProject,
  parseReadProjects,
  parseLinkProject,
  type KnowledgeProject,
  type ProjectsPort,
} from "@wanex/assistant/projects";
const PREFIX = "assistant.knowledge-project.";
const LINKS = "assistant.project-link.";
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
async function identity(path: string) {
  const canonical = await realpath(path);
  const value = await stat(canonical, { bigint: true });
  if (!value.isDirectory() || canonical.length > 4096 || /[\u0000-\u001f\u007f]/u.test(canonical))
    throw new Error("Project directory is unavailable");
  return { path: canonical, device: String(value.dev), inode: String(value.ino) };
}
async function ownGroup(teams: TeamStore, id: string) {
  if ((await teams.getTeamConversation(id))?.principalId !== "assistant-host-team")
    throw new Error("Project group is unavailable");
}
export async function readKnowledgeProject(
  storage: CoreStore,
  id: string,
): Promise<KnowledgeProject | null> {
  const entry = await storage.getConfigEntry(PREFIX + id);
  if (!entry) return null;
  const value = entry.value as Record<string, unknown>;
  if (
    entry.revision !== 1 ||
    !value ||
    typeof value !== "object" ||
    !isKnowledgeProject(value.project) ||
    value.project.id !== id ||
    value.project.displayPath !== value.path ||
    Object.keys(value).some((key) => !["path", "device", "inode", "project"].includes(key)) ||
    typeof value.path !== "string" ||
    typeof value.device !== "string" ||
    typeof value.inode !== "string" ||
    id !== "prj_" + hash([value.path, value.device, value.inode])
  )
    throw new Error("Project identity evidence changed");
  return value.project;
}
export async function assertKnowledgeProject(storage: CoreStore, id: string): Promise<void> {
  const project = await readKnowledgeProject(storage, id);
  if (!project) throw new Error("Project is unavailable");
  const entry = (await storage.getConfigEntry(PREFIX + id))!;
  const current = await identity(project.displayPath);
  const value = entry.value as Record<string, unknown>;
  if (
    current.path !== value.path ||
    current.device !== value.device ||
    current.inode !== value.inode
  )
    throw new Error("Project directory identity changed; choose it again");
}
export async function readProjectLink(
  storage: CoreStore,
  teams: TeamStore,
  conversationId: string,
) {
  await ownGroup(teams, conversationId);
  const key = LINKS + conversationId;
  const entry = await storage.getConfigEntry(key);
  if (!entry) return { revision: null, project: null } as const;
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
      : await readKnowledgeProject(storage, value.projectId as string);
  if (value.projectId !== null && !project) throw new Error("Linked project is unavailable");
  return { revision: entry.revision, project };
}
export function createStoredProjects(
  storage: CoreStore,
  teams: TeamStore,
  selectDirectory?: () => Promise<string | undefined>,
): ProjectsPort {
  return {
    async read(input) {
      const request = parseReadProjects(input);
      await ownGroup(teams, request.conversationId);
      const projects: KnowledgeProject[] = [];
      let afterKey: string | undefined;
      for (;;) {
        const entries = await storage.listConfigEntries({
          prefix: PREFIX,
          limit: 100,
          ...(afterKey === undefined ? {} : { afterKey }),
        });
        for (const entry of entries) {
          const project = await readKnowledgeProject(storage, entry.key.slice(PREFIX.length));
          if (project) projects.push(project);
        }
        if (entries.length < 100) break;
        if (projects.length > 1000) throw new Error("Project list exceeds its limit");
        afterKey = entries.at(-1)!.key;
      }
      return {
        kind: "assistant.projects",
        canPick: selectDirectory !== undefined,
        projects,
        link: await readProjectLink(storage, teams, request.conversationId),
      };
    },
    async pick() {
      if (!selectDirectory) throw new Error("This Host cannot open a directory picker");
      const path = await selectDirectory();
      if (path === undefined) return { kind: "assistant.project-picked", project: null };
      const directory = await identity(path);
      const id = "prj_" + hash([directory.path, directory.device, directory.inode]);
      const project = {
        id,
        name: basename(directory.path) || directory.path,
        displayPath: directory.path,
      };
      const key = PREFIX + id;
      await storage.compareAndApplyConfigMutations({
        conditions: [{ key, expectedRevision: null }],
        puts: [{ key, value: { ...directory, project } }],
        deletes: [],
      });
      const stored = await readKnowledgeProject(storage, id);
      if (!stored) throw new Error("Project was not saved");
      return { kind: "assistant.project-picked", project: stored };
    },
    async link(input) {
      const request = parseLinkProject(input);
      await ownGroup(teams, request.conversationId);
      if (request.projectId !== null) await assertKnowledgeProject(storage, request.projectId);
      const key = LINKS + request.conversationId;
      const result = await storage.compareAndApplyConfigMutations({
        conditions: [{ key, expectedRevision: request.expectedRevision }],
        puts: [{ key, value: { projectId: request.projectId } }],
        deletes: [],
      });
      return {
        kind:
          result.kind === "applied"
            ? "assistant.project-linked"
            : "assistant.project-link-conflict",
        link: await readProjectLink(storage, teams, request.conversationId),
      };
    },
  };
}
