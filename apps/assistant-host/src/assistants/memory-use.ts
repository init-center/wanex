import {
  parseReadUsedMemoryRequest,
  type ReadUsedMemoryRequest,
  type UsedMemory,
} from "@wanex/assistant/memories";
import type { CoreStore } from "@wanex/storage";
import type { TeamStore } from "@wanex/storage/team";
import { allowsPersonalMemoryContext, readConversationMemory } from "./conversation-memory.js";
import { readMemoryUsage } from "./memory-evidence.js";

export async function readUsedMemory(
  storage: CoreStore,
  teams: TeamStore,
  input: ReadUsedMemoryRequest,
): Promise<UsedMemory> {
  const request = parseReadUsedMemoryRequest(input);
  const session = await storage.getSession(request.sessionId);
  const turn = await storage.getSessionTurn(request.turnId);
  if (session && turn?.sessionId === session.id && session.scope === undefined) {
    const refs =
      turn.executionBinding.admissionConditions?.filter((condition) =>
        condition.key.startsWith("assistant.conversation-memory."),
      ) ?? [];
    if (refs.length === 0) return { kind: "assistant.memory-use", available: false, records: [] };
    if (refs.length !== 1) throw new Error("Ambiguous assistant memory evidence");
    const reference = refs[0]!;
    const entry = await storage.getConfigEntry(reference.key);
    const value = entry?.value as { assistantId?: unknown; revision?: unknown; personalContextIds?: unknown } | undefined;
    if ((value?.assistantId !== null && typeof value?.assistantId !== "string") || !Number.isSafeInteger(value.revision))
      throw new Error("Invalid assistant memory evidence");
    const origin = value.personalContextIds === undefined ? undefined
      : (await storage.readSessionTurnQueue({ sessionId: session.id, lookupTurnId: turn.id })).lookup?.input.origin;
    const context = await readConversationMemory(
      storage,
      reference.key,
      value.assistantId,
      value.revision as number,
      allowsPersonalMemoryContext(origin),
    );
    if (
      reference.expectedRevision !== context.condition.expectedRevision ||
      reference.expectedValueDigest !== context.condition.expectedValueDigest
    )
      throw new Error("Memory execution evidence changed");
    const invocations = await storage.listProviderInvocations({ turnId: turn.id });
    return {
      kind: "assistant.memory-use",
      available: invocations.length > 0,
      records: invocations.length ? context.records : [],
    };
  }
  if (
    session?.scope?.kind !== "team" ||
    !turn ||
    turn.sessionId !== session.id ||
    (await teams.getTeamConversation(session.scope.id))?.principalId !== "assistant-host-team"
  )
    throw new Error("Memory execution is outside this group");
  const member = (await teams.listTeamParticipants({ conversationId: session.scope.id })).find(
    (member) => member.agentSessionId === session.id,
  );
  const metadata = member?.metadata as Record<string, unknown> | undefined;
  if (!member || typeof metadata?.assistantId !== "string")
    throw new Error("Memory execution has no assistant identity");
  const context = await readMemoryUsage(storage, member, metadata.assistantId, turn.id);
  const reference = turn.executionBinding.admissionConditions?.find(
    (condition) => condition.key === context.condition.key,
  );
  if (
    !reference ||
    reference.expectedRevision !== context.condition.expectedRevision ||
    reference.expectedValueDigest !== context.condition.expectedValueDigest
  )
    throw new Error("Memory execution evidence changed");
  const invocations = await storage.listProviderInvocations({ turnId: turn.id });
  return {
    kind: "assistant.memory-use",
    available: invocations.length > 0,
    records: invocations.length ? context.records : [],
  };
}
