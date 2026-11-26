export interface MemoryScope {
  readonly kind: "user" | "assistant" | "group" | "folder";
  readonly id: string;
}
export interface MemorySource {
  readonly conversationId?: string;
  readonly conversationTitle?: string;
  readonly messageId: string;
  readonly executionTurnId?: string;
  readonly revision: number;
  readonly excerpt: string;
  readonly truncated: boolean;
}
export type MemoryState = "saved" | "candidate" | "ignored" | "forgotten" | "accepted";
export type MemoryPreferenceKind = "language" | "brevity" | "structure";
export interface MemoryRecord {
  readonly scope: MemoryScope;
  readonly id: string;
  readonly revision: number;
  readonly text: string;
  readonly state: MemoryState;
  readonly applicability?: "general";
  readonly preferenceKind?: MemoryPreferenceKind;
  readonly reviewPreference?: true;
  readonly shareFrom?: { readonly id: string; readonly revision: number };
  readonly source?: MemorySource;
  readonly supportingSource?: MemorySource;
  readonly replaces?: { readonly id: string; readonly revision: number };
  readonly updatedAt: number;
}
export interface MemorySettings {
  readonly revision: number | null;
  readonly recall: boolean;
  readonly suggestions: boolean;
  readonly autoRememberPreferences?: boolean;
  readonly useUserMemory?: boolean;
}
export interface ReadMemoriesRequest {
  readonly scope: MemoryScope;
  readonly recordId?: string;
  readonly conversationId?: string;
}
export interface MemoryPage {
  readonly kind: "assistant.memory-page";
  readonly scope: MemoryScope;
  readonly records: readonly MemoryRecord[];
  readonly history: readonly MemoryRecord[];
  readonly settings?: MemorySettings;
}
export interface SaveMemoryRequest {
  readonly scope: MemoryScope;
  readonly id: string;
  readonly expectedRevision: number | null;
  readonly text: string;
  readonly state: "saved" | "forgotten";
  readonly undo?: true;
  readonly sourceMessageId?: string;
}
export interface DecideMemoryRequest {
  readonly scope: MemoryScope;
  readonly id: string;
  readonly expectedRevision: number;
  readonly decision: "confirm" | "ignore" | "replace";
  readonly enableAutomatic?: { readonly settingsRevision: number };
  readonly text?: string;
  readonly replacement?: { readonly id: string; readonly revision: number };
}
export interface ConfigureMemoryRequest {
  readonly scope: MemoryScope;
  readonly expectedRevision: number | null;
  readonly recall: boolean;
  readonly suggestions: boolean;
  readonly autoRememberPreferences?: boolean;
  readonly useUserMemory?: boolean;
}
export interface ReadUsedMemoryRequest {
  readonly sessionId: string;
  readonly turnId: string;
}
export interface UsedMemory {
  readonly kind: "assistant.memory-use";
  readonly available: boolean;
  readonly records: readonly MemoryRecord[];
}
export type MemoryMutationResult =
  | { readonly kind: "assistant.memory.saved"; readonly record: MemoryRecord }
  | { readonly kind: "assistant.memory.conflict"; readonly current: MemoryRecord | null }
  | { readonly kind: "assistant.memory-settings.saved"; readonly settings: MemorySettings }
  | { readonly kind: "assistant.memory-settings.conflict"; readonly settings: MemorySettings };
export interface AssistantMemoryPort {
  used(request: ReadUsedMemoryRequest): Promise<UsedMemory>;
  read(request: ReadMemoriesRequest): Promise<MemoryPage>;
  save(request: SaveMemoryRequest): Promise<MemoryMutationResult>;
  decide(request: DecideMemoryRequest): Promise<MemoryMutationResult>;
  configure(request: ConfigureMemoryRequest): Promise<MemoryMutationResult>;
}

