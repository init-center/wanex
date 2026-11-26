import { readGroupFolderLink } from "./group-folders.js";
import { readConversationFolder, assertConversationFolder } from "../directories/catalog.js";
import { readUsedMemory } from "./memory-use.js";
import { personalMemoryContext } from "./memory-topics.js";
import { generalMemoryPreference } from "./memory-retrieval.js";
import { rankMemories, type LocalMemoryRanker } from "./local-memory-ranker.js";
import { createHash } from "node:crypto";
import {
  isMemoryRecord,
  memoryText,
  parseConfigureMemoryRequest,
  parseDecideMemoryRequest,
  parseMemoryScope,
  parseReadMemoriesRequest,
  parseSaveMemoryRequest,
  type AssistantMemoryPort,
  type MemoryRecord,
  type MemoryPreferenceKind,
  type MemoryScope,
  type MemorySettings,
  type MemorySource,
} from "@wanex/assistant/memories";
import type { ConfigEntryRecord, CoreStore } from "@wanex/storage";
import type { TeamStore } from "@wanex/storage/team";
import { readStoredAssistant } from "./store.js";

const PREFIX = "assistant.memory.record.";
const VERSION = "assistant.memory.version.";
const SETTINGS = "assistant.memory.settings.";
const SUPPRESS = "assistant.memory.suppressed.";
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
// Version-one storage identity stays stable; the public concept is a folder.
const storedScope = (scope: MemoryScope) => ({ kind: scope.kind === "folder" ? "project" : scope.kind, id: scope.id });
const scopeKey = (scope: MemoryScope) => digest([storedScope(scope).kind, scope.id]) + ".";
const recordKey = (scope: MemoryScope, id: string) => PREFIX + scopeKey(scope) + id;
const versionKey = (scope: MemoryScope, id: string, revision: number) =>
  VERSION + scopeKey(scope) + id + "." + String(revision).padStart(12, "0");
