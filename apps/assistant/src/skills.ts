/** Application library settings; availability is not execution authority. */
export interface ComposerSkillRef { readonly id: string; readonly hash: string }
export interface ComposerSkill extends ComposerSkillRef { readonly name: string; readonly description: string; readonly source?: string }
export function parseComposerSkill(value: unknown): ComposerSkillRef {
  const row = value as Partial<ComposerSkillRef> | null;
  if (!row || typeof row.id !== "string" || !/^skill_[0-9a-f]{64}$/u.test(row.id) ||
      typeof row.hash !== "string" || !/^[0-9a-f]{64}$/u.test(row.hash))
    throw new Error("Invalid selected skill");
  return { id: row.id, hash: row.hash };
}
export interface SkillFile { readonly path: string; readonly content: string }
export interface SkillSummary {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly scope: "personal" | "shared" | "builtin" | "folder";
  readonly folderId?: string;
  readonly path: string;
  readonly enabled: boolean;
  readonly revision: number;
}
export interface SkillDetail extends SkillSummary {
  readonly instructions: string;
  readonly files: readonly string[];
}
export interface SkillImportPreview {
  readonly token: string;
  readonly name: string;
  readonly description: string;
  readonly instructions: string;
  readonly files: readonly string[];
  readonly byteLength: number;
}
export interface SkillLibraryReadModel {
  readonly retainedImports?: readonly { readonly name: string; readonly folderId: string; readonly path: string }[];
  readonly skills: readonly SkillSummary[];
  readonly folders: readonly { readonly id: string; readonly name: string; readonly path: string }[];
}
export type SkillMutationResult = { readonly kind: "skill.saved" | "skill.conflict" };
export interface SkillLibraryPort {
  composer?(request: { readonly assistantId: string | null; readonly sessionId?: string }): Promise<{ readonly skills: readonly ComposerSkill[] }>;
  list(request?: { readonly folderId?: string }): Promise<SkillLibraryReadModel>;
  detail(request: { readonly id: string; readonly folderId?: string }): Promise<SkillDetail>;
  preview(request: { readonly files: readonly SkillFile[] }): Promise<SkillImportPreview>;
  import(request: { readonly token: string; readonly expectedRevision: number | null }): Promise<SkillMutationResult>;
  setEnabled(request: { readonly id: string; readonly folderId?: string; readonly enabled: boolean; readonly expectedRevision: number }): Promise<SkillMutationResult>;
  remove(request: { readonly id: string; readonly folderId?: string; readonly expectedRevision: number }): Promise<SkillMutationResult>;
}
export type AssistantSkillSelection = { readonly mode: "automatic" } | { readonly mode: "selected"; readonly ids: readonly string[] };
