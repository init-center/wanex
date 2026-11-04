import { createStoredAssistantLibrary } from "../src/assistants/store.js";
import { createEmptyTeamFixture, saveTestAssistant } from "./support/team.js";
import { createHash } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import {
  createStorageTestStore,
  type StorageTestStore
} from "@wanex/storage/testing"
import { TeamConversationRuntime } from "@wanex/team/conversation"
import { createLocalTeamConversationAdapter } from "../src/team/adapter.js"
import {
  decodeTeamPageCursor,
  encodeTeamPageCursor
} from "../src/team/cursor.js"

const serviceBin = join(
  import.meta.dirname,
  `../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`
)

const tempDirs: string[] = []
const stores: StorageTestStore[] = []
const disposers: Array<() => void> = []

afterEach(async () => {
  while (disposers.length > 0) disposers.pop()?.()
  while (stores.length > 0) await stores.pop()?.dispose()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir !== undefined) await rm(dir, { recursive: true, force: true })
  }
})

describe("Local Team conversation adapter", () => {
  it("projects only exact closed-round outcomes and ignores open, cancelled and foreign rounds", async () => {
    const { runtime, adapter } = await createHarness();
    const group = await createEmptyTeamFixture({ assistants: adapter.assistants, teamConversations: adapter.port }, { mode: "discussion", idempotencyKey: "attention-group" });
    await adapter.port.addParticipant({ conversationId: group.conversationId, idempotencyKey: "attention-agent", ...await saveTestAssistant(adapter.assistants, { name: "Reviewer", instructions: "Review", access: "read_only" }) });
    const receipt = await adapter.port.submitRound({ conversationId: group.conversationId, text: "Review", idempotencyKey: "attention-round" });
    const source = (await runtime.getDiscussionRound(receipt.round.roundId))!;
    const read = vi.spyOn(runtime, "getDiscussionRound");
    const notices: import("@wanex/assistant/team").TeamPortInvalidation[] = [];
    adapter.port.subscribeInvalidations(event => { if (event.attention) notices.push(event); });
    const signal = { conversationId: group.conversationId, deliveryId: receipt.deliveries[0]!.deliveryId, cause: "round_changed" as const, at: Date.now() };
    for (const round of [source, { ...source, state: "closed" as const, outcome: "cancelled" as const }, { ...source, conversationId: "foreign", state: "closed" as const, outcome: "completed" as const }]) {
      read.mockResolvedValueOnce(round);
      adapter.notify(signal);
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(notices).toEqual([]);
    }
    for (const outcome of ["completed", "partial", "failed"] as const) {
      read.mockResolvedValueOnce({ ...source, state: "closed", outcome, closedAt: 100 });
      adapter.notify(signal);
      await expect.poll(() => notices.length).toBe(outcome === "completed" ? 1 : outcome === "partial" ? 2 : 3);
    }
    expect(notices.map(event => event.attention)).toEqual([
      { id: `round:${source.id}:completed`, state: "completed", at: 100 },
      { id: `round:${source.id}:failed`, state: "failed", at: 100 },
      { id: `round:${source.id}:failed`, state: "failed", at: 100 },
    ]);
    expect(read).toHaveBeenCalledWith(source.id);
    adapter.dispose();
    adapter.notify(signal);
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(notices).toHaveLength(3);
  });

  it("uses a strict opaque cursor contract", () => {
    const cursor = { createdAt: 1_234, messageId: "tmsg_cursor" }
    const encoded = encodeTeamPageCursor(cursor)

    expect(encoded).not.toContain("tmsg_cursor")
    expect(decodeTeamPageCursor(encoded)).toEqual(cursor)
    expect(() => decodeTeamPageCursor("not+base64url")).toThrow(/cursor is invalid/)
    expect(() => decodeTeamPageCursor(Buffer.from(JSON.stringify({
      createdAt: 1_234,
      messageId: "tmsg_cursor",
      storeDir: "/private/store"
    })).toString("base64url"))).toThrow(/cursor is invalid/)
    expect(() => decodeTeamPageCursor(Buffer.from(JSON.stringify({
      createdAt: -1,
      messageId: "tmsg_cursor"
    })).toString("base64url"))).toThrow(/cursor is invalid/)
  })

  it("atomically creates initial members, reuses exact retries and isolates listeners", async () => {
    const { runtime, adapter } = await createHarness()
    const idempotencyKey = "team-adapter-create"
    const conversationId = `team_assistant_${stableDigest(idempotencyKey).slice(0, 32)}`
    const members = await Promise.all(["Alpha", "Beta"].map(name => saveTestAssistant(adapter.assistants, {name, instructions: "Review", access: "read_only"})))
    const observed: string[] = []
    adapter.port.subscribeInvalidations(() => { throw new Error("listener failure") })
    adapter.port.subscribeInvalidations(event => observed.push(event.cause))
    const request = {mode: "discussion" as const, idempotencyKey, members}
    const created = await adapter.port.createConversation(request)
    const replayed = await adapter.port.createConversation(request)
    const participants = await runtime.listParticipants(conversationId)
    expect(created.conversationId).toBe(conversationId)
    expect(replayed.conversationId).toBe(conversationId)
    expect(participants).toHaveLength(3)
    expect(participants.filter(member => member.kind === "agent")).toHaveLength(2)
    expect(new Set(participants.filter(member => member.kind === "agent").map(member => member.agentSessionId)).size).toBe(2)
    expect(observed).toEqual(["conversation_changed", "conversation_changed"])
    adapter.dispose()
    adapter.notify({conversationId, cause: "round_changed", at: Date.now()})
    expect(observed).toHaveLength(2)
  })

  it("projects at most two real current member portraits without private assistant instructions", async () => {
    const { runtime, adapter } = await createHarness();
    const members = await Promise.all(
      ["Alpha", "Beta", "Gamma"].map((name) =>
        saveTestAssistant(adapter.assistants, {
          name,
          instructions: "PRIVATE-IDENTITY",
          access: "read_only",
        }),
      ),
    );
    const group = await adapter.port.createConversation({
      mode: "discussion",
      members,
      idempotencyKey: "portrait-projection",
    });
    const profiles = (await adapter.assistants.list()).assistants;
    const first = profiles.find((profile) => profile.id === group.memberPreviews![0]!.assistantId)!;
    await adapter.assistants.save({
      id: first.id,
      expectedRevision: first.revision,
      archived: false,
      definition: {
        name: first.name,
        description: first.description,
        identity: first.identity,
        workingRules: "PRIVATE-RULES",
        access: first.access,
        avatarId: "pearl",
      },
    });
    const list = await adapter.port.listConversations({ state: "open" });
    const previews = list.conversations[0]!.memberPreviews!;
    expect(previews).toHaveLength(2);
    expect(previews.find((preview) => preview.assistantId === first.id)?.avatarId).toBe("pearl");
    expect(
      previews.every((preview) =>
        members.some((member) => member.assistantId === preview.assistantId),
      ),
    ).toBe(true);
    expect(JSON.stringify(list)).not.toMatch(
      /PRIVATE-IDENTITY|PRIVATE-RULES|workingRules|modelEndpointId/,
    );
    const page = await adapter.port.readConversationPage({
      conversationId: group.conversationId,
      limit: 10,
    });
    expect(page?.conversation.memberPreviews).toEqual(previews);
    const firstMember = (await runtime.listParticipants(group.conversationId)).find(
      (member) =>
        member.metadata &&
        typeof member.metadata === "object" &&
        !Array.isArray(member.metadata) &&
        (member.metadata as Record<string, unknown>).assistantId === first.id,
    )!;
    await adapter.port.updateParticipant({
      conversationId: group.conversationId,
      participantId: firstMember.id,
      state: "left",
    });
    const remaining = (await adapter.port.listConversations({ state: "open" })).conversations[0]!
      .memberPreviews!;
    expect(remaining).toHaveLength(2);
    expect(remaining.some((preview) => preview.assistantId === first.id)).toBe(false);
  });

  it("rejects invalid participant operations and a round without agents", async () => {
    const { storage, runtime, adapter } = await createHarness()
    const first = await createEmptyTeamFixture({assistants: adapter.assistants, teamConversations: adapter.port}, {
      mode: "discussion",
      idempotencyKey: "team-adapter-validation-first"
    })
    const second = await createEmptyTeamFixture({assistants: adapter.assistants, teamConversations: adapter.port}, {
      mode: "discussion",
      idempotencyKey: "team-adapter-validation-second"
    })
    const firstUser = (await runtime.listParticipants(first.conversationId))[0]
    const secondUser = (await runtime.listParticipants(second.conversationId))[0]
    if (firstUser === undefined || secondUser === undefined) {
      throw new Error("local Team user setup is incomplete")
    }

    await expect(adapter.port.submitRound({
      conversationId: first.conversationId,
      text: "No agent can receive this.",
      idempotencyKey: "team-adapter-no-agent"
    })).rejects.toThrow(/at least one active agent/)
    await expect(adapter.port.updateParticipant({
      conversationId: first.conversationId,
      participantId: firstUser.id,
      state: "muted"
    })).rejects.toThrow(/Only Team agent participants/)
    await expect(adapter.port.updateParticipant({
      conversationId: first.conversationId,
      participantId: secondUser.id,
      state: "muted"
    })).rejects.toThrow(/does not belong/)

    await storage.createSession({ id: "ses_team_adapter_valid", kind: "agent" })
    const agent = await adapter.port.addParticipant({conversationId: first.conversationId,
idempotencyKey: "team-adapter-valid-agent",
...await saveTestAssistant(adapter.assistants, {name: "ses_team_adapter_valid", instructions: "Review the task", access: "workspace"})})
    await expect(adapter.port.updateParticipant({
      conversationId: first.conversationId,
      participantId: agent.participantId,
      state: "muted"
    })).resolves.toMatchObject({ state: "muted" })
  })

  it("does not expose or mutate conversations owned by another principal", async () => {
    const { runtime, adapter } = await createHarness()
    const foreign = await runtime.createConversation({
      id: "team_foreign_principal",
      principalId: "another-assistant",
      mode: "peer"
    })
    const foreignUser = await runtime.addParticipant({
      conversationId: foreign.id,
      principalId: "foreign-user",
      kind: "user"
    })
    await runtime.admitMessage({
      conversationId: foreign.id,
      authorParticipantId: foreignUser.id,
      targets: [{ kind: "all" }],
      content: [{
        type: "text",
        id: "part_foreign_principal",
        text: "This must stay below the Assistant boundary."
      }],
      idempotencyKey: "foreign-principal-message"
    })

    await expect(adapter.port.readConversationPage({
      conversationId: foreign.id,
      limit: 50
    })).resolves.toBeNull()
    await expect(adapter.port.closeConversation({
      conversationId: foreign.id
    })).rejects.toThrow(/not available/)
    await expect(adapter.port.listConversations({ state: "open" })).resolves
      .toMatchObject({ conversations: [] })
    await expect(runtime.getConversation(foreign.id)).resolves
      .toMatchObject({ state: "open" })
  })

  it("does not let an injected user replace the deterministic local author", async () => {
    const { storage, runtime, adapter } = await createHarness()
    const conversation = await createEmptyTeamFixture({assistants: adapter.assistants, teamConversations: adapter.port}, {
      mode: "discussion",
      idempotencyKey: "team-adapter-local-author"
    })
    const localUser = (await runtime.listParticipants(
      conversation.conversationId
    )).find((participant) => participant.principalId === "assistant-host-user")
    if (localUser === undefined) throw new Error("local Team user is missing")
    await runtime.updateParticipantState(localUser.id, "left")
    await runtime.addParticipant({
      conversationId: conversation.conversationId,
      principalId: "injected-user",
      kind: "user"
    })
    await storage.createSession({ id: "ses_team_adapter_author", kind: "agent" })
    await adapter.port.addParticipant({conversationId: conversation.conversationId,
idempotencyKey: "team-adapter-author-agent",
...await saveTestAssistant(adapter.assistants, {name: "ses_team_adapter_author", instructions: "Review the task", access: "workspace"})})

    await expect(adapter.port.submitRound({
      conversationId: conversation.conversationId,
      text: "The injected user must not author this.",
      idempotencyKey: "team-adapter-injected-author-message"
    })).rejects.toThrow(/no active local user/)
  })

  it("fans out to an exact agent snapshot and fences overlapping rounds", async () => {
    const { storage, runtime, adapter } = await createHarness()
    const conversation = await createEmptyTeamFixture({assistants: adapter.assistants, teamConversations: adapter.port}, {
      mode: "discussion",
      idempotencyKey: "team-adapter-fanout-conversation"
    })
    await storage.createSession({ id: "ses_team_adapter_alpha", kind: "agent" })
    await storage.createSession({ id: "ses_team_adapter_beta", kind: "agent" })
    const alpha = await adapter.port.addParticipant({conversationId: conversation.conversationId,
idempotencyKey: "team-adapter-alpha",
...await saveTestAssistant(adapter.assistants, {name: "Alpha", instructions: "Review the task", access: "workspace"})})
    const beta = await adapter.port.addParticipant({conversationId: conversation.conversationId,
idempotencyKey: "team-adapter-beta",
...await saveTestAssistant(adapter.assistants, {name: "Beta", instructions: "Review the task", access: "workspace"})})
    const request = {
      conversationId: conversation.conversationId,
      text: "Review this in one finite round.",
      idempotencyKey: "team-adapter-fanout-message"
    }
    const submitted = await adapter.port.submitRound(request)
    const replayed = await adapter.port.submitRound(request)
    const rawMessage = await runtime.getMessage(submitted.message.messageId)

    expect(submitted.deliveries.map((delivery) => delivery.participantId).sort())
      .toEqual([alpha.participantId, beta.participantId].sort())
    expect(rawMessage?.targets).toEqual([
      { kind: "participant", participantId: alpha.participantId },
      { kind: "participant", participantId: beta.participantId }
    ])
    expect(replayed).toMatchObject({
      message: { messageId: submitted.message.messageId },
      round: { roundId: submitted.round.roundId },
      deliveries: submitted.deliveries.map((delivery) => ({
        deliveryId: delivery.deliveryId,
        participantId: delivery.participantId
      }))
    })
    await expect(adapter.port.submitRound({
      ...request,
      idempotencyKey: "team-adapter-overlapping-message"
    })).rejects.toThrow(/active round/)
    await expect(adapter.port.closeConversation({
      conversationId: conversation.conversationId
    })).rejects.toThrow(/active round/)

    const page = await adapter.port.readConversationPage({
      conversationId: conversation.conversationId,
      limit: 50
    })
    expect(page).not.toHaveProperty("routingDecisions")
    expect(page).not.toHaveProperty("jobs")
    expect(page?.deliveries).toHaveLength(2)
  })

  it("maps coordinated groups to canonical lead CAS and one lead route", async () => {
    const { storage, runtime, adapter } = await createHarness()
    const conversation = await createEmptyTeamFixture({assistants: adapter.assistants, teamConversations: adapter.port}, {
      mode: "coordinated",
      title: "Coordinated review",
      idempotencyKey: "team-adapter-coordinated-conversation"
    })
    await storage.createSession({ id: "ses_team_coordinator", kind: "agent" })
    await storage.createSession({ id: "ses_team_specialist", kind: "agent" })
    const coordinator = await adapter.port.addParticipant({conversationId: conversation.conversationId,
idempotencyKey: "team-adapter-coordinator",
...await saveTestAssistant(adapter.assistants, {name: "Coordinator", instructions: "Review the task", access: "workspace"})})
    const specialist = await adapter.port.addParticipant({conversationId: conversation.conversationId,
idempotencyKey: "team-adapter-specialist",
...await saveTestAssistant(adapter.assistants, {name: "Specialist", instructions: "Review the task", access: "workspace"})})

    const assigned = await adapter.port.setCoordinator({
      conversationId: conversation.conversationId,
      expectedCoordinatorParticipantId: null,
      coordinatorParticipantId: coordinator.participantId
    })
    expect(assigned).toMatchObject({
      mode: "coordinated",
      coordinatorParticipantId: coordinator.participantId
    })
    await expect(adapter.port.setCoordinator({
      conversationId: conversation.conversationId,
      expectedCoordinatorParticipantId: null,
      coordinatorParticipantId: specialist.participantId
    })).rejects.toThrow()
    await expect(runtime.getConversation(conversation.conversationId)).resolves
      .toMatchObject({ leadParticipantId: coordinator.participantId })

    const submitted = await adapter.port.submitRound({
      conversationId: conversation.conversationId,
      text: "Coordinate the review and return one answer.",
      idempotencyKey: "team-adapter-coordinated-round"
    })
    expect(submitted).toMatchObject({
      kind: "assistant.team-round.submitted",
      conversation: {
        mode: "coordinated",
        coordinatorParticipantId: coordinator.participantId
      },
      round: { expected: 1, status: "running" },
      deliveries: [{
        participantId: coordinator.participantId,
        status: "waiting"
      }]
    })
    const decision = await runtime.getRoutingDecisionByMessage(
      submitted.message.messageId
    )
    expect(decision).toMatchObject({
      mode: "orchestrated",
      leadParticipantId: coordinator.participantId
    })
    expect(decision).not.toHaveProperty("targetSessionId")
  })
})

