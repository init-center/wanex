import type { SkillLibraryReadModel, SkillSummary } from "@wanex/assistant/skills";

interface SkillSource {
  readonly id: string;
  readonly title: string;
  readonly path?: string;
  readonly folderId?: string;
  readonly skills: readonly SkillSummary[];
}

/** Presentation only: the catalog is not the current conversation's execution scope. */
export function skillSources(data: SkillLibraryReadModel | undefined, labels: { personal: string; builtin: string }, query = ""): readonly SkillSource[] {
  if (!data) return [];
  const folders = data.folders.filter(folder => data.skills.some(skill => skill.scope === "folder" && skill.folderId === folder.id));
  const groups = new Map<string, { id: string; title: string; path?: string; folderId?: string; skills: SkillSummary[] }>();
  groups.set("personal", { id: "personal", title: labels.personal, skills: [] });
  groups.set("builtin", { id: "builtin", title: labels.builtin, skills: [] });
  for (const folder of folders) {
    const peers = folders.filter(other => other.name === folder.name);
    const parts = folder.path.split(/[\\/]/u).filter(Boolean);
    let title = folder.name;
    if (peers.length > 1) {
      for (let count = 2; count <= parts.length; count++) {
        title = parts.slice(-count).join("/");
        if (peers.every(other => other.id === folder.id || other.path.split(/[\\/]/u).filter(Boolean).slice(-count).join("/") !== title)) break;
      }
    }
    groups.set(`folder:${folder.id}`, { id: `folder:${folder.id}`, title, path: folder.path, folderId: folder.id, skills: [] });
  }
  for (const skill of data.skills) {
    const id = skill.scope === "folder" ? `folder:${skill.folderId ?? skill.path}` : skill.scope === "shared" ? "personal" : skill.scope;
    let group = groups.get(id);
    // Never silently discard a catalog item whose source metadata is unavailable.
    if (!group) { group = { id, title: skill.path, path: skill.path, skills: [] }; groups.set(id, group); }
    group.skills.push(skill);
  }
  const search = query.trim().toLocaleLowerCase();
  return [...groups.values()].map(group => ({ ...group, skills: group.skills.filter(skill =>
    !search || `${group.title} ${group.path ?? ""} ${skill.name} ${skill.description}`.toLocaleLowerCase().includes(search),
  ) })).filter(group => group.skills.length > 0);
}