export function decodeStoredMemory(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>, scope = record.scope as Record<string, unknown> | undefined;
  return scope?.kind === "project" ? { ...record, scope: { ...scope, kind: "folder" } } : value;
}
function valueOf(record: MemoryRecord) {
  return {
    scope: storedScope(record.scope),
    id: record.id,
    text: record.text,
    state: record.state,
    ...(record.shareFrom ? { shareFrom: { ...record.shareFrom } } : {}),
    ...(record.reviewPreference ? { reviewPreference: true } : {}),
    ...(record.preferenceKind ? { preferenceKind: record.preferenceKind } : {}),
    ...(record.applicability === undefined ? {} : { applicability: record.applicability }),
    ...(record.source === undefined ? {} : { source: { ...record.source } }),
    ...(record.supportingSource === undefined ? {} : { supportingSource: { ...record.supportingSource } }),
    ...(record.replaces === undefined ? {} : { replaces: { ...record.replaces } }),
  };
}
function fromEntry(
  entry: ConfigEntryRecord,
  scope: MemoryScope,
  revision = entry.revision,
): MemoryRecord {
  const value = entry.value;
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid saved memory");
  const candidate = decodeStoredMemory({ ...value, revision, updatedAt: entry.updatedAt });
  if (
    !isMemoryRecord(candidate) ||
    candidate.scope.kind !== scope.kind ||
    candidate.scope.id !== scope.id
  )
    throw new Error("Memory scope or evidence changed");
  if (
    entry.key !== recordKey(scope, candidate.id) &&
    entry.key !== versionKey(scope, candidate.id, revision)
  )
    throw new Error("Memory identity changed");
  return candidate;
}
async function assertScope(
  storage: CoreStore,
  teams: TeamStore,
  scope: MemoryScope,
): Promise<void> {
  parseMemoryScope(scope);
  if (scope.kind === "user") { if (scope.id !== "self") throw new Error("User memory is unavailable"); }
  else if (scope.kind === "assistant") {
    if (!(await readStoredAssistant(storage, scope.id)))
      throw new Error("Assistant is unavailable");
  } else if (scope.kind === "folder") {
    if (!(await readConversationFolder(storage, scope.id)))
      throw new Error("Folder is unavailable");
  } else if ((await teams.getTeamConversation(scope.id))?.principalId !== "assistant-host-team")
    throw new Error("Group memory is unavailable");
}
async function list(storage: CoreStore, scope: MemoryScope): Promise<MemoryRecord[]> {
  const records: MemoryRecord[] = [];
  let afterKey: string | undefined;
  for (;;) {
    const entries = await storage.listConfigEntries({
      prefix: PREFIX + scopeKey(scope),
      limit: 100,
      ...(afterKey === undefined ? {} : { afterKey }),
    });
    records.push(...entries.map((entry) => fromEntry(entry, scope)));
    if (entries.length < 100)
      return records.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
    if (records.length > 5000) throw new Error("Memory collection exceeds its reading limit");
    afterKey = entries.at(-1)!.key;
  }
}
async function get(
  storage: CoreStore,
  scope: MemoryScope,
  id: string,
): Promise<MemoryRecord | null> {
  const entry = await storage.getConfigEntry(recordKey(scope, id));
  return entry === null ? null : fromEntry(entry, scope);
}
function settingsKey(scope: MemoryScope): string { return SETTINGS + (scope.kind === "assistant" ? scope.id : `${scope.kind}.${scope.id}`); }
export async function readMemorySettings(storage: CoreStore, assistantId: string): Promise<MemorySettings> {
  return readScopedMemorySettings(storage, { kind: "assistant", id: assistantId });
}
export async function readScopedMemorySettings(storage: CoreStore, scope: MemoryScope): Promise<MemorySettings> {
  const entry = await storage.getConfigEntry(settingsKey(scope));
  if (entry === null) return { revision: null, recall: true, suggestions: scope.kind === "group", ...(scope.kind === "assistant" || scope.kind === "group" ? { useUserMemory: scope.kind === "assistant" } : {}) };
  const value = entry.value as Record<string, unknown>;
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !["recall", "suggestions", "autoRememberPreferences", "useUserMemory"].includes(key)) || typeof value.recall !== "boolean" || typeof value.suggestions !== "boolean" || (value.autoRememberPreferences !== undefined && typeof value.autoRememberPreferences !== "boolean") || value.useUserMemory !== undefined && typeof value.useUserMemory !== "boolean") throw new Error("Invalid memory settings");
  return { revision: entry.revision, recall: value.recall, suggestions: value.suggestions,
    ...(value.autoRememberPreferences === true ? { autoRememberPreferences: true } : {}),
    ...(scope.kind === "assistant" || scope.kind === "group" ? { useUserMemory: value.useUserMemory === undefined ? scope.kind === "assistant" : value.useUserMemory as boolean } : {}) };
}
export async function sourceFor(
  storage: CoreStore,
  teams: TeamStore,
  scope: MemoryScope,
  messageId: string | undefined,
): Promise<MemorySource | undefined> {
  if (messageId === undefined) return undefined;
  const message = await teams.getTeamMessage(messageId);
  if (
    !message ||
    (scope.kind !== "group" && scope.kind !== "folder") ||
    (scope.kind === "group"
      ? message.conversationId !== scope.id
      : (await readGroupFolderLink(storage, teams, message.conversationId)).folder?.id !== scope.id) ||
    !["visible", "routed", "admitted"].includes(message.state)
  )
    throw new Error("Memory source is outside this group");
  const text = message.content
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n");
  let end = Math.min(text.length, 8000);
  if (end < text.length && /[\uD800-\uDBFF]/u.test(text[end - 1]!)) end--;
  return {
    messageId,
    conversationId: message.conversationId,
    revision: message.revision,
    excerpt: text.slice(0, end),
    truncated: text.length > end,
  };
}
async function memorySources(storage: CoreStore, record: MemoryRecord): Promise<MemorySource[]> {
  const sources = new Map<string, MemorySource>();
  if (record.source) sources.set(record.source.messageId, record.source);
  let afterKey: string | undefined;
  let count = 0;
  for (;;) {
    const entries = await storage.listConfigEntries({
      prefix: VERSION + scopeKey(record.scope) + record.id + ".",
      limit: 100,
      ...(afterKey === undefined ? {} : { afterKey }),
    });
    for (const entry of entries) {
      if (entry.revision !== 1) throw new Error("Memory provenance evidence changed");
      const revision = Number(entry.key.split(".").at(-1));
      const source = fromEntry(entry, record.scope, revision).source;
      if (source) sources.set(source.messageId, source);
    }
    count += entries.length;
    if (sources.size > 128 || count > 5000)
      throw new Error("Memory provenance exceeds its maintenance limit");
    if (entries.length < 100) return [...sources.values()];
    afterKey = entries.at(-1)!.key;
  }
}

