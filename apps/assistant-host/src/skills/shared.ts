import { createHash } from "node:crypto";
import { opendir, realpath, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { parseSkillMarkdown, SkillFrontmatterError, type SkillSource } from "@wanex/runtime/context";
import type { SkillSummary } from "@wanex/assistant/skills";
import { safeRead } from "./files.js";

export interface SharedPreference { id: string; enabled: boolean; revision: number; hash: string }
export interface SharedInventory { skills: SkillSummary[]; sources: SkillSource[] }
export const SHARED_PACKAGE_LIMITS = { bytes: 16 * 1024 * 1024, files: 1024 };
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const missing = (error: unknown) => ["ENOENT", "ENOTDIR", "ELOOP"].includes((error as NodeJS.ErrnoException).code ?? "");

/** Only the trusted product Host selects this root. Never scan other apps' caches. */
export async function readSharedSkills(directory: string | undefined, preferences: readonly SharedPreference[] = []): Promise<SharedInventory> {
  const inventory: SharedInventory = { skills: [], sources: [] };
  if (!directory) return inventory;
  let root;
  try { root = await opendir(directory); } catch (error) { if (missing(error)) return inventory; throw error; }
  const candidates: string[] = [];
  let entries = 0;
  for await (const entry of root) {
    if (++entries > 2048) throw new Error("Shared Skill directory limit exceeded");
    if (!entry.name.startsWith(".") && (entry.isDirectory() || entry.isSymbolicLink())) candidates.push(entry.name);
  }
  const seen = new Set<string>();
  for (const name of candidates.sort()) {
    try {
      const canonical = await realpath(join(directory, name));
      if (seen.has(canonical) || !(await stat(canonical)).isDirectory()) continue;
      seen.add(canonical);
      const path = join(canonical, "SKILL.md");
      const content = await safeRead(path);
      const parsed = parseSkillMarkdown({ content, path, directoryName: basename(canonical) });
      if (inventory.skills.length >= 256) throw new Error("Shared Skill count limit exceeded");
      const id = "skill_" + hash(`shared:${canonical}`), digest = hash(content);
      const preference = preferences.find(item => item.id === id);
      inventory.skills.push({ id, scope: "shared", name: parsed.name, description: parsed.description, path,
        enabled: preference?.enabled ?? true,
        revision: preference?.hash === digest ? preference.revision : Number.parseInt(digest.slice(0, 12), 16) + 1 });
      inventory.sources.push({ id, scope: "global", name: parsed.name, description: parsed.description, path, directory: canonical,
        order: inventory.sources.length, byteLength: Buffer.byteLength(content), hash: digest, bodyHash: hash(parsed.body),
        ...(parsed.allowedTools === undefined ? {} : { allowedTools: parsed.allowedTools }),
        ...(parsed.metadata === undefined ? {} : { metadata: parsed.metadata }) });
    } catch (error) {
      if (missing(error) || error instanceof SkillFrontmatterError) continue;
      throw error;
    }
  }
  return inventory;
}
