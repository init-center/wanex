import { expect, it } from "vite-plus/test";
import { isReadTeamConversationResult, isTeamRoundReceipt } from "../src/surface/validation/team.js";

const mention = { start: 0, end: 4, participantId: "member_222", displayName: "222" };
function fixture(mentions: unknown = [mention]) {
  const conversation = { conversationId: "group", title: "Group", mode: "discussion", state: "open", participantCount: 2, activeAgentCount: 1, activeRound: true, createdAt: 1, updatedAt: 2 };
  const message = { messageId: "message", authorParticipantId: "user", kind: "message", status: "sent", revision: 1, createdAt: 1, updatedAt: 1,
    content: [{ type: "text", partId: "part", text: "@222 帮我查一下天气", ...(mentions === undefined ? {} : { mentions }) }] };
  const round = { roundId: "round", sourceMessageId: "message", status: "running", expected: 1, replied: 0, passed: 0, failed: 0, cancelled: 0, createdAt: 1, updatedAt: 1 };
  return {
    receipt: { kind: "assistant.team-round.submitted", conversation, message, round, deliveries: [] },
    read: { kind: "assistant.team-conversation.found", page: { kind: "assistant.team-conversation-page", conversation, messages: [message], rounds: [round], deliveries: [], participants: [], assistants: [], work: [], observedAt: 2 } },
  };
}

it("accepts exact mention evidence in both serialized receipts and history pages", () => {
  for (const mentions of [[mention], []]) {
    const value = JSON.parse(JSON.stringify(fixture(mentions)));
    expect(isTeamRoundReceipt(value.receipt)).toBe(true);
    expect(isReadTeamConversationResult(value.read)).toBe(true);
  }
  const plain = fixture();
  delete (plain.receipt.message.content[0] as { mentions?: unknown }).mentions;
  expect(isTeamRoundReceipt(plain.receipt)).toBe(true);
  expect(isReadTeamConversationResult(plain.read)).toBe(true);
});

it.each([
  null, "@222", [{ ...mention, start: -1 }], [{ ...mention, end: 3 }],
  [{ ...mention, end: 500 }], [{ ...mention, displayName: "other" }],
  [{ ...mention, participantId: "" }], [{ ...mention, authority: "all" }],
  [mention, mention], Array(257).fill(mention),
])("rejects invalid mention presentation evidence: %j", mentions => {
  const value = fixture(mentions);
  expect(isTeamRoundReceipt(value.receipt)).toBe(false);
  expect(isReadTeamConversationResult(value.read)).toBe(false);
});

it("still rejects unrecognized text part fields", () => {
  const value = fixture();
  Object.assign(value.receipt.message.content[0]!, { internalMetadata: {} });
  expect(isTeamRoundReceipt(value.receipt)).toBe(false);
  expect(isReadTeamConversationResult(value.read)).toBe(false);
});

it.each([
  { status: "failed", sessionId: "member-session", accepted: true },
  { status: "cancelled", sessionId: "member-session", accepted: true },
  { status: "responding", sessionId: "member-session", accepted: false },
  { status: "failed", sessionId: "", accepted: false },
])("validates exact historical delivery references ($status, $sessionId)", ({ status, sessionId, accepted }) => {
  const { read } = fixture();
  const result = {
    ...read,
    page: {
      ...read.page,
      deliveries: [{
        deliveryId: "delivery", sourceMessageId: "message", roundId: "round",
        participantId: "member_222", status, createdAt: 1, updatedAt: 2,
        interruptedExecution: { sessionId, turnId: "member-turn" },
      }],
    },
  };
  expect(isReadTeamConversationResult(result)).toBe(accepted);
});