async function persist(
  storage: CoreStore,
  changes: readonly { previous: MemoryRecord | null; next: MemoryRecord }[],
  suppress: readonly MemorySource[] = [],
  fence: readonly { key: string; expectedRevision: number | null }[] = [],
  preferenceSetting?: { key: string; value: { recall: boolean; suggestions: boolean; autoRememberPreferences: boolean } },
): Promise<MemoryRecord | null> {
  const primary = changes[0]!;
  const conditions = [...fence, ...changes.flatMap(({ previous, next }) => [
    { key: recordKey(next.scope, next.id), expectedRevision: previous?.revision ?? null },
    { key: versionKey(next.scope, next.id, next.revision), expectedRevision: null },
  ])];
  const puts: { key: string; value: import("@wanex/protocol").JsonValue }[] = changes.flatMap(({ next }) => [
    { key: recordKey(next.scope, next.id), value: valueOf(next) },
    { key: versionKey(next.scope, next.id, next.revision), value: valueOf(next) },
  ]);
  for (const source of suppress) {
    const key = SUPPRESS + scopeKey(primary.next.scope) + digest(source.messageId);
    const existing = await storage.getConfigEntry(key);
    conditions.push({ key, expectedRevision: existing?.revision ?? null });
    if (existing === null)
      puts.push({
        key,
        value: {
          scope: { ...primary.next.scope },
          id: primary.next.id,
          text: "",
          state: "forgotten",
          source: { ...source },
        },
      });
  }
  if (preferenceSetting) puts.push(preferenceSetting);
  const result = await storage.compareAndApplyConfigMutations({ conditions, puts, deletes: [] });
  if (result.kind !== "applied") return null;
  return fromEntry(
    result.entries.find((entry) => entry.key === recordKey(primary.next.scope, primary.next.id))!,
    primary.next.scope,
  );
}

