import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, realpath, rename, rm, mkdtemp } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import type { JsonValue } from "@wanex/protocol";
import type { CoreStore } from "@wanex/storage";
import { parseSkillMarkdown, type SkillSource, type SkillSnapshot } from "@wanex/runtime/context";
import type {
  AssistantSkillSelection,
  SkillLibraryPort,
  SkillSummary,
  SkillFile,
} from "@wanex/assistant/skills";
import { assertConversationFolder, listConversationFolders } from "../directories/catalog.js";

import { readStoredAssistant } from "../assistants/store.js";
import { safeRead, readPackage, writePackage } from "./files.js";
import { readSharedSkills, type SharedPreference, SHARED_PACKAGE_LIMITS } from "./shared.js";

const INDEX = "assistant.skills.index";
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_FILES = 128;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
export const folderSkillId = (directory: string) => "skill_" + hash(`project:${directory}`);
type Personal = {
  id: string;
  name: string;
  description: string;
  directory: string;
  digest: string;
  enabled: boolean;
  revision: number;
};
type ProjectPackage = Personal & { projectId: string };
type FolderPreference = {
  id: string;
  folderId: string;
  enabled: boolean;
  revision: number;
  hash: string;
};
type Index = {
  personal: Personal[];
  projectSkills: ProjectPackage[];
  folderPreferences?: FolderPreference[];
  sharedPreferences?: SharedPreference[];
};
type Stage = {
  files: { path: string; bytes: Buffer }[];
  name: string;
  description: string;
  expiresAt: number;
  digest: string;
};
export interface SkillLibrary extends SkillLibraryPort {
  dispose(): Promise<void>;
  snapshot(): Promise<SkillSnapshot>;
  admission(selection?: AssistantSkillSelection): Promise<{
    snapshot: SkillSnapshot;
    condition: import("@wanex/protocol").SessionTurnAdmissionCondition;
    include(source: SkillSource): boolean;
  }>;
}

