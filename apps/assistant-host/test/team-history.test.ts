import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { createStorageTestStore } from "@wanex/storage/testing";
import { createTeamHistoryTool } from "../src/team/context.js";

it("reads a complete Unicode public message in bounded chunks and rejects future, foreign and revoked reads", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wanex-group-history-"));
  const storage = createStorageTestStore({
    kind: "local-system-service",
    mode: "persistent",
    storeDir: dir,
    serviceBin: join(import.meta.dirname, "../../../target/debug/wanex-system-service"),
  });
  try {
    for (const id of ["group", "foreign"]) {
      await storage.putTeamConversation({ id, principalId: "assistant-host-team", mode: "peer" });
      await storage.putTeamParticipant({
        id: `user-${id}`,
        conversationId: id,
        principalId: "user",
        kind: "user",
      });
    }
    const member = await storage.provisionTeamParticipant({
      id: "member",
      conversationId: "group",
      principalId: "assistant",
      kind: "agent",
      agentSessionId: "private-member",
    });
    const write = async (id: string, text: string, conversationId = "group") =>
      storage.admitTeamMessage({
        id,
        conversationId,
        authorParticipantId: `user-${conversationId}`,
        targets: [{ kind: "all" }],
        content: [{ type: "text", id: `part-${id}`, text }],
        idempotencyKey: id,
      });
    const text = "x".repeat(7999) + "🌸" + "跨群不可见".repeat(2600);
    const message = await write("long", text);
    const boundary = await write("boundary", "Current question");
    const future = await write("future", "Not visible yet");
    await write("foreign-message", "Other group secret", "foreign");
    const tool = createTeamHistoryTool(storage, member, boundary);
    const read = async (input: Record<string, unknown>) => {
      const result = await tool.invoke({
        toolCallId: "read",
        sessionId: member.agentSessionId!,
        turnId: "turn",
        inputId: "input",
        input,
      } as never);
      if (!("content" in result) || result.content[0]?.type !== "json")
        throw new Error("Missing history evidence");
      return result.content[0].value as {
        text: string;
        nextOffset?: number;
        complete: boolean;
        revision: number;
      };
    };
    const first = await read({ messageId: message.id });
    expect(first.text).toBe("x".repeat(7999));
    expect(first.complete).toBe(false);
    let result = first,
      combined = first.text;
    while (result.nextOffset !== undefined) {
      result = await read({
        messageId: message.id,
        offset: result.nextOffset,
        revision: first.revision,
      });
      combined += result.text;
    }
    expect(combined).toBe(text);
    expect(result.complete).toBe(true);
    await expect(read({ messageId: message.id, offset: 8000 })).rejects.toThrow(/continuation/);
    await expect(read({ messageId: message.id, revision: 999 })).rejects.toThrow(/changed/);
    await expect(read({ messageId: future.id })).rejects.toThrow(/outside/);
    await expect(read({ messageId: "foreign-message" })).rejects.toThrow(/outside/);
    await expect(read({ beforeMessageId: "foreign-message" })).rejects.toThrow(/outside/);
    await storage.updateTeamParticipantState({ participantId: member.id, state: "left" });
    await expect(read({ messageId: message.id })).rejects.toThrow(/no longer/);
  } finally {
    await storage.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});
