import { createHash } from "node:crypto";
import type { ObjectiveRecord } from "@wanex/protocol";
import type { AppStore } from "./storage.js";
import type { WanexAppStartGoalRequest } from "./types-goal.js";

const PREFIX = "objective_conversation_";
const key = (id: string) => `wanex.app.goal-conversation.${id}`;
const digest = (value: unknown): string =>
  createHash("sha256").update(canonical(value)).digest("hex");
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  return JSON.stringify(value);
}

interface GoalConversation {
  readonly sessionId: string;
  readonly objective: string;
  readonly requestDigest: string;
  readonly conversation: NonNullable<WanexAppStartGoalRequest["conversation"]>;
}

/** Persist before publishing the objective so restart never loses its input or selection. */
export async function prepareGoalConversation(
  storage: AppStore,
  request: WanexAppStartGoalRequest,
): Promise<{ id: string; sessionId: string } | undefined> {
  if (request.conversation === undefined) return undefined;
  const value: GoalConversation = JSON.parse(
    JSON.stringify({
      sessionId: request.sessionId,
      objective: request.objective.trim(),
      requestDigest: digest({
        objective: request.objective,
        boundaries: request.boundaries ?? [],
        constraints: request.constraints ?? [],
        successCriteria: request.successCriteria,
        stopPolicy: request.stopPolicy ?? null,
        intent: request.conversation.requestFingerprint ?? {
          sessionId: request.sessionId,
          conversation: request.conversation,
        },
      }),
      conversation: request.conversation,
    }),
  );
  if (!value.conversation.content.length || Buffer.byteLength(JSON.stringify(value)) > 256 * 1024)
    throw new Error("Goal conversation input is empty or too large");
  const id = PREFIX + digest(request.idempotencyKey);
  if (request.id !== undefined && request.id !== id)
    throw new Error("Goal conversation identity does not match its input");
  await storage.compareAndApplyConfigMutations({
    conditions: [{ key: key(id), expectedRevision: null }],
    puts: [
      { key: key(id), value: { digest: digest(value), input: JSON.parse(JSON.stringify(value)) } },
    ],
    deletes: [],
  });
  const saved = await readSeed(storage, id);
  if (saved.requestDigest !== value.requestDigest)
    throw new Error("Goal request identity was reused for different input");
  const session = await storage.getSession(saved.sessionId);
  if (session === null) {
    await storage.createSession({
      id: saved.sessionId,
      title: value.objective.slice(0, 80),
      kind: "agent",
    });
  } else if (session.status !== "active" || session.scope !== undefined) {
    throw new Error("Goal requires an active ordinary conversation");
  }
  return { id, sessionId: saved.sessionId };
}

export async function readGoalConversation(
  storage: AppStore,
  objective: Pick<ObjectiveRecord, "id" | "sessionId" | "objective">,
): Promise<GoalConversation["conversation"] | undefined> {
  if (!objective.id.startsWith(PREFIX)) return undefined;
  const value = await readSeed(storage, objective.id);
  if (value.sessionId !== objective.sessionId || value.objective !== objective.objective)
    throw new Error("Goal conversation evidence is missing or changed");
  return value.conversation;
}

async function readSeed(storage: AppStore, id: string): Promise<GoalConversation> {
  const entry = await storage.getConfigEntry(key(id));
  const value = entry?.value as unknown as { digest: string; input: GoalConversation } | undefined;
  if (!entry || entry.revision !== 1 || !value?.input || digest(value.input) !== value.digest)
    throw new Error("Goal conversation evidence is missing or changed");
  return value.input;
}
