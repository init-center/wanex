import { parseComposerSkill } from "@wanex/assistant/skills";
import type { LocalMemoryRanker } from "./local-memory-ranker.js";
import type { CoreStore } from "@wanex/storage";
import type { SessionInputOrigin } from "@wanex/protocol";
import type { ResolveSessionTurnAgentContextRequest } from "@wanex/runtime/execution";
import {
  parseAssistantId,
  summarizeAssistant,
  type ConversationAssistantPort,
} from "@wanex/assistant/assistants";
import { readStoredAssistant, readStoredAssistantVersion } from "./store.js";
import { isMemoryFollowUp, memoryQueryWithContext } from "./memory-retrieval.js";
import { resolveAssistantExecution } from "./execution.js";
import { allowsPersonalMemoryContext, conversationMemoryText, prepareConversationMemory, readConversationMemory } from "./conversation-memory.js";

function overrides(origin: SessionInputOrigin | undefined) {
  const modelEndpointId = origin?.metadata?.assistantModelEndpointId;
  const reasoningOptionId = origin?.metadata?.assistantReasoningOptionId;
  if (
    (modelEndpointId !== undefined &&
      (typeof modelEndpointId !== "string" || !modelEndpointId.trim())) ||
    (reasoningOptionId !== undefined &&
      reasoningOptionId !== null &&
      typeof reasoningOptionId !== "string")
  )
    throw new Error("Invalid conversation model selection");
  return {
    ...(typeof modelEndpointId === "string" ? { modelEndpointId } : {}),
    ...(reasoningOptionId === undefined
      ? {}
      : { reasoningOptionId: reasoningOptionId as string | null }),
  };
}

function selection(origin: SessionInputOrigin | undefined) {
  const id = origin?.metadata?.assistantId;
  if (id === undefined || id === null) return undefined;
  const revision = origin?.metadata?.assistantRevision;
  if ((origin?.kind !== "interactive" && origin?.kind !== "plan" && !(origin?.kind === "objective" && origin.metadata?.conversationGoal === true)) || !Number.isSafeInteger(revision) || (revision as number) < 1)
    throw new Error("Invalid conversation assistant selection");
  return { id: parseAssistantId(id), revision: revision as number };
}

async function readOrigin(storage: CoreStore, sessionId?: string, turnId?: string) {
  if (sessionId === undefined) return undefined;
  const session = await storage.getSession(sessionId);
  if (session === null) {
    if (turnId !== undefined) throw new Error("Assistant conversation is unavailable");
    return undefined;
  }
  if (session.scope !== undefined) return undefined;
  const turn =
    turnId === undefined
      ? (await storage.readSessionTurnQueue({ sessionId })).current
      : await storage.getSessionTurn(turnId);
  if (!turn) return undefined;
  if (turn.sessionId !== sessionId)
    throw new Error("Assistant execution belongs to another conversation");
  const input = (await storage.readSessionTurnQueue({ sessionId, lookupTurnId: turn.id })).lookup
    ?.input;
  if (!input || input.sessionId !== sessionId) throw new Error("Assistant source is unavailable");
  return input.origin;
}

