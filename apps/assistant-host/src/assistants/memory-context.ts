import type { LocalMemoryRanker } from "./local-memory-ranker.js";
import { readGroupFolderLink } from "./group-folders.js";
import { readConversationFolder, assertConversationFolder } from "../directories/catalog.js";
import { createHash } from "node:crypto";
import type { MemoryRecord } from "@wanex/assistant/memories";
import { memoryUsageKey, readMemoryUsage } from "./memory-evidence.js";
import { isMemoryFollowUp, memoryQueryWithContext } from "./memory-retrieval.js";
import type { CoreStore } from "@wanex/storage";
import type { TeamStore } from "@wanex/storage/team";
import type { TeamMessageRecord, TeamParticipantRecord } from "@wanex/protocol";
import { createToolRuntimeBinding, type ToolDefinition } from "@wanex/runtime/tools";
import {
  readCurrentMemory,
  proposeGroupMemory,
  readScopedMemorySettings,
  recallMemories,
} from "./memory.js";

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
function messageText(message: TeamMessageRecord) {
  return message.content.filter(part => part.type === "text").map(part => part.text).join("\n");
}

export async function prepareMemoryContext(
  storage: CoreStore,
  teams: TeamStore,
  member: TeamParticipantRecord,
  assistantId: string,
  turnId: string,
  sourceMessageId: string,
  ranker?: LocalMemoryRanker,
): Promise<void> {
  const key = memoryUsageKey(member.agentSessionId!, turnId);
  if ((await storage.getConfigEntry(key)) !== null) return;
  const source = await teams.getTeamMessage(sourceMessageId);
  const participants = await teams.listTeamParticipants({ conversationId: member.conversationId });
  const current = participants.find(participant => participant.id === member.id);
  if (current?.state !== "active" || current.agentSessionId !== member.agentSessionId ||
      (await teams.getTeamConversation(member.conversationId))?.principalId !== "assistant-host-team" ||
      source?.conversationId !== member.conversationId || !participants.some(participant => participant.id === source.authorParticipantId))
    throw new Error("Memory retrieval source is outside this group");
  const text = messageText(source);
  const parent = source.parentMessageId === undefined ? null : await teams.getTeamMessage(source.parentMessageId);
  const history = !parent && isMemoryFollowUp(text)
    ? await teams.readTeamConversationPage({
        conversationId: source.conversationId,
        beforeCreatedAt: source.createdAt,
        beforeMessageId: source.id,
        limit: 8,
      })
    : undefined;
  const anchor = parent?.conversationId === source.conversationId && parent?.state === "visible"
    ? parent
    : [...history?.messages ?? []].sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id))
      .find(message => message.authorParticipantId === source.authorParticipantId && !isMemoryFollowUp(messageText(message)));
  const query = memoryQueryWithContext(text, anchor && messageText(anchor));
  const settings = await readScopedMemorySettings(storage, { kind: "group", id: member.conversationId });
  const projectLink = await readGroupFolderLink(storage, teams, member.conversationId);
  const records = await recallMemories(
    storage,
    teams,
    assistantId,
    member.conversationId,
    query,
    projectLink.folder?.id ?? null,
    ranker,
  );
  const value = {
    assistantId,
    conversationId: member.conversationId,
    sessionId: member.agentSessionId!,
    turnId,
    suggestions: settings.suggestions,
    userMemory: records.some(record => record.scope.kind === "user"),
    retrieval: { version: 1, sourceMessageId, querySha256: hash(query) },
    ...(projectLink.folder === null
      ? {}
      : { projectId: projectLink.folder.id, projectLinkRevision: projectLink.revision }),
    records: records.map((record) => ({
      id: record.id,
      revision: record.revision,
      text: record.text,
      state: record.state,
      ...(record.preferenceKind ? { preferenceKind: record.preferenceKind } : {}),
      ...(record.applicability === undefined ? {} : { applicability: record.applicability }),
      updatedAt: record.updatedAt,
      scope: { ...record.scope },
      ...(record.source === undefined ? {} : { source: { ...record.source } }),
      ...(record.supportingSource === undefined ? {} : { supportingSource: { ...record.supportingSource } }),
      ...(record.replaces === undefined ? {} : { replaces: { ...record.replaces } }),
    })),
  };
  await storage.compareAndApplyConfigMutations({
    conditions: [{ key, expectedRevision: null }],
    puts: [{ key, value }],
    deletes: [],
  });
}

