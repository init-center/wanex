export interface AssistantStreamPart {
  readonly outputPhase?: "commentary" | "partial_answer" | "final_answer";
  readonly invocationId: string;
  readonly partId: string;
  readonly type: "text" | "reasoning";
  readonly text: string;
}

export interface AssistantStream {
  readonly attemptId: string;
  readonly parts: readonly AssistantStreamPart[];
  readonly completedInvocationIds: readonly string[];
  readonly lastSequence: number;
  readonly updatedAt: number;
  readonly phase: "text" | "reasoning" | "waiting";
}

export interface AssistantPartDelta {
  readonly outputPhase?: AssistantStreamPart["outputPhase"];
  readonly attemptId: string;
  readonly invocationId: string;
  readonly partId: string;
  readonly partType: "text" | "reasoning";
  readonly text: string;
  readonly sequence: number;
  readonly at: number;
}

const MAX_STREAM_CHARS = 65_536;
const MAX_STREAM_PARTS = 64;
const MAX_COMPLETED_INVOCATIONS = 64;

export function shouldDiscardAssistantStream(state: string): boolean {
  return state === "succeeded" || state === "cancelled" || state === "interrupted";
}

export function appendAssistantPart(
  previous: AssistantStream | undefined,
  event: AssistantPartDelta,
): AssistantStream {
  const current = previous?.attemptId === event.attemptId ? previous : undefined;
  if (current !== undefined && (event.sequence <= current.lastSequence ||
      current.completedInvocationIds.includes(event.invocationId))) return current;
  const parts = [...(current?.parts ?? [])];
  const index = parts.findIndex(part => part.invocationId === event.invocationId && part.partId === event.partId);
  const existing = parts[index];
  if (existing !== undefined && existing.type !== event.partType) return current!;
  if (existing?.outputPhase !== undefined && event.outputPhase !== undefined && existing.outputPhase !== event.outputPhase) return current!;
  const outputPhase = event.outputPhase ?? existing?.outputPhase;
  const next: AssistantStreamPart = {
    invocationId: event.invocationId, partId: event.partId,
    type: event.partType, text: `${existing?.text ?? ""}${event.text}`,
    ...(outputPhase === undefined ? {} : { outputPhase }),
  };
  if (index < 0) parts.push(next); else parts[index] = next;
  return {
    attemptId: event.attemptId, parts: boundParts(parts),
    completedInvocationIds: current?.completedInvocationIds ?? [],
    lastSequence: event.sequence, updatedAt: event.at, phase: event.partType,
  };
}

export function checkpointAssistantStream(
  stream: AssistantStream | undefined,
  invocationId: string | undefined,
  sequence: number,
  at: number,
): AssistantStream | undefined {
  if (stream === undefined || invocationId === undefined) return stream;
  const completed = [...new Set([...stream.completedInvocationIds, invocationId])].slice(-MAX_COMPLETED_INVOCATIONS);
  const parts = stream.parts.filter(part => part.invocationId !== invocationId);
  return {
    ...stream, parts, completedInvocationIds: completed,
    lastSequence: Math.max(stream.lastSequence, sequence),
    updatedAt: Math.max(stream.updatedAt, at),
    phase: parts.length === 0 ? "waiting" : stream.phase,
  };
}

export function mergeAssistantStreams(
  current: AssistantStream | undefined,
  candidate: AssistantStream | undefined,
): AssistantStream | undefined {
  if (current === undefined) return candidate;
  if (candidate === undefined) return current;
  if (current.attemptId !== candidate.attemptId) return candidate;
  const latest = current.lastSequence > candidate.lastSequence ? current : candidate;
  const completed = [...new Set([...current.completedInvocationIds, ...candidate.completedInvocationIds])]
    .slice(-MAX_COMPLETED_INVOCATIONS);
  const parts = latest.parts.filter(part => !completed.includes(part.invocationId));
  return { ...latest, parts, completedInvocationIds: completed,
    phase: parts.length === 0 ? "waiting" : latest.phase };
}

export function assistantStreamText(stream: AssistantStream | undefined): string | undefined {
  const text = stream?.parts.filter(part => part.type === "text" && part.outputPhase !== "commentary").map(part => part.text).join("");
  return text ? text : undefined;
}

function boundParts(parts: readonly AssistantStreamPart[]): readonly AssistantStreamPart[] {
  let remaining = MAX_STREAM_CHARS;
  const bounded: AssistantStreamPart[] = [];
  for (const part of parts.slice(-MAX_STREAM_PARTS).reverse()) {
    if (remaining <= 0) break;
    const text = part.text.slice(-remaining);
    bounded.push({ ...part, text });
    remaining -= text.length;
  }
  return bounded.reverse();
}