export function createStoredAssistantMemory(
  storage: CoreStore,
  teams: TeamStore,
): AssistantMemoryPort {
  return {
    used: (request) => readUsedMemory(storage, teams, request),
    async read(input) {
      const request = parseReadMemoriesRequest(input);
      await assertScope(storage, teams, request.scope);
      const records =
        request.recordId === undefined
          ? await list(storage, request.scope)
          : [await get(storage, request.scope, request.recordId)].filter(
              (record): record is MemoryRecord => record !== null,
            );
      const history: MemoryRecord[] = [];
      const current = records[0];
      if (request.recordId && current && current.state !== "forgotten") {
        const start = Math.max(1, current.revision - 19);
        for (let revision = current.revision - 1; revision >= start; revision--) {
          const entry = await storage.getConfigEntry(
            versionKey(request.scope, request.recordId, revision),
          );
          if (entry === null || entry.revision !== 1)
            throw new Error("Memory revision evidence is missing");
          history.push(fromEntry(entry, request.scope, revision));
        }
      }
      if (request.conversationId !== undefined) {
        return {
          kind: "assistant.memory-page",
          scope: request.scope,
          records: records.filter(record =>
            record.source?.conversationId === request.conversationId &&
            (record.state === "saved" || record.state === "candidate" || record.state === "forgotten"),
          ).slice(0, 8),
          history: [],
          settings: await readScopedMemorySettings(storage, request.scope),
        };
      }
      return {
        kind: "assistant.memory-page",
        scope: request.scope,
        records,
        history,
        settings: await readScopedMemorySettings(storage, request.scope),
      };
    },
    async save(input) {
      const request = parseSaveMemoryRequest(input);
      await assertScope(storage, teams, request.scope);
      const current = await get(storage, request.scope, request.id);
      const alreadySaved = (record: MemoryRecord | null) =>
        record !== null &&
        record.revision === (request.expectedRevision ?? 0) + 1 &&
        record.text === request.text &&
        record.state === request.state &&
        (request.sourceMessageId === undefined ||
          record.source?.messageId === request.sourceMessageId);
      if (alreadySaved(current)) return { kind: "assistant.memory.saved", record: current! };
      if (
        (current?.revision ?? null) !== request.expectedRevision ||
        (request.state === "forgotten" && current === null)
      )
        return { kind: "assistant.memory.conflict", current };
      if (current && current.state !== "saved" && request.state === "saved")
        throw new Error("Confirm a candidate through its review decision");
      if (request.undo && current?.state === "saved" && current.revision > 1) {
        const previous = await storage.getConfigEntry(versionKey(request.scope, current.id, current.revision - 1));
        if (!previous) throw new Error("Previous memory revision is unavailable");
        const prior = fromEntry(previous, request.scope, current.revision - 1);
        if (prior.state === "saved") {
          const restored = await persist(storage, [{ previous: current, next: { ...prior, revision: current.revision + 1 } }],
            current.source && current.source.messageId !== prior.source?.messageId ? [current.source] : []);
          return restored ? { kind: "assistant.memory.saved", record: restored }
            : { kind: "assistant.memory.conflict", current: await get(storage, request.scope, request.id) };
        }
      }
      const source =
        request.sourceMessageId === undefined
          ? current?.source
          : await sourceFor(storage, teams, request.scope, request.sourceMessageId);
      const next: MemoryRecord = {
        scope: request.scope,
        id: request.id,
        revision: (current?.revision ?? 0) + 1,
        text: request.text,
        state: request.state,
        updatedAt: 0,
        ...preference(request.scope, request.text),
        ...(source === undefined ? {} : { source }),
        ...(request.sourceMessageId !== undefined || current?.supportingSource === undefined ? {} : { supportingSource: current.supportingSource }),
      };
      const record = await persist(
        storage,
        [{ previous: current, next }],
        request.state === "forgotten" && current ? await memorySources(storage, current) : [],
      );
      if (record !== null) return { kind: "assistant.memory.saved", record };
      const latest = await get(storage, request.scope, request.id);
      return alreadySaved(latest)
        ? { kind: "assistant.memory.saved", record: latest! }
        : { kind: "assistant.memory.conflict", current: latest };
    },
    async decide(input) {
      const request = parseDecideMemoryRequest(input);
      await assertScope(storage, teams, request.scope);
      const current = await get(storage, request.scope, request.id);
      if (
        !current ||
        current.state !== "candidate" ||
        current.revision !== request.expectedRevision
      )
        return { kind: "assistant.memory.conflict", current };
      const fences: { key: string; expectedRevision: number | null }[] = [];
      if (current.shareFrom && request.decision !== "ignore") {
        const personalScope = { kind: "user", id: "self" } as const;
        const personal = await readScopedMemorySettings(storage, personalScope);
        const group = await readScopedMemorySettings(storage, request.scope);
        const original = await get(storage, personalScope, current.shareFrom.id);
        if (request.text !== undefined || !personal.recall || !group.recall || !group.useUserMemory ||
            original?.state !== "saved" || original.revision !== current.shareFrom.revision || original.text !== current.text)
          return { kind: "assistant.memory.conflict", current };
        fences.push(
          { key: recordKey(personalScope, original.id), expectedRevision: original.revision },
          { key: settingsKey(request.scope), expectedRevision: group.revision },
          { key: settingsKey(personalScope), expectedRevision: personal.revision },
        );
      }
      let preferenceSetting: { key: string; value: { recall: boolean; suggestions: boolean; autoRememberPreferences: boolean } } | undefined;
      if (request.enableAutomatic) {
        const settings = await readScopedMemorySettings(storage, request.scope);
        if (request.scope.kind !== "user" || !current.reviewPreference || current.replaces || !settings.recall ||
            !settings.suggestions || settings.revision !== request.enableAutomatic.settingsRevision)
          return { kind: "assistant.memory.conflict", current };
        const key = settingsKey(request.scope);
        fences.push({ key, expectedRevision: settings.revision });
        preferenceSetting = { key, value: { recall: true, suggestions: false, autoRememberPreferences: true } };
      }
      const { reviewPreference: _reviewPreference, shareFrom: _shareFrom, ...reviewed } = current;
      const next = {
        ...reviewed,
        revision: current.revision + 1,
        text: request.text ?? current.text,
        state: request.decision === "ignore" ? ("ignored" as const) : ("saved" as const),
        ...preference(request.scope, request.text ?? current.text, request.text === undefined ? current.preferenceKind : undefined),
      };
      if (request.replacement) {
        const target = await get(storage, request.scope, request.replacement.id);
        if (
          target?.state !== "saved" ||
          target.revision !== request.replacement.revision ||
          current.replaces?.id !== target.id
        )
          return { kind: "assistant.memory.conflict", current: target };
        const { applicability: _priorApplicability, preferenceKind: _priorPreferenceKind, supportingSource: _priorSupport, ...original } = target;
        const replacement = {
          ...original,
          ...preference(request.scope, next.text),
          text: next.text,
          ...(current.source === undefined ? {} : { source: current.source }),
          ...(current.supportingSource === undefined ? {} : { supportingSource: current.supportingSource }),
          revision: target.revision + 1,
        };
        const record = await persist(storage, [
          { previous: target, next: replacement },
          { previous: current, next: { ...next, state: "accepted", text: "" } },
        ]);
        return record === null
          ? {
              kind: "assistant.memory.conflict",
              current: await get(storage, request.scope, target.id),
            }
          : { kind: "assistant.memory.saved", record };
      }
      if (current.replaces && request.decision !== "ignore")
        return { kind: "assistant.memory.conflict", current };
      const record = await persist(
        storage,
        [{ previous: current, next }],
        request.decision === "ignore" && current.source ? [current.source] : [],
        fences,
        preferenceSetting,
      );
      return record === null
        ? {
            kind: "assistant.memory.conflict",
            current: await get(storage, request.scope, request.id),
          }
        : { kind: "assistant.memory.saved", record };
    },
    async configure(input) {
      const request = parseConfigureMemoryRequest(input);
      await assertScope(storage, teams, request.scope);
      const result = await storage.compareAndApplyConfigMutations({
        conditions: [
          { key: settingsKey(request.scope), expectedRevision: request.expectedRevision },
        ],
        puts: [
          {
            key: settingsKey(request.scope),
            value: { recall: request.recall, suggestions: request.suggestions, ...(request.autoRememberPreferences === undefined ? {} : { autoRememberPreferences: request.autoRememberPreferences }), ...(request.useUserMemory === undefined ? {} : { useUserMemory: request.useUserMemory }) },
          },
        ],
        deletes: [],
      });
      return {
        kind:
          result.kind === "applied"
            ? "assistant.memory-settings.saved"
            : "assistant.memory-settings.conflict",
        settings: await readScopedMemorySettings(storage, request.scope),
      };
    },
  };
}

