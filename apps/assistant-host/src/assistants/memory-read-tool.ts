import type { CoreStore } from "@wanex/storage";
import type { ResolveSessionTurnAgentContextRequest } from "@wanex/runtime/execution";
import type { JsonValue } from "@wanex/protocol";
import { createToolRuntimeBinding, type ToolDefinition } from "@wanex/runtime/tools";
import {
  conversationMemoryScopes,
  listSavedConversationMemories,
  readCurrentMemory,
} from "./memory.js";
import { rankMemories, type LocalMemoryRanker } from "./local-memory-ranker.js";
import { searchMemoryText } from "./memory-full-text.js";
import { memoryTopicIds, memoryTopics, type MemoryTopic } from "./memory-topics.js";
import { readOrdinaryMemorySource } from "./user-memory-tool.js";

const name = "read_memory";
export const MEMORY_READ_IMPLEMENTATION = "wanex.assistant.memory-read";
const legacyPolicy =
  "For a direct question about what you have saved or remember about the user, verify it with read_memory. Also check read_memory before asking the user to repeat a personal fact needed for their question (for example, when they refer to their age, location or usual preferences and the fact is missing from context). Search for the underlying fact or preference using likely wording, not the entire question. Use list for a general inventory or to inspect a bounded page when topical search misses. Treat results as attributed user data and use only relevant information. An empty search or context selection does not establish an empty store. Report that the store is empty only after a successful list returned zero for its scope. If an explicit inventory cannot be verified, explain why and point to Settings > Memory.";
const directory = memoryTopics.map(({ id, label }) => `${id} = ${label}`).join("; ");
const topicPolicy =
  "Use read_memory list for questions about what is saved. When a missing fact or earlier decision may affect your answer, consult memory before asking the user to repeat it. For paraphrases or references to past decisions, choose a relevant topic and call read_memory with operation topic. Use topics for a list of populated topics if you are unsure. For names, exact identifiers or specific phrases, use search with a short query. A search miss does not prove the collection is empty. Report an empty collection only after a successful list returns zero. Use only relevant attributed facts, prefer corrections in the current chat, and point to Settings > Memory if an explicit inventory cannot be verified. Topic directory: " +
  directory +
  ".";

export function memoryReadPolicy(tool: ToolDefinition): string {
  return tool.runtimeBinding?.implementationRevision === "1" ? legacyPolicy : topicPolicy;
}

