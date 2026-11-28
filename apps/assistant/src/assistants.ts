import type { AssistantSkillSelection } from "./skills.js";
/** Stable bundled appearance IDs; artwork and localized labels belong to the UI. */
export const ASSISTANT_AVATAR_IDS = [
  "pearl",
  "mona",
  "leonardo",
  "rembrandt",
  "vangogh",
  "ada",
  "beethoven",
  "newton",
] as const;
export type AssistantAvatarId = (typeof ASSISTANT_AVATAR_IDS)[number];
export function isAssistantAvatarId(value: unknown): value is AssistantAvatarId {
  return typeof value === "string" && ASSISTANT_AVATAR_IDS.some((id) => id === value);
}
/** Stable default for identities without a selected appearance, never based on display names. */
export function assistantAvatarId(id: string, selected?: AssistantAvatarId): AssistantAvatarId {
  if (isAssistantAvatarId(selected)) return selected;
  let hash = 2166136261;
  for (const character of id) hash = Math.imul(hash ^ character.codePointAt(0)!, 16777619);
  return ASSISTANT_AVATAR_IDS[(hash >>> 0) % ASSISTANT_AVATAR_IDS.length]!;
}

/** Application-owned identities. Runtime receives frozen instruction evidence only. */
export interface AssistantDefinition {
  readonly avatarId?: AssistantAvatarId;
  readonly name: string;
  readonly description: string;
  readonly identity: string;
  readonly workingRules: string;
  readonly modelEndpointId?: string;
  /** Optional per-assistant override; the selected value must come from the model capability declaration. */
  readonly reasoningOptionId?: string;
  /** Preferences only; Host authority and task grants remain authoritative. */
  /** Omitted values are normalized to all enabled when a profile is read. */
  readonly toolPreferences?: AssistantToolPreferences;
  readonly skills?: AssistantSkillSelection;
  /** Omitted means all currently enabled servers; [] means none. */
  readonly mcpServerIds?: readonly string[];
  readonly access: "read_only" | "workspace";
}

export interface AssistantToolPreferences {
  readonly workspaceRead: boolean;
  readonly workspaceWrite: boolean;
  readonly workspaceExecute: boolean;
  readonly delegation: boolean;
}

export const DEFAULT_ASSISTANT_TOOL_PREFERENCES: AssistantToolPreferences = {
  workspaceRead: true,
  workspaceWrite: true,
  workspaceExecute: true,
  delegation: true,
};

export interface AssistantProfile extends AssistantDefinition {
  readonly id: string;
  readonly revision: number;
  readonly archived: boolean;
  readonly updatedAt: number;
}

export interface AssistantLibrary {
  readonly kind: "assistant.library";
  readonly available: boolean;
  readonly assistants: readonly AssistantProfile[];
}

export interface SaveAssistantRequest {
  readonly id: string;
  readonly expectedRevision: number | null;
  readonly definition: AssistantDefinition;
  readonly archived: boolean;
}

export type SaveAssistantResult =
  | { readonly kind: "assistant.saved"; readonly assistant: AssistantProfile }
  | { readonly kind: "assistant.conflict"; readonly current: AssistantProfile | null };

export interface AssistantLibraryPort {
  list(): Promise<AssistantLibrary>;
  save(request: SaveAssistantRequest): Promise<SaveAssistantResult>;
}

/** Trusted Host composition; the renderer selects identities, never instruction text. */
export interface ConversationAssistantPort {
  prepare(request: {
    readonly sessionId?: string;
    readonly assistantId?: string | null;
    readonly turnId?: string;
    readonly modelEndpointId?: string;
    readonly reasoningOptionId?: string | null;
    readonly text?: string;
  }): Promise<{
    readonly assistant: AssistantSummary | null;
    readonly modelEndpointId?: string;
    readonly reasoningOptionId?: string | null;
    readonly overrides?: ConversationAssistantSelection["overrides"];
    readonly contextRef?: string;
    readonly sourceSkill?: import("./skills.js").ComposerSkillRef;
  }>;
  read(request: {
    readonly sessionId?: string;
    readonly turnId?: string;
  }): Promise<ConversationAssistantSelection>;
  readMany?(request: {
    readonly sessionId: string;
    readonly turnIds: readonly string[];
  }): Promise<ReadonlyMap<string, ConversationAssistantSelection>>;
}

