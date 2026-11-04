import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, realpath, rename, rm, mkdtemp } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import type { JsonValue } from "@wanex/protocol";
import type { CoreStore } from "@wanex/storage";
import { parseSkillMarkdown, type SkillSource, type SkillSnapshot } from "@wanex/runtime/context";
import type { AssistantSkillSelection, SkillLibraryPort, SkillSummary, SkillFile } from "@wanex/assistant/skills";
import { assertKnowledgeProject, readKnowledgeProject } from "../assistants/projects.js";

const INDEX = "assistant.skills.index";
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_FILES = 128;
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
export const projectSkillId = (directory: string) => "skill_" + hash(`project:${directory}`);
type Personal = { id: string; name: string; description: string; directory: string; digest: string; enabled: boolean; revision: number };
type ProjectPackage = Personal & { projectId: string };
type Index = { personal: Personal[]; projectSkills: ProjectPackage[] };
type Stage = { files: { path: string; bytes: Buffer }[]; name: string; description: string; expiresAt: number; digest: string };
export interface SkillLibrary extends SkillLibraryPort {
  dispose(): Promise<void>;
  snapshot(): Promise<SkillSnapshot>;
  admission(selection?: AssistantSkillSelection, projectId?: string, projectPaths?: readonly string[]): Promise<{
    snapshot: SkillSnapshot;
    condition: import("@wanex/protocol").SessionTurnAdmissionCondition;
    include(source: SkillSource): boolean;
  }>;
}