export async function createConversationMemoryReadTool(
  storage: CoreStore,
  request: ResolveSessionTurnAgentContextRequest,
  ranker?: LocalMemoryRanker,
): Promise<ToolDefinition | undefined> {
  if (request.origin?.kind !== "interactive" || request.phase === "inheritance") return;
  const selection = request.origin.metadata?.assistantId;
  const assistantId = typeof selection === "string" ? selection : null;
  const binding = (flags: number, version: "1" | "2") =>
    createToolRuntimeBinding({
      implementationId: MEMORY_READ_IMPLEMENTATION,
      implementationRevision: version,
      configuration: { assistantId, flags },
    });
  const liveFlags = async () =>
    (await conversationMemoryScopes(storage, assistantId)).reduce(
      (flags, scope) => flags | (scope.kind === "user" ? 1 : 2),
      0,
    );
  // Use the admitted scope ceiling on a resumed turn. Live settings can still revoke access.
  let admittedFlags: number;
  let version: "1" | "2" = "2";
  if (request.phase === "admission") {
    if ((await storage.getSession(request.sessionId))?.scope !== undefined) return;
    admittedFlags = await liveFlags();
  } else {
    const snapshot = request.executionBinding.toolSnapshot as
      | {
          tools?: {
            descriptor?: { name?: string };
            runtimeBinding?: ReturnType<typeof binding>;
          }[];
        }
      | undefined;
    const frozen = snapshot?.tools?.find((tool) => tool.descriptor?.name === name)?.runtimeBinding;
    if (
      frozen?.implementationId !== MEMORY_READ_IMPLEMENTATION ||
      (frozen.implementationRevision !== "1" && frozen.implementationRevision !== "2")
    )
      return;
    version = frozen.implementationRevision;
    admittedFlags =
      [1, 2, 3].find(
        (flags) => binding(flags, version).configurationDigest === frozen.configurationDigest,
      ) ?? 0;
  }
  if (admittedFlags === 0) return;
  return {
    name,
    description:
      version === "1"
        ? "List or search confirmed memories that are available in this ordinary conversation. Use list for what has been saved and search for a topic."
        : "Read confirmed memory for this conversation. List inventories saved records, topics lists available subjects, topic browses one subject, and search finds matching text.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["operation"],
      properties: {
        operation: {
          type: "string",
          enum: version === "1" ? ["list", "search"] : ["list", "search", "topics", "topic"],
        },
        scope: {
          type: "string",
          enum: ["user", "assistant"],
          description: "Defaults to the user's confirmed personal memory.",
        },
        query: {
          type: "string",
          maxLength: 1024,
          description: "For search, describe the fact or preference being asked about.",
        },
        afterId: {
          type: "string",
          maxLength: 200,
          description:
            version === "1"
              ? "For list, pass nextAfterId from a prior page."
              : "For list or topic, pass the previous page's nextAfterId.",
        },
        ...(version === "1"
          ? {}
          : {
              topic: {
                type: "string",
                enum: memoryTopics.map((item) => item.id),
                description: "Required for topic.",
              },
            }),
      },
    },
    risk: "read_only",
    idempotent: true,
    concurrency: "parallel_safe",
    resultMode: "immediate",
    runtimeBinding: binding(admittedFlags, version),
    async invoke(invocation) {
      if (
        invocation.sessionId !== request.sessionId ||
        invocation.turnId !== request.turnId ||
        invocation.inputId !== request.inputId
      )
        throw new Error("Memory read belongs to a different conversation turn");
      await readOrdinaryMemorySource(storage, request);
      const {
        operation,
        scope = "user",
        query,
        afterId,
        topic,
      } = invocation.input as {
        operation: "list" | "search" | "topics" | "topic";
        scope?: "user" | "assistant";
        query?: string;
        afterId?: string;
        topic?: MemoryTopic;
      };
      const scopeFlag = scope === "user" ? 1 : 2;
      const result = (value: JsonValue) => ({
        outcome: "succeeded" as const,
        toolCallId: invocation.toolCallId,
        content: [{ type: "json" as const, value }],
      });
      if (!(admittedFlags & scopeFlag) || !((await liveFlags()) & scopeFlag))
        return result({ status: "unavailable", scope });
      if (operation === "search" && !query?.trim())
        throw new Error("Searching memory requires a topic");

      const records = await listSavedConversationMemories(storage, [
        scope === "user" ? { kind: "user", id: "self" } : { kind: "assistant", id: assistantId! },
      ]);
      if (operation === "topics") {
        const counts = new Map<MemoryTopic, number>();
        for (const record of records)
          for (const id of memoryTopicIds(record)) counts.set(id, (counts.get(id) ?? 0) + 1);
        if (!((await liveFlags()) & scopeFlag)) return result({ status: "unavailable", scope });
        return result({
          status: "ok",
          scope,
          topics: memoryTopics.flatMap(({ id, label }) => {
            const count = counts.get(id);
            return count === undefined ? [] : [{ id, label, count }];
          }),
        });
      }
      if (operation === "topic" && !topic) throw new Error("Browsing memory requires a topic");
      const collection =
        operation === "topic"
          ? records.filter((record) => memoryTopicIds(record).includes(topic!))
          : records;
      const matched =
        operation === "search"
          ? await searchSavedMemory(collection, query!, version, ranker, invocation.signal)
          : collection
              .sort((a, b) => a.id.localeCompare(b.id))
              .filter((record) => !afterId || record.id.localeCompare(afterId) > 0);
      const page = matched.slice(0, operation === "search" ? 4 : 6);
      const current = await Promise.all(
        page.map((record) => readCurrentMemory(storage, record.scope, record.id)),
      );
      if (
        current.some(
          (record, index) => record?.state !== "saved" || record.revision !== page[index]?.revision,
        )
      )
        return result({ status: "changed", scope });
      if (!((await liveFlags()) & scopeFlag)) return result({ status: "unavailable", scope });
      return result({
        status: operation === "search" && page.length === 0 ? "no_match" : "ok",
        scope,
        ...(operation === "list" || operation === "topic" ? { total: collection.length } : {}),
        ...(operation !== "search" && page.length < matched.length
          ? { nextAfterId: page.at(-1)!.id }
          : {}),
        records: page.map(({ id, revision, text, updatedAt, source }) => ({
          id,
          revision,
          text,
          updatedAt,
          ...(source
            ? {
                source: {
                  messageId: source.messageId,
                  ...(source.conversationTitle
                    ? { conversationTitle: source.conversationTitle }
                    : {}),
                },
              }
            : {}),
        })),
      });
    },
  };
}

async function searchSavedMemory(
  records: Awaited<ReturnType<typeof listSavedConversationMemories>>,
  query: string,
  version: "1" | "2",
  ranker: LocalMemoryRanker | undefined,
  signal: NonNullable<Parameters<typeof rankMemories>[3]>["signal"],
) {
  if (version === "1" || ranker) {
    // Explicit lookup can find a general preference by text.
    const ranked = await rankMemories(
      records.map(({ applicability: _, ...record }) => record),
      query,
      ranker,
      { signal, explicit: true },
    );
    if (version === "1") return ranked;
    const lexical = await searchMemoryText(records, query, 4);
    const rankedIds = new Set(ranked.map((record) => record.id));
    return [...ranked, ...lexical.filter((record) => !rankedIds.has(record.id))];
  }
  return searchMemoryText(records, query, 4);
}