export function createSkillLibrary(options: {
  readonly storage: CoreStore;
  readonly directory: string;
  readonly now?: () => number;
  readonly userSkillsDirectory?: string;
  readonly selectedPaths?: (sessionId: string) => Promise<readonly string[]>;
  readonly readFolderSkills?: (
    paths?: readonly string[],
  ) => Promise<readonly { path: string; snapshot: SkillSnapshot }[]>;
}): SkillLibrary {
  const { storage } = options;
  let directory = resolve(options.directory);
  let initialized = false;
  async function ensureDirectory() {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const canonical = await realpath(directory);
    if (initialized && canonical !== directory) throw new Error("Skill library directory changed");
    directory = canonical;
    initialized = true;
  }
  const stages = new Map<string, Stage>();
  const now = options.now ?? Date.now;
  let tail: Promise<unknown> = Promise.resolve();
  let closed = false;
  const serialize = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = tail.then(operation, operation);
    tail = result.catch(() => undefined);
    return result;
  };
  async function index() {
    if (closed) throw new Error("Skill library is closed");
    const entry = await storage.getConfigEntry(INDEX);
    const value = entry?.value as unknown as Index | undefined;
    if (
      value &&
      (!Array.isArray(value.personal) ||
        !Array.isArray(value.projectSkills) ||
        value.personal.length > 256 ||
        value.projectSkills.length > 512)
    )
      throw new Error("Skill index is invalid");
    if (value) {
      if (
        Object.keys(value).some(
          (key) =>
            !["personal", "projectSkills", "folderPreferences", "sharedPreferences"].includes(key),
        )
      )
        throw new Error("Skill index is invalid");
      if (value.personal.length || value.projectSkills.length) await ensureDirectory();
      if (
        value.folderPreferences !== undefined &&
        (!Array.isArray(value.folderPreferences) ||
          value.folderPreferences.length > 2048 ||
          value.folderPreferences.some(
            (item) =>
              !item ||
              typeof item.id !== "string" ||
              !/^skill_[a-f0-9]{64}$/u.test(item.id) ||
              typeof item.folderId !== "string" ||
              !/^prj_[a-f0-9]{64}$/u.test(item.folderId) ||
              typeof item.enabled !== "boolean" ||
              !Number.isSafeInteger(item.revision) ||
              item.revision < 1 ||
              typeof item.hash !== "string" ||
              !/^[a-f0-9]{64}$/u.test(item.hash),
          ))
      )
        throw new Error("Folder Skill preferences are invalid");
      if (
        new Set(value.folderPreferences?.map((item) => item.id)).size !==
        (value.folderPreferences?.length ?? 0)
      )
        throw new Error("Duplicate Folder Skill preferences");
      const shared = value.sharedPreferences;
      if (
        shared !== undefined &&
        (!Array.isArray(shared) ||
          shared.length > 2048 ||
          shared.some(
            (item) =>
              !item ||
              typeof item.id !== "string" ||
              !/^skill_[a-f0-9]{64}$/u.test(item.id) ||
              typeof item.enabled !== "boolean" ||
              !Number.isSafeInteger(item.revision) ||
              item.revision < 1 ||
              typeof item.hash !== "string" ||
              !/^[a-f0-9]{64}$/u.test(item.hash),
          ) ||
          new Set(shared.map((item) => item.id)).size !== shared.length)
      )
        throw new Error("Shared Skill preferences are invalid");
      const seen = new Set<string>();
      for (const item of [...value.personal, ...value.projectSkills]) {
        const projectId = "projectId" in item ? item.projectId : undefined;
        if (
          !item ||
          typeof item.name !== "string" ||
          !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(item.name) ||
          item.name.length > 64 ||
          typeof item.description !== "string" ||
          item.description.length > 8192 ||
          typeof item.digest !== "string" ||
          !/^[a-f0-9]{64}$/u.test(item.digest) ||
          typeof item.enabled !== "boolean" ||
          !Number.isSafeInteger(item.revision) ||
          item.revision < 1 ||
          (projectId !== undefined &&
            (typeof projectId !== "string" || !/^prj_[a-f0-9]{64}$/u.test(projectId)))
        )
          throw new Error("Skill index record is invalid");
        const expectedId =
          "skill_" +
          hash(
            projectId === undefined ? `personal:${item.name}` : `project:${projectId}:${item.name}`,
          );
        const expectedPath = join(
          directory,
          ...(projectId === undefined ? [] : ["projects", hash(projectId)]),
          item.digest,
          item.name,
        );
        if (item.id !== expectedId || item.directory !== expectedPath || seen.has(item.id))
          throw new Error("Skill artifact identity changed");
        seen.add(item.id);
      }
    }
    return { entry, value: value ?? { personal: [], projectSkills: [] } };
  }
  async function save(current: Awaited<ReturnType<typeof index>>, value: Index) {
    const result = await storage.compareAndApplyConfigMutations({
      conditions: [{ key: INDEX, expectedRevision: current.entry?.revision ?? null }],
      puts: [{ key: INDEX, value: JSON.parse(JSON.stringify(value)) as JsonValue }],
      deletes: [],
    });
    return { kind: result.kind === "applied" ? "skill.saved" : "skill.conflict" } as const;
  }
  async function folderInventory(value: Index, paths?: readonly string[]) {
    const available = (await options.readFolderSkills?.(paths)) ?? [];
    const folders = await listConversationFolders(storage);
    const skills: SkillSummary[] = [];
    const sources: SkillSource[] = [];
    for (const entry of available) {
      const folder = folders.find((folder) => folder.displayPath === entry.path);
      if (!folder) continue;
      await assertConversationFolder(storage, folder.id);
      for (const source of entry.snapshot.sources) {
        const id = folderSkillId(source.directory);
        const preference = value.folderPreferences?.find(
          (item) => item.id === id && item.folderId === folder.id,
        );
        skills.push({
          id,
          name: source.name,
          description: source.description,
          scope: "folder",
          folderId: folder.id,
          path: source.path,
          enabled: preference?.enabled ?? true,
          revision:
            preference?.hash === source.hash
              ? preference.revision
              : Number.parseInt(source.hash.slice(0, 12), 16) + 1,
        });
        sources.push({ ...source, id });
      }
    }
    return {
      folders: folders
        .filter((folder) => available.some((entry) => entry.path === folder.displayPath))
        .map((folder) => ({ id: folder.id, name: folder.name, path: folder.displayPath })),
      skills,
      sources,
    };
  }
  async function readInventory(value: Index) {
    const folder = await folderInventory(value);
    const shared = await readSharedSkills(options.userSkillsDirectory, value.sharedPreferences);
    return {
      folders: folder.folders,
      skills: [...shared.skills, ...folder.skills],
      sources: [...shared.sources, ...folder.sources],
    };
  }
  function listing(
    value: Index,
    inventory: Awaited<ReturnType<typeof readInventory>>,
    request: { folderId?: string } = {},
  ) {
    const personal: SkillSummary[] = value.personal.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      scope: "personal",
      path: join(p.directory, "SKILL.md"),
      enabled: p.enabled,
      revision: p.revision,
    }));
    if (request.folderId && !inventory.folders.some((folder) => folder.id === request.folderId))
      throw new Error("Folder Skill source is unavailable");
    return {
      skills: request.folderId
        ? inventory.skills.filter((skill) => skill.folderId === request.folderId)
        : [...personal, ...inventory.skills],
      folders: inventory.folders,
      ...(value.projectSkills.length
        ? {
            retainedImports: value.projectSkills.map((item) => ({
              name: item.name,
              folderId: item.projectId,
              path: item.directory,
            })),
          }
        : {}),
    };
  }
  async function list(request: { folderId?: string } = {}) {
    const current = await index();
    return listing(current.value, await readInventory(current.value), request);
  }
  async function personalSnapshot(value: Index): Promise<SkillSnapshot> {
    const sources: SkillSource[] = [];
    // Former project imports remain durable recovery evidence, never silently promoted.
    const packages = value.personal.filter((p) => p.enabled);
    if (packages.length) await ensureDirectory();
    for (const p of packages) {
      if (
        !p.directory.startsWith(directory + "/") ||
        basename(dirname(p.directory)) !== p.digest ||
        basename(p.directory) !== p.name
      )
        throw new Error("Skill artifact identity changed");
      const artifactFiles = await readPackage(p.directory);
      if (
        hash(
          JSON.stringify(artifactFiles.map((f) => [f.path, hash(f.bytes.toString("base64"))])),
        ) !== p.digest
      )
        throw new Error("Skill artifact content changed");
      const skillFile = artifactFiles.find((f) => f.path === "SKILL.md");
      if (!skillFile) throw new Error("Skill artifact SKILL.md is missing");
      const content = new TextDecoder("utf-8", { fatal: true }).decode(skillFile.bytes);
      const parsed = parseSkillMarkdown({
        content,
        path: join(p.directory, "SKILL.md"),
        directoryName: p.name,
      });
      sources.push({
        id: p.id,
        scope: "global",
        name: p.name,
        description: parsed.description,
        path: join(p.directory, "SKILL.md"),
        directory: p.directory,
        order: sources.length,
        byteLength: Buffer.byteLength(content),
        hash: hash(content),
        bodyHash: hash(parsed.body),
      });
    }
    return { complete: true, sources, diagnostics: [] };
  }
  async function materialize(
    name: string,
    files: { path: string; bytes: Buffer }[],
    shared = false,
  ) {
    await ensureDirectory();
    const digest = hash(
      JSON.stringify(files.map((f) => [f.path, hash(f.bytes.toString("base64"))])),
    );
    const parent = shared ? join(directory, "shared") : directory;
    await mkdir(parent, { recursive: true, mode: 0o700 });
    const version = join(parent, digest),
      target = join(version, name);
    const verify = async () => {
      const existing = await readPackage(target, shared ? SHARED_PACKAGE_LIMITS : undefined);
      if (
        hash(JSON.stringify(existing.map((f) => [f.path, hash(f.bytes.toString("base64"))]))) !==
        digest
      )
        throw new Error("Skill artifact content changed");
    };
    try {
      await lstat(target);
      await verify();
    } catch (error) {
      if (!missing(error)) throw error;
      const temporary = await mkdtemp(join(parent, ".import-"));
      try {
        await mkdir(join(temporary, name));
        await writePackage(join(temporary, name), files);
        try {
          await rename(temporary, version);
        } catch (error) {
          if (!["EEXIST", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? ""))
            throw error;
          await verify();
        }
      } finally {
        await rm(temporary, { recursive: true, force: true });
      }
    }
    return target;
  }
  async function globalSnapshot(
    value: Index,
    selected?: ReadonlySet<string>,
  ): Promise<SkillSnapshot> {
    const personal = await personalSnapshot(value);
    const sources = personal.sources.filter((source) => !selected || selected.has(source.id));
    const names = new Set(sources.map((source) => source.name));
    const shared = await readSharedSkills(options.userSkillsDirectory, value.sharedPreferences);
    for (const source of shared.sources) {
      if (
        !shared.skills.find((row) => row.id === source.id)!.enabled ||
        (selected && !selected.has(source.id)) ||
        names.has(source.name)
      )
        continue;
      const files = await readPackage(source.directory, SHARED_PACKAGE_LIMITS);
      const instructions = files.find((file) => file.path === "SKILL.md");
      if (!instructions || hash(instructions.bytes.toString("utf8")) !== source.hash)
        throw new Error("Shared Skill changed before admission");
      const frozen = await materialize(source.name, files, true);
      sources.push({
        ...source,
        directory: frozen,
        path: join(frozen, "SKILL.md"),
        order: sources.length,
      });
      names.add(source.name);
    }
    return { complete: true, sources, diagnostics: personal.diagnostics };
  }
  return {
    async dispose() {
      closed = true;
      await tail;
      stages.clear();
    },
    list,
    async composer({ assistantId, sessionId }) {
      const profile = assistantId === null ? null : await readStoredAssistant(storage, assistantId);
      if (assistantId !== null && (!profile || profile.archived)) return { skills: [] };
      const selected =
        profile?.skills?.mode === "selected" ? new Set(profile.skills.ids) : undefined;
      const current = await index();
      const paths =
        sessionId && profile?.toolPreferences?.workspaceRead !== false
          ? ((await options.selectedPaths?.(sessionId)) ?? [])
          : [];
      const shared = await readSharedSkills(
        options.userSkillsDirectory,
        current.value.sharedPreferences,
      );
      const folder = paths.length
        ? await folderInventory(current.value, paths)
        : { folders: [], skills: [], sources: [] };
      const inventory = {
        folders: folder.folders,
        skills: [...shared.skills, ...folder.skills],
        sources: [...shared.sources, ...folder.sources],
      };
      const folders = new Map(
        folder.folders.filter((f) => paths.includes(f.path)).map((f) => [f.id, f.name]),
      );
      const names = new Set<string>();
      const skills = [];
      for (const row of listing(current.value, inventory).skills) {
        if (!row.enabled || (selected && !selected.has(row.id))) continue;
        if (row.folderId ? !folders.has(row.folderId) : names.has(row.name)) continue;
        if (!row.folderId) names.add(row.name);
        const source = inventory.sources.find((s) => s.id === row.id);
        skills.push({
          id: row.id,
          name: row.name,
          description: row.description,
          hash: source?.hash ?? hash(await safeRead(row.path)),
          ...(row.folderId ? { source: folders.get(row.folderId)! } : {}),
        });
      }
      return { skills };
    },
    async detail(request) {
      const current = await index();
      const inventory = await readInventory(current.value);
      const row = listing(current.value, inventory, request).skills.find(
        (s) => s.id === request.id,
      );
      if (!row) throw new Error("Skill is unavailable");
      const instructions = await safeRead(row.path);
      const files = (
        await readPackage(
          dirname(row.path),
          row.scope === "shared" ? SHARED_PACKAGE_LIMITS : undefined,
        )
      ).map((f) => f.path);
      const source = inventory.sources.find((source) => source.id === row.id);
      if (source !== undefined && hash(instructions) !== source.hash)
        throw new Error("Folder Skill changed while reading");
      if (row.scope === "folder") {
        // Recheck only the target folder grant so bytes read under revoked folder authorization are never published.
        const targetFolder = inventory.folders.find((folder) => folder.id === row.folderId);
        const latest = await index();
        const latestFolder = await folderInventory(
          latest.value,
          targetFolder ? [targetFolder.path] : undefined,
        );
        const next = latestFolder.skills.find(
          (s) => s.id === row.id && s.folderId === row.folderId,
        );
        if (
          closed ||
          JSON.stringify(next) !== JSON.stringify(row) ||
          (source !== undefined &&
            latestFolder.sources.find((s) => s.id === row.id)?.hash !== source.hash)
        )
          throw new Error("Skill changed while reading");
      } else if (closed) {
        throw new Error("Skill changed while reading");
      }
      return { ...row, instructions, files };
    },
    async preview(request) {
      if (closed) throw new Error("Skill library is closed");
      for (const [token, stage] of stages) if (stage.expiresAt <= now()) stages.delete(token);
      if (stages.size >= 8) throw new Error("Too many pending imports");
      const files = validateFiles(request.files);
      const content = new TextDecoder("utf-8", { fatal: true }).decode(
        files.find((f) => f.path === "SKILL.md")!.bytes,
      );
      const match = /^name:\s*['"]?([a-z0-9-]+)['"]?\s*$/mu.exec(content);
      const parsed = parseSkillMarkdown({
        content,
        path: "SKILL.md",
        directoryName: match?.[1] ?? "",
      });
      const digest = hash(
        JSON.stringify(files.map((f) => [f.path, hash(f.bytes.toString("base64"))])),
      );
      const token = randomUUID();
      stages.set(token, {
        files,
        name: parsed.name,
        description: parsed.description,
        digest,
        expiresAt: now() + 10 * 60_000,
      });
      return {
        token,
        name: parsed.name,
        description: parsed.description,
        instructions: content,
        files: files.map((f) => f.path),
        byteLength: files.reduce((n, f) => n + f.bytes.length, 0),
      };
    },
    import: (request) =>
      serialize(async () => {
        const stage = stages.get(request.token);
        if (!stage || stage.expiresAt <= now()) throw new Error("Import preview expired");
        const current = await index();
        const id = "skill_" + hash(`personal:${stage.name}`);
        const previous = current.value.personal.find((p) => p.id === id);
        if ((previous?.revision ?? null) !== request.expectedRevision)
          return { kind: "skill.conflict" };
        if (!previous && current.value.personal.length >= 256)
          throw new Error("Skill library limit exceeded");
        const target = await materialize(stage.name, stage.files);
        const record: Personal = {
          id,
          name: stage.name,
          description: stage.description,
          directory: target,
          digest: stage.digest,
          enabled: previous?.enabled ?? true,
          revision: (current.entry?.revision ?? 0) + 1,
        };
        const result = await save(current, {
          ...current.value,
          personal: [...current.value.personal.filter((p) => p.id !== id), record],
        });
        if (result.kind === "skill.saved") stages.delete(request.token);
        return result;
      }),
    setEnabled: (request) =>
      serialize(async () => {
        const current = await index();
        const inventory = await readInventory(current.value);
        const row = listing(current.value, inventory, request).skills.find(
          (s) => s.id === request.id,
        );
        if (!row) throw new Error("Skill is unavailable");
        if (row.revision !== request.expectedRevision) return { kind: "skill.conflict" };
        if (row.scope === "shared") {
          const source = inventory.sources.find((source) => source.id === row.id)!;
          const preference: SharedPreference = {
            id: row.id,
            enabled: request.enabled,
            revision: row.revision + 1,
            hash: source.hash,
          };
          return save(current, {
            ...current.value,
            sharedPreferences: [
              ...(current.value.sharedPreferences ?? []).filter((item) => item.id !== row.id),
              preference,
            ],
          });
        }
        if (row.scope === "folder") {
          const source = inventory.sources.find((source) => source.id === row.id);
          if (!source) throw new Error("Folder Skill changed");
          const preference: FolderPreference = {
            id: row.id,
            folderId: row.folderId!,
            enabled: request.enabled,
            revision: row.revision + 1,
            hash: source.hash,
          };
          return save(current, {
            ...current.value,
            folderPreferences: [
              ...(current.value.folderPreferences ?? []).filter((item) => item.id !== row.id),
              preference,
            ],
          });
        }
        return save(current, {
          ...current.value,
          personal: current.value.personal.map((p) =>
            p.id === row.id
              ? { ...p, enabled: request.enabled, revision: (current.entry?.revision ?? 0) + 1 }
              : p,
          ),
        });
      }),
    remove: (request) =>
      serialize(async () => {
        const current = await index();
        if (request.folderId !== undefined) throw new Error("Folder Skills are read-only");
        const row = current.value.personal.find((p) => p.id === request.id);
        if (!row) throw new Error("Imported Skill is unavailable");
        if (row.revision !== request.expectedRevision) return { kind: "skill.conflict" };
        // Immutable versions are retained for admitted/recovered work. Original imports are never deleted.
        return save(current, {
          ...current.value,
          personal: current.value.personal.filter((p) => p.id !== row.id),
        });
      }),
    snapshot: () => serialize(async () => globalSnapshot((await index()).value)),
    admission: (selection) =>
      serialize(async () => {
        const current = await index();
        // Folder sources are read by the same bounded workspace discovery at admission.
        // Linking group knowledge never grants file reads.
        const selected = selection?.mode === "selected" ? new Set(selection.ids) : undefined;
        const snapshot = await globalSnapshot(current.value, selected);
        return {
          snapshot: {
            ...snapshot,
            sources: snapshot.sources.filter((s) => !selected || selected.has(s.id)),
          },
          condition: {
            key: INDEX,
            expectedRevision: current.entry?.revision ?? null,
            expectedValueDigest: current.entry === null ? null : configDigest(current.entry.value),
          },
          include: (source) =>
            (!selected || selected.has(source.id)) &&
            !current.value.folderPreferences?.some(
              (item) => item.id === source.id && !item.enabled,
            ),
        };
      }),
  };
}
function missing(error: unknown) {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}
function validateFiles(input: readonly SkillFile[]) {
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_FILES)
    throw new Error("Invalid Skill files");
  let size = 0;
  const seen = new Set<string>();
  const files = input
    .map((file) => {
      if (
        !file ||
        typeof file.path !== "string" ||
        file.path.length > 512 ||
        file.path.split("/").length > 9 ||
        file.path
          .split("/")
          .some((p: string) => !p || p === "." || p === ".." || p.startsWith(".")) ||
        /[\\\u0000-\u001f\u007f:]/u.test(file.path) ||
        seen.has(file.path.toLowerCase())
      )
        throw new Error("Unsafe or duplicate Skill path");
      seen.add(file.path.toLowerCase());
      if (
        typeof file.content !== "string" ||
        file.content.length > MAX_BYTES * 1.4 ||
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(file.content)
      )
        throw new Error("Invalid Skill content");
      const bytes = Buffer.from(file.content, "base64");
      if (bytes.toString("base64") !== file.content || (size += bytes.length) > MAX_BYTES)
        throw new Error("Skill exceeds 2 MiB");
      if (file.path === "SKILL.md" && bytes.length > 65_536)
        throw new Error("SKILL.md exceeds 64 KiB");
      return { path: file.path, bytes };
    })
    .sort((a, b) => a.path.localeCompare(b.path));
  if (
    files.some((file) =>
      files.some(
        (other) =>
          file.path !== other.path &&
          other.path.toLowerCase().startsWith(file.path.toLowerCase() + "/"),
      ),
    )
  )
    throw new Error("Skill file conflicts with a directory");
  if (!files.some((f) => f.path === "SKILL.md")) throw new Error("SKILL.md is required");
  return files;
}
function configDigest(value: unknown): string {
  const canonical = (item: unknown): string =>
    Array.isArray(item)
      ? `[${item.map(canonical).join(",")}]`
      : item !== null && typeof item === "object"
        ? `{${Object.entries(item as Record<string, unknown>)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
            .join(",")}}`
        : JSON.stringify(item);
  return hash(canonical(value));
}