it("atomically provisions isolated members, fences concurrent names/capacity, and reuses only exact retries", async () => {
  const {storage, adapter} = await createHarness()
  const first = await createEmptyTeamFixture({assistants: adapter.assistants, teamConversations: adapter.port}, {mode: "discussion", idempotencyKey: "isolated-first"})
  const second = await createEmptyTeamFixture({assistants: adapter.assistants, teamConversations: adapter.port}, {mode: "discussion", idempotencyKey: "isolated-second"})
  const definition = {name: "Reviewer", instructions: "Inspect changes", access: "read_only" as const}
  const request = {conversationId: first.conversationId,
idempotencyKey: "reviewer",
...await saveTestAssistant(adapter.assistants, definition)}
  const member = await adapter.port.addParticipant(request)
  expect(await adapter.port.addParticipant(request)).toEqual(member)
  const other = await adapter.port.addParticipant({...request, conversationId: second.conversationId})
  expect(other.sessionId).not.toBe(member.sessionId)
  expect(await storage.getSession(member.sessionId!)).toMatchObject({scope: {kind: "team", id: first.conversationId}})
  expect(await storage.listSessionMessages({sessionId: member.sessionId!})).toEqual([])
  await expect(adapter.port.addParticipant({...request, ...await saveTestAssistant(adapter.assistants, {...definition, instructions: "Different"})})).rejects.toThrow()
  const raw = {id: "atomic-member", conversationId: first.conversationId, principalId: "atomic", kind: "agent" as const, displayName: "Parallel", agentSessionId: "atomic-session"}
  const raced = await Promise.allSettled([storage.provisionTeamParticipant(raw), storage.provisionTeamParticipant({...raw, id: "atomic-member-2", agentSessionId: "atomic-session-2"})])
  expect(raced.filter(result => result.status === "fulfilled")).toHaveLength(1)
  await expect(storage.provisionTeamParticipant({...raw,id:"same-principal-renamed",displayName:"Renamed",agentSessionId:"renamed-session"})).rejects.toThrow(/conflict/)
  expect(await storage.getSession("renamed-session")).toBeNull()
  const missingSession = raced[0]!.status === "rejected" ? "atomic-session" : "atomic-session-2"
  expect(await storage.getSession(missingSession)).toBeNull()
  await storage.createSession({id: "private-existing", kind: "agent"})
  await expect(storage.provisionTeamParticipant({...raw, id: "reject-private", displayName: "Private", agentSessionId: "private-existing"})).rejects.toThrow()
  expect((await storage.listTeamParticipants({conversationId: first.conversationId})).some(item => item.id === "reject-private")).toBe(false)
  const page = await adapter.port.readConversationPage({conversationId: second.conversationId, limit: 10})
  expect(page?.assistants).toEqual(expect.arrayContaining([expect.objectContaining({id: request.assistantId})]))
})