function row(value: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !allowed.includes(key))
  )
    throw new Error("Invalid memory request");
  return value as Record<string, unknown>;
}
export function parseMemoryScope(value: unknown): MemoryScope {
  const record = row(value, ["kind", "id"]);
  if (
    (record.kind !== "user" && record.kind !== "assistant" && record.kind !== "group" && record.kind !== "folder") ||
    typeof record.id !== "string" ||
    record.id.length < 1 ||
    record.id.length > 256 ||
    !/^[a-zA-Z0-9_-]+$/u.test(record.id)
  )
    throw new Error("Invalid memory scope");
  if (record.kind === "user" && record.id !== "self") throw new Error("Invalid user memory scope");
  return { kind: record.kind, id: record.id };
}
export function parseMemoryId(value: unknown): string {
  if (typeof value !== "string" || !/^mem_[a-zA-Z0-9_-]{1,100}$/u.test(value))
    throw new Error("Invalid memory identity");
  return value;
}
export function memoryText(value: unknown): string {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 2000 ||
    /[\uD800-\uDFFF]/u.test(value) ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value)
  )
    throw new Error("Invalid memory text");
  return value.trim();
}
function revision(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1)
    throw new Error("Invalid memory revision");
  return value as number;
}
function optionalSource(value: unknown): { sourceMessageId?: string } {
  if (value === undefined) return {};
  if (typeof value !== "string" || !value || value.length > 256)
    throw new Error("Invalid memory source");
  return { sourceMessageId: value };
}
export function parseReadMemoriesRequest(value: unknown): ReadMemoriesRequest {
  const record = row(value, ["scope", "recordId", "conversationId"]);
  if (record.conversationId !== undefined && (typeof record.conversationId !== "string" || !/^[a-zA-Z0-9_-]{1,256}$/u.test(record.conversationId) || record.recordId !== undefined)) throw new Error("Invalid conversation memory source");
  return {
    scope: parseMemoryScope(record.scope),
    ...(record.conversationId === undefined ? {} : { conversationId: record.conversationId }),
    ...(record.recordId === undefined ? {} : { recordId: parseMemoryId(record.recordId) }),
  };
}
export function parseSaveMemoryRequest(value: unknown): SaveMemoryRequest {
  const record = row(value, [
    "scope",
    "id",
    "expectedRevision",
    "text",
    "state",
    "sourceMessageId",
    "undo",
  ]);
  if (record.state !== "saved" && record.state !== "forgotten")
    throw new Error("Invalid memory state");
  if (record.undo !== undefined && (record.undo !== true || record.state !== "forgotten" || record.sourceMessageId !== undefined)) throw new Error("Invalid memory undo");
  return {
    scope: parseMemoryScope(record.scope),
    id: parseMemoryId(record.id),
    ...(record.undo === true ? { undo: true } : {}),
    expectedRevision: record.expectedRevision === null ? null : revision(record.expectedRevision),
    text: record.state === "forgotten" ? "" : memoryText(record.text),
    state: record.state,
    ...optionalSource(record.sourceMessageId),
  };
}
export function parseDecideMemoryRequest(value: unknown): DecideMemoryRequest {
  const record = row(value, ["scope", "id", "expectedRevision", "decision", "text", "replacement", "enableAutomatic"]);
  if (!["confirm", "ignore", "replace"].includes(String(record.decision)))
    throw new Error("Invalid memory decision");
  const target =
    record.replacement === undefined ? undefined : row(record.replacement, ["id", "revision"]);
  if ((record.decision === "replace") !== (target !== undefined))
    throw new Error("Invalid memory replacement");
  const automatic = record.enableAutomatic === undefined ? undefined : row(record.enableAutomatic, ["settingsRevision"]);
  if (automatic && record.decision !== "confirm") throw new Error("Invalid preference confirmation");
  return {
    scope: parseMemoryScope(record.scope),
    id: parseMemoryId(record.id),
    expectedRevision: revision(record.expectedRevision),
    ...(automatic ? { enableAutomatic: { settingsRevision: revision(automatic.settingsRevision) } } : {}),
    decision: record.decision as DecideMemoryRequest["decision"],
    ...(record.text === undefined ? {} : { text: memoryText(record.text) }),
    ...(target === undefined
      ? {}
      : { replacement: { id: parseMemoryId(target.id), revision: revision(target.revision) } }),
  };
}
export function parseConfigureMemoryRequest(value: unknown): ConfigureMemoryRequest {
  const record = row(value, ["scope", "expectedRevision", "recall", "suggestions", "autoRememberPreferences", "useUserMemory"]);
  const scope = parseMemoryScope(record.scope);
  if (typeof record.recall !== "boolean" || typeof record.suggestions !== "boolean" || (record.autoRememberPreferences !== undefined && (typeof record.autoRememberPreferences !== "boolean" || scope.kind !== "user")) || record.useUserMemory !== undefined && typeof record.useUserMemory !== "boolean") throw new Error("Invalid memory settings");
  return { scope, expectedRevision: record.expectedRevision === null ? null : revision(record.expectedRevision), recall: record.recall, suggestions: record.suggestions,
    ...(record.autoRememberPreferences === undefined ? {} : { autoRememberPreferences: record.autoRememberPreferences as boolean }),
    ...(record.useUserMemory === undefined ? {} : { useUserMemory: record.useUserMemory as boolean }) };
}