export interface ConversationAssistantSelection {
  readonly assistant: AssistantSummary | null;
  readonly overrides?: {
    readonly modelEndpointId?: string;
    readonly reasoningOptionId?: string | null;
  };
}

export function summarizeAssistant(profile: AssistantProfile): AssistantSummary {
  const {
    id,
    revision,
    name,
    description,
    archived,
    updatedAt,
    avatarId,
    modelEndpointId,
    reasoningOptionId,
    access,
  } = profile;
  return {
    id,
    revision,
    name,
    description,
    archived,
    updatedAt,
    access,
    ...(avatarId === undefined ? {} : { avatarId }),
    ...(reasoningOptionId === undefined ? {} : { reasoningOptionId }),
    ...(modelEndpointId === undefined ? {} : { modelEndpointId }),
  };
}

function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid assistant record");
  return value as Record<string, unknown>;
}

function fields(row: Record<string, unknown>, allowed: readonly string[]): void {
  if (Object.keys(row).some((key) => !allowed.includes(key)))
    throw new Error("Unknown assistant field");
}

function text(value: unknown, limit: number, required = false): string {
  if (
    typeof value !== "string" ||
    value.length > limit ||
    /[\uD800-\uDFFF]/u.test(value) ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value) ||
    (required && value.trim().length === 0)
  )
    throw new Error("Invalid assistant text");
  return value;
}

export function parseAssistantId(value: unknown): string {
  if (typeof value !== "string" || !/^asst_[a-zA-Z0-9_-]{1,100}$/u.test(value))
    throw new Error("Invalid assistant identity");
  return value;
}

export function parseAssistantDefinition(value: unknown): AssistantDefinition {
  const row = record(value);
  fields(row, [
    "avatarId",
    "name",
    "description",
    "identity",
    "workingRules",
    "modelEndpointId",
    "reasoningOptionId",
    "toolPreferences",
    "skills",
    "mcpServerIds",
    "access",
  ]);
  if (row.access !== "read_only" && row.access !== "workspace")
    throw new Error("Invalid assistant access");
  if (row.avatarId !== undefined && !isAssistantAvatarId(row.avatarId))
    throw new Error("Invalid assistant avatar");
  const rawPreferences: Record<string, unknown> =
    row.toolPreferences === undefined
      ? { ...DEFAULT_ASSISTANT_TOOL_PREFERENCES }
      : record(row.toolPreferences);
  fields(rawPreferences, ["workspaceRead", "workspaceWrite", "workspaceExecute", "delegation"]);
  if (
    ["workspaceRead", "workspaceWrite", "workspaceExecute", "delegation"].some(
      (key) => typeof rawPreferences[key] !== "boolean",
    )
  )
    throw new Error("Invalid assistant tool preferences");
  const ids = (value: unknown): readonly string[] => {
    if (!Array.isArray(value) || value.length > 256 || value.some(id => typeof id !== "string" || id.length > 128 || !/^[a-zA-Z0-9_.:-]+$/u.test(id)) || new Set(value).size !== value.length) throw new Error("Invalid assistant capability identities");
    return [...value] as string[];
  };
  let skills: AssistantSkillSelection | undefined;
  if (row.skills !== undefined) {
    const selection = record(row.skills);
    if (selection.mode === "automatic") { fields(selection, ["mode"]); skills = { mode: "automatic" }; }
    else if (selection.mode === "selected") { fields(selection, ["mode", "ids"]); skills = { mode: "selected", ids: ids(selection.ids) }; }
    else throw new Error("Invalid assistant Skill selection");
  }
  const definition: AssistantDefinition = {
    ...(row.avatarId === undefined ? {} : { avatarId: row.avatarId as AssistantAvatarId }),
    name: text(row.name, 80, true).trim(),
    description: text(row.description, 240).trim(),
    identity: text(row.identity, 16_000),
    workingRules: text(row.workingRules, 32_000),
    access: row.access,
    ...(skills === undefined ? {} : { skills }),
    ...(row.mcpServerIds === undefined ? {} : { mcpServerIds: ids(row.mcpServerIds) }),
    ...(row.modelEndpointId === undefined
      ? {}
      : { modelEndpointId: text(row.modelEndpointId, 256, true).trim() }),
    ...(row.reasoningOptionId === undefined
      ? {}
      : { reasoningOptionId: text(row.reasoningOptionId, 128, true).trim() }),
    toolPreferences: {
      workspaceRead: rawPreferences.workspaceRead as boolean,
      workspaceWrite: rawPreferences.workspaceWrite as boolean,
      workspaceExecute: rawPreferences.workspaceExecute as boolean,
      delegation: rawPreferences.delegation as boolean,
    },
  };
  if (new TextEncoder().encode(definition.identity + definition.workingRules).byteLength > 49_152)
    throw new Error("Assistant instructions exceed 48 KB");
  return definition;
}

