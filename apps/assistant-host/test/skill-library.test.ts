import { mkdtemp, readFile, rm, symlink } from "node:fs/promises";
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

it("binds imported project skills to exact linked project scope and freezes admission through disable and restart", async () => {
  const { mkdir } = await import("node:fs/promises");
  const { createStoredProjects } = await import("../src/assistants/projects.js");
  const { resolveSkillLibraryContext } = await import("../src/skills/context.js");
  const dir = await mkdtemp(join(tmpdir(), "wanex-project-skills-"));
  const storage = createStorageTestStore({ kind: "local-system-service", mode: "persistent", storeDir: join(dir, "store"), serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service") });
  try {
    const projectPath = join(dir, "project"); await mkdir(projectPath);
    const project = (await createStoredProjects(storage, storage, async () => projectPath).pick()).project!;
    const library = createSkillLibrary({ storage, directory: join(dir, "packages") });
    const preview = await library.preview({ files: files() });
    expect(await library.import({ token: preview.token, projectId: project.id, expectedRevision: null })).toEqual({ kind: "skill.saved" });
    expect((await library.snapshot()).sources).toEqual([]);
    expect((await library.admission(undefined, project.id)).snapshot.sources.map(s => s.name)).toEqual(["review-code"]);
    expect((await library.admission({ mode: "selected", ids: [] }, project.id)).snapshot.sources).toEqual([]);
    const context = await resolveSkillLibraryContext(storage, library, { phase: "admission", signal: new AbortController().signal, sessionId: "session", inputId: "input", turnId: "turn" }, undefined, project.id);
    expect(context!.snapshot.sources).toHaveLength(1);
    const current = (await library.list({ projectId: project.id })).skills[0]!;
    await library.setEnabled({ id: current.id, projectId: project.id, expectedRevision: current.revision, enabled: false });
    expect((await library.admission(undefined, project.id)).snapshot.sources).toEqual([]);
    // This parser test supplies only the binding fields the resolver reads. The end-to-end admission proof covers native admission.
    const bound = { admissionConditions: context!.conditions } as unknown as import("@wanex/protocol").SessionTurnExecutionBinding;
    const recovered = await resolveSkillLibraryContext(storage, library, { phase: "execution", signal: new AbortController().signal, sessionId: "session", inputId: "input", turnId: "turn", executionBinding: bound });
    expect(recovered!.snapshot.sources).toEqual(context!.snapshot.sources);
    await expect((await import("node:fs/promises")).readdir(projectPath)).resolves.toEqual([]);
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