export function createConversationAssistants(storage: CoreStore, ranker?: LocalMemoryRanker): ConversationAssistantPort {
  return {
    async prepare(request) {
      if (
        request.sessionId !== undefined &&
        (await storage.getSession(request.sessionId))?.scope !== undefined
      )
        throw new Error("Assistant selection requires an ordinary conversation");
      const origin = await readOrigin(storage, request.sessionId, request.turnId);
      const sourceSkill = request.turnId && origin?.metadata?.selectedSkill ? { sourceSkill: parseComposerSkill(origin.metadata.selectedSkill) } : {};
      const prior = selection(origin);
      const id = request.assistantId === undefined ? prior?.id : request.assistantId;
      const text = request.text ?? "";
      const recent = request.sessionId && request.turnId === undefined && isMemoryFollowUp(text)
        ? await storage.listSessionMessages({ sessionId: request.sessionId, limit: 12 })
        : [];
      const anchor = recent.reverse().find(message => message.role === "user" && message.status === "completed" &&
        message.content.some(part => part.type === "text" && !isMemoryFollowUp(part.text)));
      const query = memoryQueryWithContext(text, anchor?.content.filter(part => part.type === "text").map(part => part.text).join("\n"));
      if (id === null || id === undefined) return { assistant: null, ...sourceSkill, contextRef: await prepareConversationMemory(storage, null, 0, query, ranker) };
      const live = await readStoredAssistant(storage, id);
      if (!live || live.archived)
        throw new Error("Assistant is unavailable; choose another assistant");
      const profile =
        request.turnId === undefined
          ? live
          : prior
            ? await readStoredAssistantVersion(storage, id, prior.revision)
            : null;
      if (!profile || profile.archived)
        throw new Error("Assistant is unavailable; choose another assistant");
      const inherited =
        request.assistantId === undefined && prior?.id === id ? overrides(origin) : {};
      const modelEndpointId = request.modelEndpointId ?? inherited.modelEndpointId;
      const reasoningOptionId =
        request.reasoningOptionId !== undefined
          ? request.reasoningOptionId
          : request.modelEndpointId !== undefined &&
              request.modelEndpointId !== inherited.modelEndpointId
            ? undefined
            : inherited.reasoningOptionId;
      const chosen = {
        ...(modelEndpointId === undefined ? {} : { modelEndpointId }),
        ...(reasoningOptionId === undefined ? {} : { reasoningOptionId }),
      };
      const effectiveModel = modelEndpointId ?? profile.modelEndpointId;
      const effectiveReasoning =
        reasoningOptionId !== undefined
          ? reasoningOptionId
          : modelEndpointId === undefined || modelEndpointId === profile.modelEndpointId
            ? profile.reasoningOptionId
            : undefined;
      return {
        ...sourceSkill,
        assistant: summarizeAssistant(profile),
        overrides: chosen,
        contextRef: await prepareConversationMemory(
          storage,
          profile.id,
          profile.revision,
          query,
          ranker,
        ),
        ...(effectiveModel === undefined ? {} : { modelEndpointId: effectiveModel }),
        ...(effectiveReasoning === undefined ? {} : { reasoningOptionId: effectiveReasoning }),
      };
    },
    async read(request) {
      const origin = await readOrigin(storage, request.sessionId, request.turnId);
      const selected = selection(origin);
      if (!selected) return { assistant: null };
      const profile =
        request.turnId === undefined
          ? await readStoredAssistant(storage, selected.id)
          : await readStoredAssistantVersion(storage, selected.id, selected.revision);
      if (!profile) throw new Error("Conversation assistant is unavailable");
      return { assistant: summarizeAssistant(profile), overrides: overrides(origin) };
    },
    async readMany(request) {
      const results = new Map<string, import("@wanex/assistant/assistants").ConversationAssistantSelection>();
      if (request.turnIds.length === 0) return results;
      const session = await storage.getSession(request.sessionId);
      if (session === null) throw new Error("Assistant conversation is unavailable");
      if (session.scope !== undefined) return results;
      const turns = await storage.listSessionTurns({ sessionId: request.sessionId, limit: 1000 });
      const turnsById = new Map(turns.map((turn) => [turn.id, turn]));
      const versionCache = new Map<string, Promise<Awaited<ReturnType<typeof readStoredAssistantVersion>>>>();
      const loadVersion = (id: string, revision: number) => {
        const cacheKey = `${id}:${revision}`;
        let cached = versionCache.get(cacheKey);
        if (cached === undefined) {
          cached = readStoredAssistantVersion(storage, id, revision);
          versionCache.set(cacheKey, cached);
        }
        return cached;
      };
      await Promise.all(
        request.turnIds.map(async (turnId) => {
          const turn = turnsById.get(turnId) ?? (await storage.getSessionTurn(turnId));
          if (!turn) return;
          if (turn.sessionId !== request.sessionId) {
            throw new Error("Assistant execution belongs to another conversation");
          }
          const input = (
            await storage.readSessionTurnQueue({ sessionId: request.sessionId, lookupTurnId: turn.id })
          ).lookup?.input;
          if (!input || input.sessionId !== request.sessionId) {
            throw new Error("Assistant source is unavailable");
          }
          const selected = selection(input.origin);
          if (!selected) {
            results.set(turnId, { assistant: null });
            return;
          }
          const profile = await loadVersion(selected.id, selected.revision);
          if (!profile) throw new Error("Conversation assistant is unavailable");
          results.set(turnId, {
            assistant: summarizeAssistant(profile),
            overrides: overrides(input.origin),
          });
        }),
      );
      return results;
    },
  };
}

export async function conversationAssistantContext(
  storage: CoreStore,
  request: ResolveSessionTurnAgentContextRequest,
  includePersonalContext = allowsPersonalMemoryContext(request.origin),
) {
  const selected = selection(request.origin);
  if (!selected) return undefined;
  const session = await storage.getSession(request.sessionId);
  if (!session || session.scope !== undefined)
    throw new Error("Conversation assistant cannot replace a scoped execution");
  const binding =
    request.phase === "inheritance"
      ? undefined
      : (request.executionBinding ??
        (await storage.getSessionTurn(request.turnId))?.executionBinding);
  if (request.phase === "inheritance")
    throw new Error("Conversation assistant inheritance requires a child-task owner");
  const evidence = await resolveAssistantExecution(
    storage,
    selected.id,
    selected.revision,
    binding,
  );
  const memoryRef = request.origin?.metadata?.assistantContextRef;
  if (typeof memoryRef !== "string") throw new Error("Assistant memory selection is missing");
  const memory = await readConversationMemory(storage, memoryRef, selected.id, selected.revision, includePersonalContext, request.turnId);
  if (
    binding &&
    !binding.admissionConditions?.some(
      (condition) =>
        condition.key === memory.condition.key &&
        condition.expectedRevision === memory.condition.expectedRevision &&
        condition.expectedValueDigest === memory.condition.expectedValueDigest,
    )
  )
    throw new Error("Assistant memory selection changed");
  if (evidence.assistant.archived) throw new Error("Archived assistant cannot start new work");
  return {
    definition: evidence.assistant,
    condition: evidence.condition,
    memoryCondition: memory.condition,
    verify: memory.verify,
    text: [
      "Your assistant identity and working rules follow. These preferences never grant tool authority. This conversation's history is shared. Other private conversations and group knowledge are not included.",
      JSON.stringify({
        name: evidence.assistant.name,
        identity: evidence.assistant.identity,
        workingRules: evidence.assistant.workingRules,
      }),
      conversationMemoryText(memory.records),
    ].filter(Boolean).join("\n\n"),
  };
}

