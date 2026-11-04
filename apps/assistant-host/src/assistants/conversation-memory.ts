import { createHash } from "node:crypto";
import type { CoreStore } from "@wanex/storage";
import { isMemoryRecord, type MemoryRecord } from "@wanex/assistant/memories";
import { recallAssistantMemories, readCurrentMemory } from "./memory.js";
import { memoryQuery } from "./memory-retrieval.js";

const PREFIX = "assistant.conversation-memory.";
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`)
      .join(",")}}`;
  return JSON.stringify(value);
}
const hash = (value: unknown) => createHash("sha256").update(canonical(value)).digest("hex");

export async function prepareConversationMemory(
  storage: CoreStore,
  assistantId: string,
  revision: number,
  text: string,
) {
  const query = memoryQuery(text);
  const records = await recallAssistantMemories(storage, assistantId, query);
  const value = {
    assistantId,
    revision,
    querySha256: hash(query),
    records: records.map((record) => ({
      id: record.id,
      revision: record.revision,
      text: record.text,
      state: record.state,
      updatedAt: record.updatedAt,
      scope: { ...record.scope },
      ...(record.source === undefined ? {} : { source: { ...record.source } }),
      ...(record.replaces === undefined ? {} : { replaces: { ...record.replaces } }),
    })),
  };
  const key = PREFIX + hash(value);
  await storage.compareAndApplyConfigMutations({
    conditions: [{ key, expectedRevision: null }],
    puts: [{ key, value }],
    deletes: [],
  });
  return key;
}

export async function readConversationMemory(
  storage: CoreStore,
  key: string,
  assistantId: string,
  revision: number,
) {
  if (!key.startsWith(PREFIX) || !/^[a-f0-9]{64}$/u.test(key.slice(PREFIX.length)))
    throw new Error("Invalid assistant memory reference");
  const entry = await storage.getConfigEntry(key);
  const value = entry?.value as Record<string, unknown> | undefined;
  if (
    !entry ||
    entry.revision !== 1 ||
    PREFIX + hash(entry.value) !== key ||
    value?.assistantId !== assistantId ||
    value.revision !== revision ||
    typeof value.querySha256 !== "string" ||
    !/^[a-f0-9]{64}$/u.test(value.querySha256) ||
    Object.keys(value).some(
      (key) => !["assistantId", "revision", "querySha256", "records"].includes(key),
    ) ||
    !Array.isArray(value.records) ||
    value.records.length > 10 ||
    !value.records.every(
      (record) =>
        isMemoryRecord(record) &&
        record.state === "saved" &&
        record.scope.kind === "assistant" &&
        record.scope.id === assistantId,
    ) ||
    Buffer.byteLength(JSON.stringify(value.records)) > 32768
  )
    throw new Error("Assistant memory evidence is missing or changed");
  const records = value.records as MemoryRecord[];
  return {
    records,
    condition: { key, expectedRevision: entry.revision, expectedValueDigest: hash(entry.value) },
    async verify() {
      for (const record of records) {
        const live = await readCurrentMemory(storage, record.scope, record.id);
        if (!live || live.state === "forgotten")
          throw new Error("Assistant memory was forgotten; start a new response");
      }
    },
  };
}
