import { createHash } from "node:crypto";
import {
  DEFAULT_ASSISTANT_TOOL_PREFERENCES,
  assistantAvatarId,
  parseAssistantDefinition,
  parseAssistantId,
  parseSaveAssistantRequest,
  type AssistantLibraryPort,
  type AssistantProfile,
} from "@wanex/assistant/assistants";
import { readModelEndpoint, assertConversationModelSupported } from "@wanex/runtime/provider";
import { validateModelReasoningSelection } from "@wanex/protocol";
import type { ConfigEntryRecord, CoreStore } from "@wanex/storage";

const PREFIX = "assistant.library.profile.";
const VERSION_PREFIX = "assistant.library.version.";

function sameValue(
  entry: ConfigEntryRecord,
  value: { definition: import("@wanex/assistant").AssistantDefinition; archived: boolean },
): boolean {
  const saved = entry.value as Record<string, unknown>;
  profile(entry);
  return (
    saved.archived === value.archived &&
    JSON.stringify(parseAssistantDefinition(saved.definition)) ===
      JSON.stringify(parseAssistantDefinition(value.definition))
  );
}

function profile(entry: ConfigEntryRecord): AssistantProfile {
  const id = parseAssistantId(entry.key.slice(PREFIX.length));
  const value = entry.value as Record<string, unknown>;
  if (
    value === null ||
    typeof value !== "object" ||
    Object.keys(value).some((key) => key !== "definition" && key !== "archived") ||
    typeof value.archived !== "boolean"
  )
    throw new Error("Invalid saved assistant");
  const definition = parseAssistantDefinition(value.definition);
  return {
    ...definition,
    avatarId: assistantAvatarId(id, definition.avatarId),
    id,
    revision: entry.revision,
    archived: value.archived,
    updatedAt: entry.updatedAt,
  };
}

export function createStoredAssistantLibrary(storage: CoreStore): AssistantLibraryPort {
  return {
    async list() {
      const assistants: AssistantProfile[] = [];
      let afterKey: string | undefined;
      for (;;) {
        const entries = await storage.listConfigEntries({
          prefix: PREFIX,
          limit: 100,
          ...(afterKey === undefined ? {} : { afterKey }),
        });
        assistants.push(...entries.map(profile));
        if (entries.length < 100) break;
        afterKey = entries.at(-1)!.key;
      }
      return { kind: "assistant.library", available: true, assistants };
    },
    async save(input) {
      const request = parseSaveAssistantRequest(input);
      if (!request.archived && request.definition.modelEndpointId !== undefined) {
        const endpoint = await readModelEndpoint(storage, request.definition.modelEndpointId);
        if (endpoint === null) throw new Error("Assistant model is unavailable");
        assertConversationModelSupported(endpoint.protocol.id, endpoint.model);
        validateModelReasoningSelection(
          endpoint.model,
          endpoint.protocol.id,
          request.definition.reasoningOptionId,
        );
      } else if (!request.archived && request.definition.reasoningOptionId !== undefined) {
        throw new Error("Assistant reasoning requires a selected model");
      }
      const key = PREFIX + request.id;
      const value = {
        definition: {
          ...request.definition,
          avatarId: assistantAvatarId(request.id, request.definition.avatarId),
          toolPreferences: {
            ...DEFAULT_ASSISTANT_TOOL_PREFERENCES,
            ...request.definition.toolPreferences,
          },
        },
        archived: request.archived,
      };
      const existing = await storage.getConfigEntry(key);
      if (
        existing !== null &&
        sameValue(existing, value) &&
        (existing.revision === request.expectedRevision ||
          existing.revision === (request.expectedRevision ?? 0) + 1)
      )
        return { kind: "assistant.saved", assistant: profile(existing) };
      const revision = (request.expectedRevision ?? 0) + 1;
      const versionKey = VERSION_PREFIX + request.id + "." + revision;
      const result = await storage.compareAndApplyConfigMutations({
        conditions: [
          { key, expectedRevision: request.expectedRevision },
          { key: versionKey, expectedRevision: null },
        ],
        puts: [
          { key, value },
          { key: versionKey, value },
        ],
        deletes: [],
      });
      if (result.kind !== "applied") {
        const current = await storage.getConfigEntry(key);
        if (current !== null && current.revision === revision && sameValue(current, value))
          return { kind: "assistant.saved", assistant: profile(current) };
        return { kind: "assistant.conflict", current: current === null ? null : profile(current) };
      }
      return {
        kind: "assistant.saved",
        assistant: profile(result.entries.find((entry) => entry.key === key)!),
      };
    },
  };
}

export async function readStoredAssistant(
  storage: CoreStore,
  id: string,
): Promise<AssistantProfile | null> {
  const entry = await storage.getConfigEntry(PREFIX + parseAssistantId(id));
  return entry === null ? null : profile(entry);
}

export async function readStoredAssistantVersion(
  storage: CoreStore,
  id: string,
  revision: number,
): Promise<AssistantProfile | null> {
  if (!Number.isSafeInteger(revision) || revision < 1)
    throw new Error("Invalid assistant revision");
  const entry = await storage.getConfigEntry(
    VERSION_PREFIX + parseAssistantId(id) + "." + revision,
  );
  return entry === null ? null : profile({ ...entry, key: PREFIX + id, revision });
}

export async function assistantVersionEvidence(storage: CoreStore, id: string, revision: number) {
  const key = VERSION_PREFIX + parseAssistantId(id) + "." + revision;
  const entry = await storage.getConfigEntry(key);
  if (entry === null || entry.revision !== 1)
    throw new Error("Assistant version evidence is missing or changed");
  return {
    assistant: profile({ ...entry, key: PREFIX + id, revision }),
    condition: {
      key,
      expectedRevision: entry.revision,
      expectedValueDigest: createHash("sha256").update(JSON.stringify(entry.value)).digest("hex"),
    },
  };
}