export function isMemoryRecord(value: unknown): value is MemoryRecord {
  try {
    const record = row(value, [
      "scope",
      "id",
      "revision",
      "text",
      "state",
      "source",
      "supportingSource",
      "replaces",
      "applicability",
      "reviewPreference",
      "preferenceKind",
      "shareFrom",
      "updatedAt",
    ]);
    parseMemoryScope(record.scope);
    parseMemoryId(record.id);
    revision(record.revision);
    if (
      !["saved", "candidate", "ignored", "forgotten", "accepted"].includes(String(record.state)) ||
      (record.reviewPreference !== undefined && (record.reviewPreference !== true || record.state !== "candidate")) ||
      (record.preferenceKind !== undefined && !["language", "brevity", "structure"].includes(String(record.preferenceKind))) ||
      (record.applicability !== undefined && record.applicability !== "general") ||
      typeof record.text !== "string" ||
      record.text.length > 2000 ||
      !Number.isSafeInteger(record.updatedAt) ||
      (record.updatedAt as number) < 0
    )
      return false;
    if (record.state === "saved" || record.state === "candidate") memoryText(record.text);
    for (const evidence of [record.source, record.supportingSource]) {
      if (evidence === undefined) continue;
      const source = row(evidence, [
        "messageId",
        "executionTurnId",
        "revision",
        "excerpt",
        "truncated",
        "conversationId",
        "conversationTitle",
      ]);
      if (
        typeof source.messageId !== "string" ||
        !source.messageId ||
        (source.executionTurnId !== undefined && (typeof source.executionTurnId !== "string" || !source.executionTurnId || source.executionTurnId.length > 256)) ||
        typeof source.excerpt !== "string" ||
        source.excerpt.length > 8000 ||
        typeof source.truncated !== "boolean" ||
        (source.conversationId !== undefined &&
          (typeof source.conversationId !== "string" ||
            !/^[a-zA-Z0-9_-]{1,256}$/u.test(source.conversationId)))
      )
        return false;
      if (source.conversationTitle !== undefined && (typeof source.conversationTitle !== "string" || source.conversationTitle.length > 512)) return false;
      revision(source.revision);
    }
    if (record.supportingSource !== undefined && (record.source === undefined || (record.scope as MemoryScope).kind !== "group")) return false;
    if (record.shareFrom !== undefined) {
      if ((record.scope as MemoryScope).kind !== "group" || record.state !== "candidate") return false;
      const target = row(record.shareFrom, ["id", "revision"]);
      parseMemoryId(target.id);
      revision(target.revision);
    }
    if (record.replaces !== undefined) {
      const target = row(record.replaces, ["id", "revision"]);
      parseMemoryId(target.id);
      revision(target.revision);
    }
    return true;
  } catch {
    return false;
  }
}
function isSettings(value: unknown): value is MemorySettings {
  try {
    const settings = row(value, ["revision", "recall", "suggestions", "autoRememberPreferences", "useUserMemory"]);
    if (settings.revision !== null) revision(settings.revision);
    return typeof settings.recall === "boolean" && typeof settings.suggestions === "boolean" && (settings.autoRememberPreferences === undefined || typeof settings.autoRememberPreferences === "boolean") && (settings.useUserMemory === undefined || typeof settings.useUserMemory === "boolean");
  } catch {
    return false;
  }
}
export function isMemoryPage(value: unknown): value is MemoryPage {
  try {
    const page = row(value, ["kind", "scope", "records", "history", "settings"]);
    const scope = parseMemoryScope(page.scope);
    const matches = (record: unknown) =>
      isMemoryRecord(record) && record.scope.kind === scope.kind && record.scope.id === scope.id;
    return (
      page.kind === "assistant.memory-page" &&
      Array.isArray(page.records) &&
      page.records.length <= 5000 &&
      page.records.every(matches) &&
      new Set(page.records.map((record) => (record as MemoryRecord).id)).size ===
        page.records.length &&
      Array.isArray(page.history) &&
      page.history.length <= 20 &&
      page.history.every(matches) &&
      (page.settings === undefined || isSettings(page.settings))
    );
  } catch {
    return false;
  }
}
export function isMemoryMutation(value: unknown): value is MemoryMutationResult {
  try {
    const result = row(value, ["kind", "record", "current", "settings"]);
    if (result.kind === "assistant.memory.saved") {
      row(value, ["kind", "record"]);
      return isMemoryRecord(result.record);
    }
    if (result.kind === "assistant.memory.conflict") {
      row(value, ["kind", "current"]);
      return result.current === null || isMemoryRecord(result.current);
    }
    if (
      result.kind === "assistant.memory-settings.saved" ||
      result.kind === "assistant.memory-settings.conflict"
    ) {
      row(value, ["kind", "settings"]);
      return isSettings(result.settings);
    }
    return false;
  } catch {
    return false;
  }
}

