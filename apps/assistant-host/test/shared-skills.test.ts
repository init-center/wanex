import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { createStorageTestStore } from "@wanex/storage/testing";
import { activateSkill } from "@wanex/runtime/context";
import { createSkillLibrary } from "../src/skills/library.js";
import { readSharedSkills } from "../src/skills/shared.js";

const markdown = (name: string, body = "Original instructions") => `---\nname: ${name}\ndescription: Review work\nmetadata:\n  requires:\n    bins: [example-cli]\n---\n${body}\n`;
async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "wanex-shared-skills-"));
  const userSkillsDirectory = join(dir, "home/.agents/skills"), path = join(userSkillsDirectory, "review-code");
  await mkdir(path, { recursive: true }); await writeFile(join(path, "SKILL.md"), markdown("review-code"));
  const storageOptions = { kind: "local-system-service" as const, mode: "persistent" as const, storeDir: join(dir, "store"), serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service") };
  let storage = createStorageTestStore(storageOptions);
  const options = { directory: join(dir, "packages"), userSkillsDirectory };
  let library = createSkillLibrary({ ...options, storage });
  return { dir, path, userSkillsDirectory, get library() { return library; },
    async reopen() { await library.dispose(); await storage.dispose(); storage = createStorageTestStore(storageOptions); library = createSkillLibrary({ ...options, storage }); },
    async close() { await library.dispose(); await storage.dispose(); await rm(dir, { recursive: true, force: true }); } };
}
it("discovers canonical user skills, deduplicates root aliases, and ignores broken/invalid neighbors", async () => {
  const f = await fixture();
  try {
    await symlink(f.path, join(f.userSkillsDirectory, "alias"));
    await symlink(join(f.dir, "missing"), join(f.userSkillsDirectory, "broken"));
    await mkdir(join(f.userSkillsDirectory, "invalid")); await writeFile(join(f.userSkillsDirectory, "invalid/SKILL.md"), "not a skill");
    const catalog = await f.library.list();
    expect(catalog.skills).toHaveLength(1); expect(catalog.skills[0]).toMatchObject({ scope: "shared", name: "review-code", enabled: true });
    const detail = await f.library.detail({ id: catalog.skills[0]!.id });
    expect(detail.instructions).toContain("Original instructions"); expect(detail.files).toEqual(["SKILL.md"]);
    expect((await readSharedSkills(join(f.dir, "absent"))).skills).toEqual([]);
  } finally { await f.close(); }
});
it("persists only Wanex enable state, rejects stale revisions and never removes shared originals", async () => {
  const f = await fixture();
  try {
    const first = (await f.library.list()).skills[0]!;
    const original = await readFile(join(f.path, "SKILL.md"), "utf8");
    expect(await f.library.setEnabled({ id: first.id, expectedRevision: first.revision, enabled: false })).toEqual({ kind: "skill.saved" });
    expect(await f.library.setEnabled({ id: first.id, expectedRevision: first.revision, enabled: true })).toEqual({ kind: "skill.conflict" });
    await f.reopen();
    const disabled = (await f.library.list()).skills[0]!;
    expect(disabled).toMatchObject({ id: first.id, enabled: false }); expect((await f.library.snapshot()).sources).toEqual([]);
    await expect(f.library.remove({ id: first.id, expectedRevision: disabled.revision })).rejects.toThrow("unavailable");
    expect(await readFile(join(f.path, "SKILL.md"), "utf8")).toBe(original);
    await writeFile(join(f.path, "SKILL.md"), markdown("review-code", "Updated instructions"));
    const changed = (await f.library.list()).skills[0]!;
    expect(changed.enabled).toBe(false); expect(changed.revision).not.toBe(disabled.revision);
    expect(await f.library.setEnabled({ id: changed.id, expectedRevision: disabled.revision, enabled: true })).toEqual({ kind: "skill.conflict" });
    expect(await f.library.setEnabled({ id: changed.id, expectedRevision: changed.revision, enabled: true })).toEqual({ kind: "skill.saved" });
  } finally { await f.close(); }
});
it("freezes full shared packages for admitted activation without limiting them to upload size", async () => {
  const f = await fixture();
  try {
    await mkdir(join(f.path, "references")); await writeFile(join(f.path, "references/example.txt"), Buffer.alloc(3 * 1024 * 1024, 65));
    const admitted = await f.library.admission();
    expect(admitted.snapshot.sources).toHaveLength(1);
    expect(admitted.snapshot.sources[0]!.metadata).toEqual({ requires: { bins: ["example-cli"] } });
    await rm(f.userSkillsDirectory, { recursive: true });
    expect((await f.library.list()).skills).toEqual([]);
    const activated = await activateSkill({ snapshot: admitted.snapshot, name: "review-code" });
    expect(activated).toMatchObject({ content: markdown("review-code") });
    expect(await readFile(join(admitted.snapshot.sources[0]!.directory, "references/example.txt"))).toHaveLength(3 * 1024 * 1024);
    expect((await f.library.admission()).snapshot.sources).toEqual([]);
  } finally { await f.close(); }
});
it("applies exact assistant selection before same-name managed precedence", async () => {
  const f = await fixture();
  try {
    const shared = (await f.library.list()).skills[0]!;
    const preview = await f.library.preview({ files: [{ path: "SKILL.md", content: Buffer.from(markdown("review-code", "Managed instructions")).toString("base64") }] });
    await f.library.import({ token: preview.token, expectedRevision: null });
    expect((await f.library.list()).skills).toHaveLength(2);
    expect((await activateSkill({ snapshot: await f.library.snapshot(), name: "review-code" }))).toMatchObject({ content: markdown("review-code", "Managed instructions") });
    const selected = await f.library.admission({ mode: "selected", ids: [shared.id] });
    expect(await activateSkill({ snapshot: selected.snapshot, name: "review-code" })).toMatchObject({ content: markdown("review-code") });
    expect((await f.library.admission({ mode: "selected", ids: [] })).snapshot.sources).toEqual([]);
  } finally { await f.close(); }
});
it("rejects supporting-file symlink escapes before freezing an executable package", async () => {
  const f = await fixture();
  try {
    await writeFile(join(f.dir, "outside"), "outside"); await symlink(join(f.dir, "outside"), join(f.path, "escape"));
    await expect(f.library.admission()).rejects.toThrow("symlinks");
  } finally { await f.close(); }
});
