import { createHash } from "node:crypto";
import { isMemoryRecord, type MemoryRecord } from "@wanex/assistant/memories";
import { decodeStoredMemory } from "./memory.js";
import type { CoreStore } from "@wanex/storage";
import type { TeamParticipantRecord } from "@wanex/protocol";
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const memoryUsageKey = (sessionId: string, turnId: string) =>
  "assistant.memory.usage." + hash([sessionId, turnId]);
export async function readMemoryUsage(
  storage: CoreStore,
  member: TeamParticipantRecord,
  assistantId: string,
  turnId: string,
) {
  const key = memoryUsageKey(member.agentSessionId!, turnId);
  const entry = await storage.getConfigEntry(key);
  const value = entry?.value as Record<string, unknown> | undefined;
  const retrieval = value?.retrieval as Record<string, unknown> | undefined;
  if (
    !entry ||
    entry.revision !== 1 ||
    value?.assistantId !== assistantId ||
    value?.conversationId !== member.conversationId ||
    value?.sessionId !== member.agentSessionId ||
    value?.turnId !== turnId ||
    typeof value?.suggestions !== "boolean" ||
    retrieval?.version !== 1 || typeof retrieval.sourceMessageId !== "string" || !retrieval.sourceMessageId ||
    typeof retrieval.querySha256 !== "string" || !/^[a-f0-9]{64}$/u.test(retrieval.querySha256) ||
    (value.projectId !== undefined &&
      (typeof value.projectId !== "string" ||
        !/^prj_[a-f0-9]{64}$/u.test(value.projectId) ||
        !Number.isSafeInteger(value.projectLinkRevision) ||
        (value.projectLinkRevision as number) < 1)) ||
    !Array.isArray(value.records) ||
    value.records.length > 10 ||
    !value.records.map(decodeStoredMemory).every(
      (record) =>
        isMemoryRecord(record) &&
        record.state === "saved" &&
        ((record.scope.kind === "assistant" && record.scope.id === assistantId) ||
          (record.scope.kind === "group" && record.scope.id === member.conversationId) ||
          (record.scope.kind === "folder" && record.scope.id === value.projectId) ||
          (record.scope.kind === "user" && record.scope.id === "self" && value.userMemory === true)),
    )
  )
    throw new Error("Memory request evidence is missing or changed");
  const records = value.records.map(decodeStoredMemory) as MemoryRecord[];
  return {
    records,
    ...(typeof value.projectId === "string"
      ? { projectId: value.projectId, projectLinkRevision: value.projectLinkRevision as number }
      : {}),
    suggestions: value.suggestions,
    condition: { key, expectedRevision: entry.revision, expectedValueDigest: hash(entry.value) },
  };
}
