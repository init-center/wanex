import { mkdtemp, readFile, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { expect, it } from "vite-plus/test";
import { createStorageTestStore } from "@wanex/storage/testing";
import { SkillActivationTool } from "@wanex/runtime/context";
import { createSkillLibrary } from "../src/skills/library.js";

const files = (body = "Use the reference.") => [
  { path: "SKILL.md", content: Buffer.from(`---\nname: review-code\ndescription: Review code carefully\n---\n${body}\n`).toString("base64") },
  { path: "references/checklist.md", content: Buffer.from("Check correctness.").toString("base64") },
];
it("imports validated immutable packages with CAS, retains old activation through replacement, persists enable and never deletes source", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wanex-skills-"));
  const options = { kind: "local-system-service" as const, mode: "persistent" as const,
    storeDir: join(dir, "store"), serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service") };
  let storage = createStorageTestStore(options);
  try {
    let library = createSkillLibrary({ storage, directory: join(dir, "packages") });
    const preview = await library.preview({ files: files() });
    expect(preview.name).toBe("review-code");
    expect((await library.list()).skills).toEqual([]);
    const imported = await library.import({ token: preview.token, expectedRevision: null });
    expect(imported.kind).toBe("skill.saved");
    const first = (await library.list()).skills[0]!;
    const snapshot = await library.snapshot();
    expect(snapshot.sources.map(s => s.name)).toEqual(["review-code"]);
    const replacement = await library.preview({ files: files("A new version.") });
    expect((await library.import({ token: replacement.token, expectedRevision: null })).kind).toBe("skill.conflict");
    expect((await library.import({ token: replacement.token, expectedRevision: first.revision })).kind).toBe("skill.saved");
    expect(await readFile(snapshot.sources[0]!.path, "utf8")).toContain("Use the reference.");
    expect(new SkillActivationTool({ snapshot }).runtimeBinding).not.toEqual(new SkillActivationTool({ snapshot: await library.snapshot() }).runtimeBinding);
    const current = (await library.list()).skills[0]!;
    await library.setEnabled({ id: current.id, enabled: false, expectedRevision: current.revision });
    expect((await library.snapshot()).sources).toEqual([]);
    await storage.dispose();
    storage = createStorageTestStore(options);
    library = createSkillLibrary({ storage, directory: join(dir, "packages") });
    expect((await library.list()).skills[0]!.enabled).toBe(false);
    const detail = await library.detail({ id: current.id });
    expect(detail.instructions).toContain("A new version.");
    expect(detail.files).toContain("references/checklist.md");
    await library.remove({ id: current.id, expectedRevision: detail.revision });
    expect((await library.list()).skills).toEqual([]);
    expect(await readFile(snapshot.sources[0]!.path, "utf8")).toContain("Use the reference.");
  } finally { await storage.dispose(); await rm(dir, { recursive: true, force: true }); }
});
it("rejects unsafe, incomplete, oversized and duplicate file packages before any import", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wanex-skills-invalid-"));
  const storage = createStorageTestStore({ kind: "local-system-service", mode: "persistent", storeDir: join(dir, "store"), serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service") });
  try {
    const library = createSkillLibrary({ storage, directory: join(dir, "packages") });
    for (const input of [[], [{ path: "../SKILL.md", content: "eA==" }], [{ path: "/SKILL.md", content: "eA==" }], [{ path: "SKILL.md", content: "eA==" }], [...files(), files()[0]!], [...files(), { path: "skill.MD", content: "eA==" }], [...files(), { path: "references", content: "eA==" }], [...files(), { path: "a/".repeat(9) + "file", content: "eA==" }], [{ path: "SKILL.md", content: "x".repeat(3_000_000) }]]) {
      await expect(library.preview({ files: input })).rejects.toThrow();
    }
    expect((await library.list()).skills).toEqual([]);
  } finally { await storage.dispose(); await rm(dir, { recursive: true, force: true }); }
});

it("discovers read-only folder skills, prefers .agents over .claude, and persists per-source switches", async () => {
  const { mkdir, writeFile } = await import("node:fs/promises");
  const { discoverSkillSnapshot } = await import("@wanex/runtime/context");
  const { registerConversationFolder } = await import("../src/directories/catalog.js");
  const { inspectDirectory } = await import("../src/directories/identity.js");
  const dir = await mkdtemp(join(tmpdir(), "wanex-folder-skills-"));
  const storage = createStorageTestStore({ kind: "local-system-service", mode: "persistent", storeDir: join(dir, "store"), serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service") });
  try {
    await mkdir(join(dir, "folder")); const folderPath = await realpath(join(dir, "folder"));
    const folder = await registerConversationFolder(storage, await inspectDirectory(folderPath));
    for (const [relative, name, body] of [[".agents/skills/review-code", "review-code", "Primary source"], [".claude/skills/review-code", "review-code", "Duplicate source"], [".claude/skills/other", "other", "Compatible source"]]) {
      const path = join(folderPath, relative!); await mkdir(path, { recursive: true });
      await writeFile(join(path, "SKILL.md"), `---\nname: ${name}\ndescription: Review carefully\n---\n${body}\n`);
    }
    const readFolderSkills = async () => [{ path: folderPath, snapshot: await discoverSkillSnapshot({ cwd: folderPath, projectRoot: folderPath, trust: { projectSkills: "trusted" } }) }];
    let library = createSkillLibrary({ storage, directory: join(dir, "packages"), readFolderSkills });
    const catalog = await library.list();
    expect(catalog.folders.map(item => item.id)).toEqual([folder.id]);
    expect(catalog.skills.map(item => item.name)).toEqual(["review-code", "other"]);
    const row = catalog.skills[0]!;
    expect(row.scope).toBe("folder");
    expect((await library.detail({ id: row.id, folderId: folder.id })).instructions).toContain("Primary source");
    expect((await library.admission()).snapshot.sources).toEqual([]);
    expect((await library.admission()).include((await readFolderSkills())[0]!.snapshot.sources[0]!)).toBe(true);
    await library.setEnabled({ id: row.id, folderId: folder.id, expectedRevision: row.revision, enabled: false });
    expect((await library.setEnabled({ id: row.id, folderId: folder.id, expectedRevision: row.revision, enabled: true })).kind).toBe("skill.conflict");
    await library.dispose();
    library = createSkillLibrary({ storage, directory: join(dir, "packages"), readFolderSkills });
    expect((await library.list()).skills[0]!.enabled).toBe(false);
    const source = (await readFolderSkills())[0]!.snapshot.sources[0]!;
    expect((await library.admission()).include({ ...source, id: row.id })).toBe(false);
    await expect(library.remove({ id: row.id, folderId: folder.id, expectedRevision: row.revision })).rejects.toThrow("read-only");
    expect(await readFile(row.path, "utf8")).toContain("Primary source");
    await library.dispose();
  } finally { await storage.dispose(); await rm(dir, { recursive: true, force: true }); }
});

it("rejects a substituted artifact symlink instead of following it during detail or admission", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wanex-skills-symlink-"));
  const storage = createStorageTestStore({ kind: "local-system-service", mode: "persistent", storeDir: join(dir, "store"), serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service") });
  const library = createSkillLibrary({ storage, directory: join(dir, "packages") });
  try {
    const preview = await library.preview({ files: files() });
    await library.import({ token: preview.token, expectedRevision: null });
    const skill = (await library.list()).skills[0]!;
    const reference = join(dirname(skill.path), "references/checklist.md");
    await rm(reference); await symlink(skill.path, reference);
    await expect(library.detail({ id: skill.id })).rejects.toThrow("symlinks");
    await expect(library.admission()).rejects.toThrow("symlinks");
  } finally { await library.dispose(); await storage.dispose(); await rm(dir, { recursive: true, force: true }); }
});

it("does not publish folder detail after discovery authorization is revoked", async () => {
  const { mkdir, writeFile } = await import("node:fs/promises");
  const { discoverSkillSnapshot } = await import("@wanex/runtime/context");
  const { registerConversationFolder } = await import("../src/directories/catalog.js");
  const { inspectDirectory } = await import("../src/directories/identity.js");
  const dir = await mkdtemp(join(tmpdir(), "wanex-folder-revoked-"));
  const storage = createStorageTestStore({ kind: "local-system-service", mode: "persistent", storeDir: join(dir, "store"), serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service") });
  try {
    const folderPath = join(await realpath(dir), "folder");
    const skillPath = join(folderPath, ".agents/skills/review-code");
    await mkdir(skillPath, { recursive: true });
    await writeFile(join(skillPath, "SKILL.md"), Buffer.from(files()[0]!.content, "base64"));
    const folder = await registerConversationFolder(storage, await inspectDirectory(folderPath));
    let reads = 0, revokeAt = Infinity;
    const library = createSkillLibrary({ storage, directory: join(dir, "packages"), async readFolderSkills() {
      if (++reads >= revokeAt) return [];
      return [{ path: folderPath, snapshot: await discoverSkillSnapshot({ cwd: folderPath, projectRoot: folderPath, trust: { projectSkills: "trusted" } }) }];
    } });
    const row = (await library.list()).skills[0]!;
    revokeAt = reads + 2;
    await expect(library.detail({ id: row.id, folderId: folder.id })).rejects.toThrow(/unavailable|changed/);
    expect((await library.list()).skills).toEqual([]);
    await library.dispose();
  } finally { await storage.dispose(); await rm(dir, { recursive: true, force: true }); }
});

it("preserves and reports former folder imports without promoting them into admitted skills", async () => {
  const { createHash } = await import("node:crypto");
  const digest = (value: string) => createHash("sha256").update(value).digest("hex");
  const dir = await mkdtemp(join(tmpdir(), "wanex-retained-import-"));
  const storage = createStorageTestStore({ kind: "local-system-service", mode: "persistent", storeDir: join(dir, "store"), serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service") });
  try {
    const folderId = "prj_" + "a".repeat(64), artifactDigest = "b".repeat(64);
    const directory = join(await realpath(dir), "packages");
    const record = { id: "skill_" + digest(`project:${folderId}:review-code`), name: "review-code", description: "Old import", projectId: folderId, directory: join(directory, "projects", digest(folderId), artifactDigest, "review-code"), digest: artifactDigest, enabled: true, revision: 1 };
    await storage.putConfig("assistant.skills.index", { personal: [], projectSkills: [record] });
    const library = createSkillLibrary({ storage, directory });
    expect(await library.list()).toMatchObject({ skills: [], retainedImports: [{ name: record.name, folderId, path: record.directory }] });
    expect((await library.admission()).snapshot.sources).toEqual([]);
    expect(await storage.getConfig("assistant.skills.index")).toEqual({ personal: [], projectSkills: [record] });
    await library.dispose();
  } finally { await storage.dispose(); await rm(dir, { recursive: true, force: true }); }
});