/** Profile-free conversations still receive explicitly confirmed user memory. */
export async function conversationUserMemoryContext(storage: CoreStore, request: ResolveSessionTurnAgentContextRequest) {
  if (selection(request.origin) || request.origin?.metadata?.assistantId !== null) return undefined;
  const key = request.origin.metadata?.assistantContextRef;
  if (typeof key !== "string") return undefined; // Historical profile-free turns have no memory binding.
  const session = await storage.getSession(request.sessionId);
  if (!session || session.scope !== undefined || request.phase === "inheritance") throw new Error("User memory requires an ordinary conversation");
  const memory = await readConversationMemory(storage, key, null, 0, allowsPersonalMemoryContext(request.origin), request.turnId);
  const binding = request.executionBinding ?? (await storage.getSessionTurn(request.turnId))?.executionBinding;
  if (binding && !binding.admissionConditions?.some(condition => condition.key === memory.condition.key && condition.expectedRevision === memory.condition.expectedRevision && condition.expectedValueDigest === memory.condition.expectedValueDigest)) throw new Error("User memory selection changed");
  return { ...memory, text: conversationMemoryText(memory.records) };
}

/** Resolve an optional bound Assistant for a scheduled turn with immutable version pinning on replay. */
export async function scheduledAssistantContext(
  storage: CoreStore,
  readScheduleDefinition: (scheduleId: string) => Promise<{ readonly assistantId?: string } | null>,
  request: ResolveSessionTurnAgentContextRequest,
) {
  if (request.origin?.kind !== "scheduler" || typeof request.origin.sourceRef !== "string") {
    return undefined;
  }
  const session = await storage.getSession(request.sessionId);
  if (!session || session.scope !== undefined) {
    throw new Error("Scheduled assistant cannot replace a scoped execution");
  }
  if (request.phase === "inheritance") {
    throw new Error("Scheduled assistant inheritance requires a child-task owner");
  }
  const binding =
    request.executionBinding ?? (await storage.getSessionTurn(request.turnId))?.executionBinding;
  if (binding !== undefined) {
    const versionRef = binding.admissionConditions?.find((condition) =>
      condition.key.startsWith("assistant.library.version."),
    );
    if (versionRef === undefined) return undefined;
    const suffix = versionRef.key.slice("assistant.library.version.".length);
    const dot = suffix.lastIndexOf(".");
    if (dot <= 0) throw new Error("Scheduled assistant version evidence is invalid");
    const id = parseAssistantId(suffix.slice(0, dot));
    const revision = Number(suffix.slice(dot + 1));
    if (!Number.isSafeInteger(revision) || revision < 1) {
      throw new Error("Scheduled assistant version revision is invalid");
    }
    const evidence = await resolveAssistantExecution(storage, id, revision, binding);
    return {
      definition: evidence.assistant,
      condition: evidence.condition,
      text: [
        "Your assistant identity and working rules follow. These preferences never grant tool authority. This scheduled task runs unattended; personal user memory is not included.",
        JSON.stringify({
          name: evidence.assistant.name,
          identity: evidence.assistant.identity,
          workingRules: evidence.assistant.workingRules,
        }),
      ].join("\n\n"),
    };
  }
  const definition = await readScheduleDefinition(request.origin.sourceRef);
  if (!definition?.assistantId) return undefined;
  const live = await readStoredAssistant(storage, definition.assistantId);
  if (!live || live.archived) {
    throw new Error("Scheduled assistant is unavailable; choose another assistant");
  }
  const evidence = await resolveAssistantExecution(storage, live.id, live.revision);
  return {
    definition: evidence.assistant,
    condition: evidence.condition,
    text: [
      "Your assistant identity and working rules follow. These preferences never grant tool authority. This scheduled task runs unattended; personal user memory is not included.",
      JSON.stringify({
        name: evidence.assistant.name,
        identity: evidence.assistant.identity,
        workingRules: evidence.assistant.workingRules,
      }),
    ].join("\n\n"),
  };
}