function preference(scope: MemoryScope, text: string, inferred?: MemoryPreferenceKind) {
  // Folder notes are topic-specific evidence, even if a sentence resembles a preference.
  const kind = scope.kind === "folder" ? undefined : inferred ?? generalMemoryPreference(text);
  return kind ? { applicability: "general" as const, preferenceKind: kind } : {};
}

function groupMemoryTextKey(text: string): string {
  return text.normalize("NFKC").trim().replace(/\s+/gu, " ").replace(/[。.!！]+$/u, "");
}

export async function proposeGroupMemory(
  storage: CoreStore,
  teams: TeamStore,
  input: {
    conversationId: string;
    sourceMessageId: string;
    supportingMessage?: { id: string; revision: number };
    text: string;
    replaces?: { id: string; revision: number };
  },
): Promise<MemoryRecord> {
  const scope: MemoryScope = { kind: "group", id: input.conversationId };
  await assertScope(storage, teams, scope);
  if (!(await readScopedMemorySettings(storage, scope)).suggestions)
    throw new Error("Memory suggestions are disabled");
  const source = await sourceFor(storage, teams, scope, input.sourceMessageId);
  if (!source) throw new Error("Memory source is unavailable");
  const supportingSource = await sourceFor(storage, teams, scope, input.supportingMessage?.id);
  if (input.supportingMessage && (supportingSource?.revision !== input.supportingMessage.revision ||
      input.supportingMessage.id === input.sourceMessageId)) throw new Error("Memory evidence has changed");
  const text = memoryText(input.text);
  const key = groupMemoryTextKey(text);
  const id = "mem_group_" + digest(supportingSource
    ? ["decision", source.messageId, supportingSource.messageId, input.replaces?.id ?? null]
    : ["proposal", key, input.replaces?.id ?? null]);
  return proposeMemoryCandidate(storage, scope, source, {
    ...input, id, text, ...(supportingSource === undefined ? {} : { supportingSource }),
  });
}