export function createSkillLibrary(options: { readonly storage: CoreStore; readonly directory: string; readonly now?: () => number }): SkillLibrary {
  const { storage } = options;
  let directory = resolve(options.directory);
  let initialized = false;
  async function ensureDirectory() {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const canonical = await realpath(directory);
    if (initialized && canonical !== directory) throw new Error("Skill library directory changed");
    directory = canonical; initialized = true;
  }
  const stages = new Map<string, Stage>();
  const now = options.now ?? Date.now;
  let tail: Promise<unknown> = Promise.resolve();
  let closed = false;
  const serialize = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = tail.then(operation, operation); tail = result.catch(() => undefined); return result;
  };
  async function index() {
    if (closed) throw new Error("Skill library is closed");
    const entry = await storage.getConfigEntry(INDEX);
    const value = entry?.value as unknown as Index | undefined;
    if (value && (!Array.isArray(value.personal) || !Array.isArray(value.projectSkills) || value.personal.length > 256 || value.projectSkills.length > 512)) throw new Error("Skill index is invalid");
    if (value) {
      if (Object.keys(value).some(key => !["personal", "projectSkills"].includes(key))) throw new Error("Skill index is invalid");
      if (value.personal.length || value.projectSkills.length) await ensureDirectory();
      const seen = new Set<string>();
      for (const item of [...value.personal, ...value.projectSkills]) {
        const projectId = "projectId" in item ? item.projectId : undefined;
        if (!item || typeof item.name !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(item.name) || item.name.length > 64 || typeof item.description !== "string" || item.description.length > 8192 || typeof item.digest !== "string" || !/^[a-f0-9]{64}$/u.test(item.digest) || typeof item.enabled !== "boolean" || !Number.isSafeInteger(item.revision) || item.revision < 1 || (projectId !== undefined && (typeof projectId !== "string" || !/^prj_[a-f0-9]{64}$/u.test(projectId)))) throw new Error("Skill index record is invalid");
        const expectedId = "skill_" + hash(projectId === undefined ? `personal:${item.name}` : `project:${projectId}:${item.name}`);
        const expectedPath = join(directory, ...(projectId === undefined ? [] : ["projects", hash(projectId)]), item.digest, item.name);
        if (item.id !== expectedId || item.directory !== expectedPath || seen.has(item.id)) throw new Error("Skill artifact identity changed");
        seen.add(item.id);
      }
    }
    return { entry, value: value ?? { personal: [], projectSkills: [] } };
  }
  async function save(current: Awaited<ReturnType<typeof index>>, value: Index) {
    const result = await storage.compareAndApplyConfigMutations({ conditions: [{ key: INDEX, expectedRevision: current.entry?.revision ?? null }], puts: [{ key: INDEX, value: JSON.parse(JSON.stringify(value)) as JsonValue }], deletes: [] });
    return { kind: result.kind === "applied" ? "skill.saved" : "skill.conflict" } as const;
  }
  async function projects() {
    const projects: { id: string; name: string; path: string }[] = [];
    let afterKey: string | undefined;
    for (;;) {
      const entries = await storage.listConfigEntries({ prefix: "assistant.knowledge-project.", limit: 100, ...(afterKey === undefined ? {} : { afterKey }) });
      for (const entry of entries) {
        const project = await readKnowledgeProject(storage, entry.key.slice("assistant.knowledge-project.".length));
        if (!project) throw new Error("Project is unavailable");
        projects.push({ id: project.id, name: project.name, path: project.displayPath });
      }
      if (projects.length > 1000) throw new Error("Project list exceeds limit");
      if (entries.length < 100) return projects;
      afterKey = entries.at(-1)!.key;
    }
  }

  async function list(request: { projectId?: string } = {}) {
    const current = await index();
    const skills: SkillSummary[] = current.value.personal.map(p => ({ id: p.id, name: p.name, description: p.description, scope: "personal", path: join(p.directory, "SKILL.md"), enabled: p.enabled, revision: p.revision }));
    if (request.projectId) {
      await assertKnowledgeProject(storage, request.projectId);
      for (const packageRecord of current.value.projectSkills.filter(item => item.projectId === request.projectId)) {
        skills.push({ id: packageRecord.id, name: packageRecord.name, description: packageRecord.description, scope: "project", projectId: request.projectId, path: join(packageRecord.directory, "SKILL.md"), enabled: packageRecord.enabled, revision: packageRecord.revision });
      }
    }
    return { skills, projects: await projects() };
  }
  async function personalSnapshot(value: Index, projectIds: readonly string[] = []): Promise<SkillSnapshot> {
    const sources: SkillSource[] = [];
    const packages = [...value.personal.filter(p => p.enabled), ...value.projectSkills.filter(p => p.enabled && projectIds.includes(p.projectId))];
    if (packages.length) await ensureDirectory();
    for (const p of packages) {
      if (!p.directory.startsWith(directory + "/") || basename(dirname(p.directory)) !== p.digest || basename(p.directory) !== p.name) throw new Error("Skill artifact identity changed");
      const artifactFiles = await readPackage(p.directory);
      if (hash(JSON.stringify(artifactFiles.map(f => [f.path, hash(f.bytes.toString("base64"))]))) !== p.digest) throw new Error("Skill artifact content changed");
      const content = await safeRead(join(p.directory, "SKILL.md"));
      const parsed = parseSkillMarkdown({ content, path: join(p.directory, "SKILL.md"), directoryName: p.name });
      sources.push({ id: p.id, scope: "global", name: p.name, description: parsed.description, path: join(p.directory, "SKILL.md"), directory: p.directory, order: sources.length, byteLength: Buffer.byteLength(content), hash: hash(content), bodyHash: hash(parsed.body) });
    }
    return { complete: true, sources, diagnostics: [] };
  }
  return {
    async dispose() { closed = true; await tail; stages.clear(); },
    list,
    async detail(request) {
      const row = (await list(request)).skills.find(s => s.id === request.id);
      if (!row) throw new Error("Skill is unavailable");
      return { ...row, instructions: await safeRead(row.path), files: (await readPackage(dirname(row.path))).map(f => f.path) };
    },
    async preview(request) {
      if (closed) throw new Error("Skill library is closed");
      for (const [token, stage] of stages) if (stage.expiresAt <= now()) stages.delete(token);
      if (stages.size >= 8) throw new Error("Too many pending imports");
      const files = validateFiles(request.files);
      const content = new TextDecoder("utf-8", { fatal: true }).decode(files.find(f => f.path === "SKILL.md")!.bytes);
      const match = /^name:\s*['"]?([a-z0-9-]+)['"]?\s*$/mu.exec(content);
      const parsed = parseSkillMarkdown({ content, path: "SKILL.md", directoryName: match?.[1] ?? "" });
      const digest = hash(JSON.stringify(files.map(f => [f.path, hash(f.bytes.toString("base64"))])));
      const token = randomUUID();
      stages.set(token, { files, name: parsed.name, description: parsed.description, digest, expiresAt: now() + 10 * 60_000 });
      return { token, name: parsed.name, description: parsed.description, instructions: content, files: files.map(f => f.path), byteLength: files.reduce((n, f) => n + f.bytes.length, 0) };
    },
    import: request => serialize(async () => {
      const stage = stages.get(request.token);
      if (!stage || stage.expiresAt <= now()) throw new Error("Import preview expired");
      const current = await index();
      if (request.projectId) {
        await assertKnowledgeProject(storage, request.projectId);
        const previous = current.value.projectSkills.find(p => p.projectId === request.projectId && p.name === stage.name);
        if ((previous?.revision ?? null) !== request.expectedRevision) return { kind: "skill.conflict" };
        if (!previous && current.value.projectSkills.length >= 512) throw new Error("Project Skill limit exceeded");
        await ensureDirectory();
        const projectRoot = join(directory, "projects", hash(request.projectId));
        const version = join(projectRoot, stage.digest), target = join(version, stage.name);
        await mkdir(projectRoot, { recursive: true, mode: 0o700 });
        if (await realpath(projectRoot) !== projectRoot) throw new Error("Unsafe Skill library directory");
        try {
          await lstat(target);
          const existing = await readPackage(target);
          if (JSON.stringify(existing.map(f => [f.path, hash(f.bytes.toString("base64"))])) !== JSON.stringify(stage.files.map(f => [f.path, hash(f.bytes.toString("base64"))]))) throw new Error("Skill artifact content changed");
        } catch (e) {
          if (!missing(e)) throw e;
          const temporary = await mkdtemp(join(projectRoot, ".import-"));
          try { await mkdir(join(temporary, stage.name)); await writePackage(join(temporary, stage.name), stage.files); await rename(temporary, version); }
          finally { await rm(temporary, { recursive: true, force: true }); }
        }
        const record: ProjectPackage = { id: "skill_" + hash(`project:${request.projectId}:${stage.name}`), projectId: request.projectId, name: stage.name, description: stage.description, directory: target, digest: stage.digest, enabled: previous?.enabled ?? true, revision: (current.entry?.revision ?? 0) + 1 };
        const result = await save(current, { ...current.value, projectSkills: [...current.value.projectSkills.filter(p => !(p.projectId === request.projectId && p.name === stage.name)), record] });
        if (result.kind === "skill.saved") stages.delete(request.token);
        return result;
      }
      const id = "skill_" + hash(`personal:${stage.name}`);
      const previous = current.value.personal.find(p => p.id === id);
      if ((previous?.revision ?? null) !== request.expectedRevision) return { kind: "skill.conflict" };
      if (!previous && current.value.personal.length >= 256) throw new Error("Skill library limit exceeded");
      await ensureDirectory();
      const version = join(directory, stage.digest);
      const target = join(version, stage.name);
      try {
        await lstat(target);
        const existing = await readPackage(target);
        if (JSON.stringify(existing.map(f => [f.path, hash(f.bytes.toString("base64"))])) !== JSON.stringify(stage.files.map(f => [f.path, hash(f.bytes.toString("base64"))]))) throw new Error("Skill artifact content changed");
      } catch (e) {
        if (!missing(e)) throw e;
        const temporary = await mkdtemp(join(directory, ".import-"));
        try {
          await mkdir(join(temporary, stage.name));
          await writePackage(join(temporary, stage.name), stage.files);
          await rename(temporary, version);
        } finally { await rm(temporary, { recursive: true, force: true }); }
      }
      const record: Personal = { id, name: stage.name, description: stage.description, directory: target, digest: stage.digest, enabled: previous?.enabled ?? true, revision: (current.entry?.revision ?? 0) + 1 };
      const result = await save(current, { ...current.value, personal: [...current.value.personal.filter(p => p.id !== id), record] });
      if (result.kind === "skill.saved") stages.delete(request.token);
      return result;
    }),
    setEnabled: request => serialize(async () => {
      const current = await index();
      const row = (await list(request)).skills.find(s => s.id === request.id);
      if (!row) throw new Error("Skill is unavailable");
      if (row.revision !== request.expectedRevision) return { kind: "skill.conflict" };
      return save(current, row.scope === "personal"
        ? { ...current.value, personal: current.value.personal.map(p => p.id === row.id ? { ...p, enabled: request.enabled, revision: (current.entry?.revision ?? 0) + 1 } : p) }
        : { ...current.value, projectSkills: current.value.projectSkills.map(p => p.id === row.id ? { ...p, enabled: request.enabled, revision: (current.entry?.revision ?? 0) + 1 } : p) });
    }),
    remove: request => serialize(async () => {
      const current = await index();
      if (request.projectId !== undefined) await assertKnowledgeProject(storage, request.projectId);
      const row = request.projectId === undefined
        ? current.value.personal.find(p => p.id === request.id)
        : current.value.projectSkills.find(p => p.id === request.id && p.projectId === request.projectId);
      if (!row) throw new Error("Imported Skill is unavailable");
      if (row.revision !== request.expectedRevision) return { kind: "skill.conflict" };
      // Immutable versions are retained for admitted/recovered work. Original imports are never deleted.
      return save(current, request.projectId === undefined
        ? { ...current.value, personal: current.value.personal.filter(p => p.id !== row.id) }
        : { ...current.value, projectSkills: current.value.projectSkills.filter(p => p.id !== row.id) });
    }),
    async snapshot() { return personalSnapshot((await index()).value); },
    async admission(selection, projectId, projectPaths = []) {
      const current = await index();
      const projectIds = new Set(projectId ? [projectId] : []);
      if (projectPaths.length) for (const project of await projects()) if (projectPaths.includes(project.path)) projectIds.add(project.id);
      for (const id of projectIds) await assertKnowledgeProject(storage, id);
      const selected = selection?.mode === "selected" ? new Set(selection.ids) : undefined;
      const snapshot = await personalSnapshot(current.value, [...projectIds]);
      return { snapshot: { ...snapshot, sources: snapshot.sources.filter(s => !selected || selected.has(s.id)) },
        condition: { key: INDEX, expectedRevision: current.entry?.revision ?? null, expectedValueDigest: current.entry === null ? null : configDigest(current.entry.value) },
        include: source => !selected || selected.has(source.id) };
    },
  };
}
function missing(error: unknown) { return (error as NodeJS.ErrnoException).code === "ENOENT"; }
function validateFiles(input: readonly SkillFile[]) {
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_FILES) throw new Error("Invalid Skill files");
  let size = 0;
  const seen = new Set<string>();
  const files = input.map(file => {
    if (!file || typeof file.path !== "string" || file.path.length > 512 || file.path.split("/").length > 9 || file.path.split("/").some((p: string) => !p || p === "." || p === ".." || p.startsWith(".")) || /[\\\u0000-\u001f\u007f:]/u.test(file.path) || seen.has(file.path.toLowerCase())) throw new Error("Unsafe or duplicate Skill path");
    seen.add(file.path.toLowerCase());
    if (typeof file.content !== "string" || file.content.length > MAX_BYTES * 1.4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(file.content)) throw new Error("Invalid Skill content");
    const bytes = Buffer.from(file.content, "base64");
    if (bytes.toString("base64") !== file.content || (size += bytes.length) > MAX_BYTES) throw new Error("Skill exceeds 2 MiB");
    if (file.path === "SKILL.md" && bytes.length > 65_536) throw new Error("SKILL.md exceeds 64 KiB");
    return { path: file.path, bytes };
  }).sort((a, b) => a.path.localeCompare(b.path));
  if (files.some(file => files.some(other => file.path !== other.path && other.path.toLowerCase().startsWith(file.path.toLowerCase() + "/")))) throw new Error("Skill file conflicts with a directory");
  if (!files.some(f => f.path === "SKILL.md")) throw new Error("SKILL.md is required");
  return files;
}
async function safeRead(path: string): Promise<string> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > MAX_BYTES || await realpath(path) !== resolve(path)) throw new Error("Unsafe Skill file");
    return new TextDecoder("utf-8", { fatal: true }).decode(await file.readFile());
  } finally { await file.close(); }
}
async function readPackage(directory: string) {
  const files: { path: string; bytes: Buffer }[] = [];
  let size = 0, entriesSeen = 0;
  async function walk(path: string, prefix: string) {
    const entries = await readdir(path, { withFileTypes: true });
    if ((entriesSeen += entries.length) > MAX_FILES * 9) throw new Error("Skill file limit exceeded");
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      if (entry.isSymbolicLink()) throw new Error("Skill symlinks are not supported");
      const relative = prefix + entry.name, absolute = join(path, entry.name);
      if (entry.isDirectory()) { if (relative.split("/").length > 8) throw new Error("Skill nesting exceeds limit"); await walk(absolute, relative + "/"); }
      else {
        const file = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW);
        try { const stat = await file.stat(); if (!stat.isFile() || files.length >= MAX_FILES || (size += stat.size) > MAX_BYTES || await realpath(absolute) !== resolve(absolute)) throw new Error("Unsafe Skill file"); const bytes = await file.readFile(); if (bytes.length !== stat.size || size > MAX_BYTES) throw new Error("Skill file changed while reading"); files.push({ path: relative, bytes }); } finally { await file.close(); }
      }
    }
  }
  await walk(directory, "");
  return files.sort((a, b) => a.path.localeCompare(b.path));
}
async function writePackage(directory: string, files: Stage["files"]) {
  for (const file of files) {
    const path = join(directory, file.path);
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const handle = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try { await handle.writeFile(file.bytes); } finally { await handle.close(); }
  }
}
function configDigest(value: unknown): string {
  const canonical = (item: unknown): string => Array.isArray(item) ? `[${item.map(canonical).join(",")}]` : item !== null && typeof item === "object" ? `{${Object.entries(item as Record<string, unknown>).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0).map(([k,v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}` : JSON.stringify(item);
  return hash(canonical(value));
}
