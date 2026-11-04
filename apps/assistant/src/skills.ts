/** Application library settings; availability is not execution authority. */
export interface SkillFile { readonly path: string; readonly content: string }
export interface SkillSummary {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly scope: "personal" | "project";
  readonly projectId?: string;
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
  readonly skills: readonly SkillSummary[];
  readonly projects: readonly { readonly id: string; readonly name: string; readonly path: string }[];
}
export type SkillMutationResult = { readonly kind: "skill.saved" | "skill.conflict" };
export interface SkillLibraryPort {
  list(request?: { readonly projectId?: string }): Promise<SkillLibraryReadModel>;
  detail(request: { readonly id: string; readonly projectId?: string }): Promise<SkillDetail>;
  preview(request: { readonly files: readonly SkillFile[] }): Promise<SkillImportPreview>;
  import(request: { readonly token: string; readonly projectId?: string; readonly expectedRevision: number | null }): Promise<SkillMutationResult>;
  setEnabled(request: { readonly id: string; readonly projectId?: string; readonly enabled: boolean; readonly expectedRevision: number }): Promise<SkillMutationResult>;
  remove(request: { readonly id: string; readonly projectId?: string; readonly expectedRevision: number }): Promise<SkillMutationResult>;
}
export type AssistantSkillSelection = { readonly mode: "automatic" } | { readonly mode: "selected"; readonly ids: readonly string[] };