export function createAssistantMemory(port?: AssistantMemoryPort): AssistantMemoryPort {
  function requirePort(): AssistantMemoryPort {
    if (!port) throw new Error("Memory is unavailable");
    return port;
  }
  return {
    used: (request) => requirePort().used(parseReadUsedMemoryRequest(request)),
    read: (request) => requirePort().read(parseReadMemoriesRequest(request)),
    save: (request) => requirePort().save(parseSaveMemoryRequest(request)),
    decide: (request) => requirePort().decide(parseDecideMemoryRequest(request)),
    configure: (request) => requirePort().configure(parseConfigureMemoryRequest(request)),
  };
}

export function parseReadUsedMemoryRequest(value: unknown): ReadUsedMemoryRequest {
  const record = row(value, ["sessionId", "turnId"]);
  for (const key of ["sessionId", "turnId"])
    if (typeof record[key] !== "string" || !record[key] || (record[key] as string).length > 256)
      throw new Error("Invalid memory execution reference");
  return { sessionId: record.sessionId as string, turnId: record.turnId as string };
}
export function isUsedMemory(value: unknown): value is UsedMemory {
  try {
    const result = row(value, ["kind", "available", "records"]);
    return (
      result.kind === "assistant.memory-use" &&
      typeof result.available === "boolean" &&
      Array.isArray(result.records) &&
      result.records.length <= 10 &&
      result.records.every(isMemoryRecord)
    );
  } catch {
    return false;
  }
}