export async function readMemoryContext(
  storage: CoreStore,
  teams: TeamStore,
  member: TeamParticipantRecord,
  assistantId: string,
  turnId: string,
) {
  const evidence = await readMemoryUsage(storage, member, assistantId, turnId);
  return {
    ...evidence,
    project:
      evidence.projectId === undefined
        ? undefined
        : await readConversationFolder(storage, evidence.projectId),
    async verify(): Promise<void> {
      const currentMember = (
        await teams.listTeamParticipants({ conversationId: member.conversationId })
      ).find((item) => item.id === member.id);
      if (
        currentMember?.state !== "active" ||
        (await teams.getTeamConversation(member.conversationId))?.state !== "open"
      )
        throw new Error("Member context access was revoked");
      if (evidence.projectId !== undefined) {
        const liveLink = await readGroupFolderLink(storage, teams, member.conversationId);
        if (
          liveLink.folder?.id !== evidence.projectId ||
          liveLink.revision !== evidence.projectLinkRevision
        )
          throw new Error("Project knowledge access changed; start a new response");
        await assertConversationFolder(storage, evidence.projectId);
      }
      for (const record of evidence.records) {
        const current = await readCurrentMemory(storage, record.scope, record.id);
        if (!current || (current.state === "forgotten" && current.source?.executionTurnId !== turnId))
          throw new Error("A memory in this request was forgotten; start a new response");
      }
    },
  };
}

export function memoryProposalTool(options: {
  storage: CoreStore;
  teams: TeamStore;
  member: TeamParticipantRecord;
  assistantId: string;
  turnId: string;
  sourceMessageId: string;
  visibleSources?: readonly { id: string; revision: number }[];
  records: readonly MemoryRecord[];
}): ToolDefinition {
  const { storage, teams, member, assistantId, turnId, sourceMessageId, records } = options;
  const targets = records.filter((record) => record.scope.kind === "group");
  return {
    name: "team_propose_memory",
    description:
      "Suggest one durable group fact for the user to review. Suggestions are not saved memory and cannot change assistant instructions or authorization. Never promote private group facts to global assistant memory. Omit uncertain facts and secrets. Use replaces only for a referenced group memory that needs correction.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["text"],
      properties: {
        text: { type: "string", minLength: 1, maxLength: 2000 },
        ...(options.visibleSources === undefined ? {} : {
          supportingMessageId: { type: "string", description: "The ID of the earlier public message describing this decision, when distinct from the current user message." },
        }),
        ...(targets.length
          ? { replaces: { type: "string", enum: targets.map((record) => record.id) } }
          : {}),
      },
    },
    risk: "mutating",
    idempotent: true,
    concurrency: "exclusive",
    resultMode: "immediate",
    runtimeBinding: createToolRuntimeBinding({
      implementationId: "wanex.assistant.memory-proposal",
      implementationRevision: options.visibleSources === undefined ? "1" : "2",
      configuration: {
        conversationId: member.conversationId,
        participantId: member.id,
        assistantId,
        turnId,
        sourceMessageId,
      },
    }),
    async invoke(invocation) {
      const active = (
        await teams.listTeamParticipants({ conversationId: member.conversationId })
      ).find((item) => item.id === member.id);
      if (
        active?.state !== "active" ||
        (await teams.getTeamConversation(member.conversationId))?.state !== "open"
      )
        throw new Error("Member no longer has access to group memory");
      const input = invocation.input as { text: string; replaces?: string; supportingMessageId?: string };
      const supportingMessage = options.visibleSources?.find(message => message.id === input.supportingMessageId);
      if (input.supportingMessageId !== undefined && !supportingMessage)
        throw new Error("Memory evidence is outside this request");
      const target =
        input.replaces === undefined
          ? undefined
          : targets.find((record) => record.id === input.replaces);
      if (input.replaces !== undefined && !target)
        throw new Error("Memory replacement is outside this request");
      const record = await proposeGroupMemory(storage, teams, {
        conversationId: member.conversationId,
        sourceMessageId,
        text: input.text,
        ...(supportingMessage === undefined ? {} : { supportingMessage }),
        ...(target === undefined ? {} : { replaces: { id: target.id, revision: target.revision } }),
      });
      return {
        outcome: "succeeded",
        toolCallId: invocation.toolCallId,
        content: [
          {
            type: "json",
            value: {
              id: record.id,
              state: record.state,
              requiresUserConfirmation: record.state === "candidate",
            },
          },
        ],
      };
    },
  };
}