export async function proposeMemoryCandidate(storage: CoreStore, scope: MemoryScope, source: MemorySource, input: {
  id: string; text: string; supportingSource?: MemorySource; replaces?: { id: string; revision: number };
}): Promise<MemoryRecord> {
  if (
    (await storage.getConfigEntry(SUPPRESS + scopeKey(scope) + digest(source.messageId)))
  )
    throw new Error("This source was forgotten");
  const existing = await get(storage, scope, input.id);
  if (existing !== null) return existing;
  const records = await list(storage, scope);
  const text = memoryText(input.text);
  const duplicate = records.find(record => (record.state === "saved" || record.state === "candidate") &&
    (scope.kind === "group" ? groupMemoryTextKey(record.text) === groupMemoryTextKey(text) : record.text === text));
  if (duplicate) return duplicate;
  if (records.filter((record) => record.state === "candidate").length >= 50)
    throw new Error("Review pending memory suggestions first");
  if (
    input.replaces &&
    !records.some(
      (record) =>
        record.id === input.replaces!.id &&
        record.revision === input.replaces!.revision &&
        record.state === "saved",
    )
  )
    throw new Error("Memory to replace has changed");
  const next: MemoryRecord = {
    scope,
    id: input.id,
    revision: 1,
    text,
    state: "candidate",
    source,
    ...(input.supportingSource === undefined ? {} : { supportingSource: input.supportingSource }),
    updatedAt: 0,
    ...(input.replaces === undefined ? {} : { replaces: input.replaces }),
  };
  const saved = await persist(storage, [{ previous: null, next }]);
  if (!saved) {
    const replay = await get(storage, scope, input.id);
    if (replay) return replay;
    throw new Error("Memory proposal conflicted");
  }
  return saved;
}

export async function recallMemories(
  storage: CoreStore,
  teams: TeamStore,
  assistantId: string,
  conversationId: string,
  query: string,
  frozenProjectId?: string | null,
  ranker?: LocalMemoryRanker,
): Promise<MemoryRecord[]> {
  const scopes: MemoryScope[] = [
    { kind: "group", id: conversationId },
  ];
  const projectId =
    frozenProjectId === undefined
      ? (await readGroupFolderLink(storage, teams, conversationId)).folder?.id
      : frozenProjectId;
  if (projectId) {
    await assertConversationFolder(storage, projectId);
    scopes.push({ kind: "folder", id: projectId });
  }
  const groupSettings = await readScopedMemorySettings(storage, { kind: "group", id: conversationId });
  if (!groupSettings.recall) return [];
  if (groupSettings.useUserMemory && (await readMemorySettings(storage, assistantId)).useUserMemory && (await readScopedMemorySettings(storage, { kind: "user", id: "self" })).recall) scopes.push({ kind: "user", id: "self" });
  const records: MemoryRecord[] = [];
  let bytes = 0;
  const collections = await Promise.all(
    scopes.map(async (scope) => {
      await assertScope(storage, teams, scope);
      return (await list(storage, scope)).filter((record) => record.state === "saved");
    }),
  );
  for (const record of await rankMemories(collections.flat(), query, ranker)) {
    if (records.length >= 10) break;
    const size = Buffer.byteLength(record.text);
    if (bytes + size > 16000) continue;
    bytes += size;
    records.push(record);
  }
  return records;
}

/** User memory is shared deliberately; assistant memory remains private. */
export async function conversationMemoryScopes(storage: CoreStore, assistantId: string | null): Promise<MemoryScope[]> {
  const own = assistantId ? await readMemorySettings(storage, assistantId) : undefined;
  const user = await readScopedMemorySettings(storage, { kind: "user", id: "self" });
  const scopes: MemoryScope[] = [];
  if (assistantId && own?.recall) scopes.push({ kind: "assistant", id: assistantId });
  if (user.recall && (!own || own.useUserMemory)) scopes.push({ kind: "user", id: "self" });
  return scopes;
}

export async function listSavedConversationMemories(storage: CoreStore, scopes: readonly MemoryScope[]): Promise<MemoryRecord[]> {
  return (await Promise.all(scopes.map(scope => list(storage, scope))))
    .flat().filter(record => record.state === "saved");
}