it("stops queued work durably and accepts a subsequent finite round without replaying the stopped one", async () => {
  const {runtime, adapter} = await createHarness()
  const group = await createEmptyTeamFixture({assistants: adapter.assistants, teamConversations: adapter.port}, {mode: "discussion", idempotencyKey: "stop-group"})
  await adapter.port.addParticipant({conversationId: group.conversationId,
idempotencyKey: "worker",
...await saveTestAssistant(adapter.assistants, {name: "Worker", instructions: "Review", access: "workspace"})})
  const round = await adapter.port.submitRound({conversationId: group.conversationId, text: "First", idempotencyKey: "first"})
  await adapter.port.stopRound({conversationId: group.conversationId, roundId: round.round.roundId})
  expect((await runtime.listDeliveries({messageId: round.message.messageId}))[0]?.state).toBe("cancelled")
  const next = await adapter.port.submitRound({conversationId: group.conversationId, text: "Second", idempotencyKey: "second"})
  expect(next.round.status).toBe("running")
  await adapter.port.stopRound({conversationId: group.conversationId, roundId: round.round.roundId})
  expect((await runtime.listDeliveries({messageId: next.message.messageId}))[0]?.state).toBe("queued")
})

async function createHarness() {
  const storeDir = await mkdtemp(join(tmpdir(), "wanex-local-team-adapter-"))
  tempDirs.push(storeDir)
  const storage = createStorageTestStore({
    kind: "local-system-service",
    mode: "persistent",
    storeDir,
    serviceBin
  })
  stores.push(storage)
  const runtime = new TeamConversationRuntime({ storage })
  const adapter = createLocalTeamConversationAdapter({ runtime, storage, teamStorage: storage })
  disposers.push(() => adapter.dispose())
  return { storage, runtime, adapter: {...adapter, assistants: createStoredAssistantLibrary(storage)} }
}

function stableDigest(value: string): string {
  return createHash("sha256").update(value).digest("hex")
}
