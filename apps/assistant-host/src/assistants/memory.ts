import { assertKnowledgeProject, readKnowledgeProject, readProjectLink } from "./projects.js";
import { readUsedMemory } from "./memory-use.js";
import { relevantMemories } from "./memory-retrieval.js";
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
const scopeKey = (scope: MemoryScope) => digest([scope.kind, scope.id]) + ".";
const recordKey = (scope: MemoryScope, id: string) => PREFIX + scopeKey(scope) + id;
const versionKey = (scope: MemoryScope, id: string, revision: number) =>
  VERSION + scopeKey(scope) + id + "." + String(revision).padStart(12, "0");
function valueOf(record: MemoryRecord) {
  return {
    scope: { ...record.scope },
    id: record.id,
    text: record.text,
    state: record.state,
    ...(record.source === undefined ? {} : { source: { ...record.source } }),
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
  const candidate = { ...value, revision, updatedAt: entry.updatedAt };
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
  if (scope.kind === "assistant") {
    if (!(await readStoredAssistant(storage, scope.id)))
      throw new Error("Assistant is unavailable");
  } else if (scope.kind === "project") {
    if (!(await readKnowledgeProject(storage, scope.id)))
      throw new Error("Project knowledge is unavailable");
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
export async function readMemorySettings(
  storage: CoreStore,
  assistantId: string,
): Promise<MemorySettings> {
  const entry = await storage.getConfigEntry(SETTINGS + assistantId);
  if (entry === null) return { revision: null, recall: true, suggestions: false };
  const value = entry.value as Record<string, unknown>;
  if (
    value === null ||
    typeof value !== "object" ||
    Object.keys(value).some((key) => key !== "recall" && key !== "suggestions") ||
    typeof value.recall !== "boolean" ||
    typeof value.suggestions !== "boolean"
  )
    throw new Error("Invalid memory settings");
  return { revision: entry.revision, recall: value.recall, suggestions: value.suggestions };
}
async function sourceFor(
  storage: CoreStore,
  teams: TeamStore,
  scope: MemoryScope,
  messageId: string | undefined,
): Promise<MemorySource | undefined> {
  if (messageId === undefined) return undefined;
  const message = await teams.getTeamMessage(messageId);
  if (
    !message ||
    (scope.kind !== "group" && scope.kind !== "project") ||
    (scope.kind === "group"
      ? message.conversationId !== scope.id
      : (await readProjectLink(storage, teams, message.conversationId)).project?.id !== scope.id) ||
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
    ...(scope.kind === "project" ? { conversationId: message.conversationId } : {}),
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
): Promise<MemoryRecord | null> {
  const primary = changes[0]!;
  const conditions = changes.flatMap(({ previous, next }) => [
    { key: recordKey(next.scope, next.id), expectedRevision: previous?.revision ?? null },
    { key: versionKey(next.scope, next.id, next.revision), expectedRevision: null },
  ]);
  const puts = changes.flatMap(({ next }) => [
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
      return {
        kind: "assistant.memory-page",
        scope: request.scope,
        records,
        history,
        ...(request.scope.kind === "assistant"
          ? { settings: await readMemorySettings(storage, request.scope.id) }
          : {}),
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
        ...(source === undefined ? {} : { source }),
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
      const next = {
        ...current,
        revision: current.revision + 1,
        text: request.text ?? current.text,
        state: request.decision === "ignore" ? ("ignored" as const) : ("saved" as const),
      };
      if (request.replacement) {
        const target = await get(storage, request.scope, request.replacement.id);
        if (
          target?.state !== "saved" ||
          target.revision !== request.replacement.revision ||
          current.replaces?.id !== target.id
        )
          return { kind: "assistant.memory.conflict", current: target };
        const replacement = {
          ...target,
          text: next.text,
          ...(current.source === undefined ? {} : { source: current.source }),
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
      await assertScope(storage, teams, { kind: "assistant", id: request.assistantId });
      const result = await storage.compareAndApplyConfigMutations({
        conditions: [
          { key: SETTINGS + request.assistantId, expectedRevision: request.expectedRevision },
        ],
        puts: [
          {
            key: SETTINGS + request.assistantId,
            value: { recall: request.recall, suggestions: request.suggestions },
          },
        ],
        deletes: [],
      });
      return {
        kind:
          result.kind === "applied"
            ? "assistant.memory-settings.saved"
            : "assistant.memory-settings.conflict",
        settings: await readMemorySettings(storage, request.assistantId),
      };
    },
  };
}

export async function proposeGroupMemory(
  storage: CoreStore,
  teams: TeamStore,
  input: {
    conversationId: string;
    assistantId: string;
    sourceMessageId: string;
    id: string;
    text: string;
    replaces?: { id: string; revision: number };
  },
): Promise<MemoryRecord> {
  const scope: MemoryScope = { kind: "group", id: input.conversationId };
  await assertScope(storage, teams, scope);
  if (!(await readMemorySettings(storage, input.assistantId)).suggestions)
    throw new Error("Memory suggestions are disabled");
  const source = await sourceFor(storage, teams, scope, input.sourceMessageId);
  if (
    !source ||
    (await storage.getConfigEntry(SUPPRESS + scopeKey(scope) + digest(source.messageId)))
  )
    throw new Error("This source was forgotten");
  const existing = await get(storage, scope, input.id);
  if (existing !== null) return existing;
  const records = await list(storage, scope);
  const text = memoryText(input.text);
  const duplicate = records.find(
    (record) => (record.state === "saved" || record.state === "candidate") && record.text === text,
  );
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
): Promise<MemoryRecord[]> {
  if (!(await readMemorySettings(storage, assistantId)).recall) return [];
  const scopes: MemoryScope[] = [
    { kind: "assistant", id: assistantId },
    { kind: "group", id: conversationId },
  ];
  const projectId =
    frozenProjectId === undefined
      ? (await readProjectLink(storage, teams, conversationId)).project?.id
      : frozenProjectId;
  if (projectId) {
    await assertKnowledgeProject(storage, projectId);
    scopes.push({ kind: "project", id: projectId });
  }
  const records: MemoryRecord[] = [];
  let bytes = 0;
  const collections = await Promise.all(
    scopes.map(async (scope) => {
      await assertScope(storage, teams, scope);
      return (await list(storage, scope)).filter((record) => record.state === "saved");
    }),
  );
  for (const record of relevantMemories(collections.flat(), query)) {
    if (records.length >= 10) break;
    const size = Buffer.byteLength(record.text);
    if (bytes + size > 16000) continue;
    bytes += size;
    records.push(record);
  }
  return records;
}

/** Ordinary conversations recall only this assistant's explicitly saved memory. */
export async function recallAssistantMemories(storage: CoreStore, assistantId: string, query: string): Promise<MemoryRecord[]> {
  if (!(await readMemorySettings(storage, assistantId)).recall) return [];
  const records: MemoryRecord[] = [];
  let bytes = 0;
  let evidenceBytes = 2;
  for (const record of relevantMemories((await list(storage, { kind: "assistant", id: assistantId })).filter(record => record.state === "saved"), query)) {
    if (records.length >= 10) break;
    const size = Buffer.byteLength(record.text);
    const evidenceSize = Buffer.byteLength(JSON.stringify(record)) + 1;
    if (bytes + size > 16000 || evidenceBytes + evidenceSize > 32768) continue;
    bytes += size;
    evidenceBytes += evidenceSize;
    records.push(record);
  }
  return records;
}

export async function readCurrentMemory(
  storage: CoreStore,
  scope: MemoryScope,
  id: string,
): Promise<MemoryRecord | null> {
  return get(storage, scope, id);
}