export async function recallAssistantMemories(
  storage: CoreStore, assistantId: string | null, query: string, ranker?: LocalMemoryRanker,
) {
  const records: MemoryRecord[] = [];
  let bytes = 0, evidenceBytes = 2;
  const available = await listSavedConversationMemories(storage, await conversationMemoryScopes(storage, assistantId));
  const ranked = await rankMemories(available, query, ranker);
  const profile = personalMemoryContext(available);
  const supplemental = profile.filter(record => !ranked.includes(record));
  // Reserve space for the profile independently of the number of topical matches.
  for (const record of new Set([...profile, ...ranked])) {
    if (records.length >= 10) break;
    const size = Buffer.byteLength(record.text), evidenceSize = Buffer.byteLength(JSON.stringify(record)) + 1;
    if (bytes + size > 16000 || evidenceBytes + evidenceSize > 32768) continue;
    bytes += size; evidenceBytes += evidenceSize; records.push(record);
  }
  return {
    records,
    personalContextIds: records.filter(record => supplemental.includes(record)).map(record => record.id),
  };
}

export async function readCurrentMemory(
  storage: CoreStore,
  scope: MemoryScope,
  id: string,
): Promise<MemoryRecord | null> {
  return get(storage, scope, id);
}

export async function applyConversationMemory(storage: CoreStore, scope: MemoryScope, input: {
  source: MemorySource;
  supportingSource?: MemorySource | undefined;
  settings: MemorySettings;
  personal?: MemorySettings | undefined;
  id: string;
  text: string;
  state: "saved" | "candidate" | "forgotten";
  reviewPreference: boolean;
  preferenceKind?: MemoryPreferenceKind;
  shareFrom?: { id: string; revision: number };
  target?: { id: string; revision: number };
}): Promise<"saved" | "candidate" | "forgotten" | "skipped"> {
  const { source, supportingSource, settings, personal, id, text, state, target } = input;
  const suppressionKey = SUPPRESS + scopeKey(scope) + digest(source.messageId);
  const fence = [
    { key: settingsKey(scope), expectedRevision: settings.revision },
    { key: suppressionKey, expectedRevision: null },
    ...(personal ? [{ key: settingsKey({ kind: "user", id: "self" }), expectedRevision: personal.revision }] : []),
  ];
  if (await storage.getConfigEntry(suppressionKey)) return "skipped";
  const records = await list(storage, scope);
  const current = target ? records.find(record => record.id === target.id) : undefined;
  if (current?.source?.messageId === source.messageId && current.state === state && current.text === text) return state;
  if (target && (current?.state !== "saved" || current.revision !== target.revision)) throw new Error("Memory changed; look it up again");
  if (records.some(record => record.id === id)) return "skipped";
  const duplicate = records.find(record => record.id !== current?.id &&
    (record.state === "saved" || record.state === "candidate") &&
    groupMemoryTextKey(record.text) === groupMemoryTextKey(text));
  if (duplicate?.state === "saved" || (state === "candidate" && duplicate)) return "skipped";
  if (state === "candidate" && records.filter(record => record.state === "candidate").length >= 50) return "skipped";
  const next: MemoryRecord = {
    scope, id: current?.id ?? duplicate?.id ?? id, text, state, source, updatedAt: 0,
    revision: (current?.revision ?? duplicate?.revision ?? 0) + 1,
    ...(state === "saved" || state === "candidate" ? preference(scope, text, input.preferenceKind) : {}),
    ...(state === "candidate" && input.reviewPreference ? { reviewPreference: true } : {}),
    ...(input.shareFrom ? { shareFrom: input.shareFrom } : {}),
    ...(supportingSource === undefined ? {} : { supportingSource }),
  };
  const suppress = state === "forgotten" && current ? (await memorySources(storage, current)).filter(item => item.messageId !== source.messageId) : [];
  const changed = await persist(storage, [{ previous: current ?? duplicate ?? null, next }], suppress, fence);
  if (changed) return state;
  const replay = await get(storage, scope, next.id);
  if (replay?.source?.messageId === source.messageId && replay.state === state && replay.text === text) return state;
  throw new Error("Memory or its settings changed before saving");
}