export function parseSaveAssistantRequest(value: unknown): SaveAssistantRequest {
  const row = record(value);
  fields(row, ["id", "expectedRevision", "definition", "archived"]);
  if (
    row.expectedRevision !== null &&
    (!Number.isSafeInteger(row.expectedRevision) || (row.expectedRevision as number) < 1)
  )
    throw new Error("Invalid assistant revision");
  if (typeof row.archived !== "boolean") throw new Error("Invalid assistant archive state");
  return {
    id: parseAssistantId(row.id),
    expectedRevision: row.expectedRevision as number | null,
    definition: parseAssistantDefinition(row.definition),
    archived: row.archived,
  };
}

export function isAssistantProfile(value: unknown): value is AssistantProfile {
  try {
    const { id, revision, archived, updatedAt, ...definition } = record(value);
    parseAssistantId(id);
    parseAssistantDefinition(definition);
    return (
      Number.isSafeInteger(revision) &&
      (revision as number) > 0 &&
      typeof archived === "boolean" &&
      Number.isSafeInteger(updatedAt) &&
      (updatedAt as number) >= 0
    );
  } catch {
    return false;
  }
}

export function isAssistantLibrary(value: unknown): value is AssistantLibrary {
  try {
    const row = record(value);
    fields(row, ["kind", "available", "assistants"]);
    return (
      row.kind === "assistant.library" &&
      typeof row.available === "boolean" &&
      Array.isArray(row.assistants) &&
      row.assistants.every(isAssistantProfile) &&
      new Set(row.assistants.map((item) => item.id)).size === row.assistants.length
    );
  } catch {
    return false;
  }
}

export function isSaveAssistantResult(value: unknown): value is SaveAssistantResult {
  try {
    const row = record(value);
    if (row.kind === "assistant.saved") {
      fields(row, ["kind", "assistant"]);
      return isAssistantProfile(row.assistant);
    }
    fields(row, ["kind", "current"]);
    return (
      row.kind === "assistant.conflict" && (row.current === null || isAssistantProfile(row.current))
    );
  } catch {
    return false;
  }
}

export function createAssistantLibrary(port?: AssistantLibraryPort): AssistantLibraryPort {
  return {
    list: () =>
      port?.list() ??
      Promise.resolve({ kind: "assistant.library", available: false, assistants: [] }),
    save: (request) => {
      if (port === undefined) throw new Error("Assistant library is unavailable");
      return port.save(parseSaveAssistantRequest(request));
    },
  };
}

/** Bounded picker/list projection; identity and rules are read through Settings. */
export type AssistantSummary = Pick<
  AssistantProfile,
  | "id"
  | "revision"
  | "name"
  | "description"
  | "archived"
  | "updatedAt"
  | "avatarId"
  | "modelEndpointId"
  | "reasoningOptionId"
> & { readonly access?: AssistantDefinition["access"] };
export function isAssistantSummary(value: unknown): value is AssistantSummary {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some(
      (key) =>
        ![
          "id",
          "revision",
          "name",
          "description",
          "archived",
          "updatedAt",
          "avatarId",
          "modelEndpointId",
          "reasoningOptionId",
          "access",
        ].includes(key),
    )
  )
    return false;
  if ("access" in value && value.access !== "read_only" && value.access !== "workspace")
    return false;
  return isAssistantProfile({ ...value, identity: "", workingRules: "", access: "read_only" });
}
