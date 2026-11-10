import { buildSupportBundle as buildColdSupportBundle } from "./diagnostics/support-bundle.js";
import { resolveRuntimeHostDiagnostics } from "@wanex/runtime/host";
import {
  projectWanexAppRecentSessionsReadModel,
  projectWanexAppSessionInputProvenanceReadModel,
  projectWanexAppSessionTranscriptReadModel,
} from "./read-model.js";
import { runWanexAppSafeCommand } from "./result-envelope.js";
import type { WanexAppCommandContext } from "./command-context.js";
import type { WanexAppDiagnosticsCommands } from "./types-diagnostics.js";
import type { WanexAppLifecycleCommands } from "./types-lifecycle.js";
import type { WanexAppReadModelCommands } from "./types-read-model.js";
import type { WanexAppResultEnvelopeCommands } from "./types-result-envelope.js";
import type { SessionInputState } from "@wanex/protocol";

const DEFAULT_SESSION_TRANSCRIPT_LIMIT = 100;
const MAX_SESSION_TRANSCRIPT_LIMIT = 200;
const MAX_TRANSCRIPT_INPUTS_PER_STATE = 100;
const MAX_TOOL_ACTIVITY_SOURCE_IDS = 200;
const visibleInputStates = [
  "admitted",
  "control_pending",
  "failed",
  "cancelled",
  "rejected",
] as const satisfies readonly SessionInputState[];

export type WanexAppSystemCommandGroup = WanexAppDiagnosticsCommands &
  WanexAppReadModelCommands &
  WanexAppResultEnvelopeCommands &
  WanexAppLifecycleCommands;

export function createWanexAppSystemCommands(
  context: WanexAppCommandContext,
  isDisposed: () => boolean,
): WanexAppSystemCommandGroup {
  return {
    async readDiagnostics(diagnosticsOptions = {}) {
      context.assertActive();
      return await context.runtime.app.getDiagnostics({
        jobLimit: 50,
        pluginLimit: 50,
        ...(diagnosticsOptions.runtimeHost === undefined
          ? {}
          : { runtimeHost: diagnosticsOptions.runtimeHost }),
        ...(diagnosticsOptions.now === undefined
          ? {}
          : { now: diagnosticsOptions.now }),
      });
    },
    async buildSupportBundle(bundleOptions = {}) {
      context.assertActive();
      const activeModelEndpointId =
        await context.refreshActiveModelEndpointId();
      const runtimeHostDiagnostics =
        bundleOptions.runtimeHost === undefined
          ? undefined
          : await resolveRuntimeHostDiagnostics(bundleOptions.runtimeHost, {
              ...(bundleOptions.now === undefined
                ? {}
                : { now: bundleOptions.now }),
              jobLimit: bundleOptions.jobLimit ?? 20,
            });
      return await buildColdSupportBundle({
        storage: context.runtime.app.storage,
        modelEndpointIds: [activeModelEndpointId],
        eventLimit: bundleOptions.eventLimit ?? 20,
        jobLimit: bundleOptions.jobLimit ?? 20,
        pluginLimit: 20,
        ...(runtimeHostDiagnostics === undefined
          ? {}
          : {
              runtimeHost: runtimeHostDiagnostics.summary,
              ...(runtimeHostDiagnostics.health === undefined
                ? {}
                : { runtimeHostHealth: runtimeHostDiagnostics.health }),
            }),
        ...(bundleOptions.now === undefined ? {} : { now: bundleOptions.now }),
      });
    },
    async readRecentSessions(request = {}) {
      context.assertActive();
      const limit = normalizeRecentSessionLimit(request.limit);
      const sessions = await context.runtime.storage.listSessions({
        unscopedOnly: request.unscopedOnly ?? false,
        ...(request.kind === undefined ? {} : { kind: request.kind }),
        ...(request.status === undefined ? {} : { status: request.status }),
        limit,
      });
      return projectWanexAppRecentSessionsReadModel(sessions, limit);
    },
    async readSessionInputProvenance(request) {
      context.assertActive();
      const inputs = await context.runtime.storage.listSessionInputs({
        sessionId: request.sessionId,
      });
      return projectWanexAppSessionInputProvenanceReadModel(
        request.sessionId,
        inputs,
      );
    },
    async readSessionTranscript(request) {
      context.assertActive();
      if (request.atSequence !== undefined) {
        return readExactTranscriptMessage(context, request);
      }
      const limit = normalizeSessionTranscriptLimit(request.limit);
      const [messageWindow, inputWindows, history] = await Promise.all([
        context.runtime.storage.listSessionMessages({
          sessionId: request.sessionId,
          includeSuperseded: request.includeSuperseded ?? false,
          ...(request.beforeSequence === undefined
            ? {}
            : { beforeSequence: request.beforeSequence }),
          limit: limit + 1,
        }),
        request.beforeSequence === undefined
          ? Promise.all(
              visibleInputStates.map((status) =>
                context.runtime.storage.listSessionInputs({
                  sessionId: request.sessionId,
                  status,
                  limit: MAX_TRANSCRIPT_INPUTS_PER_STATE + 1,
                  transcriptInputsOnly: true,
                }),
              ),
            )
          : Promise.resolve(visibleInputStates.map(() => [])),
        context.runtime.storage.readSessionHistory(request.sessionId),
      ]);
      const candidateMessages =
        messageWindow.length > limit ? messageWindow.slice(1) : messageWindow;
      const boundaryTurnIds = [
        candidateMessages[0]?.turnId,
        candidateMessages.at(-1)?.turnId,
      ].filter((turnId): turnId is string => turnId !== undefined);
      const boundaryMessages =
        boundaryTurnIds.length === 0
          ? []
          : await context.runtime.storage.listSessionMessages({
              sessionId: request.sessionId,
              turnIds: [...new Set(boundaryTurnIds)],
            });
      const superseded = (sequence: number): boolean => history.revisions.some(revision => sequence >= revision.fromSequence && sequence <= revision.throughSequence);
      const messages = mergeSessionMessages(candidateMessages, boundaryMessages)
        .filter(message => request.includeSuperseded || !superseded(message.sequence));
      const turnIds = [...new Set(messages.map((message) => message.turnId))];
      const sourceMessageIds = messages.flatMap((message) =>
        message.content.some((part) => part.type === "tool_call")
          ? [message.id]
          : [],
      );
      const [turns, toolActivityWindows] = await Promise.all([
        turnIds.length === 0
          ? Promise.resolve([])
          : context.runtime.storage.listSessionTurns({
              sessionId: request.sessionId,
              turnIds,
            }),
        Promise.all(
          chunk(sourceMessageIds, MAX_TOOL_ACTIVITY_SOURCE_IDS).map(
            (sourceMessageIds) =>
              context.runtime.storage.listToolActivities({
                sessionId: request.sessionId,
                sourceMessageIds,
              }),
          ),
        ),
      ]);
      const liveInputsTruncated =
        inputWindows.some(
          (inputs) => inputs.length > MAX_TRANSCRIPT_INPUTS_PER_STATE,
        );
      const inputs = inputWindows.flatMap((rows) =>
        rows.slice(-MAX_TRANSCRIPT_INPUTS_PER_STATE),
      );
      const sourceInputs = await transcriptSourceInputs(context, request.sessionId, messages, inputs);
      const nextBeforeSequence = messages[0]?.sequence;
      const contextEvents = [];
      // Filter before the native limit so unrelated events cannot crowd out a
      // visible compaction. Paging uses durable cursors, not polling.
      for (const ids of chunk(messages.map(message => message.id), 200)) {
        let after: import("@wanex/protocol").EventCursor | undefined;
        for (;;) {
          const eventPage = await context.runtime.storage.queryEvents({ scope: {sessionId: request.sessionId}, type: "context.compaction.applied", sourceMessageIds: ids, limit: 200, ...(after === undefined ? {} : {after}) });
          contextEvents.push(...eventPage);
          if (eventPage.length < 200) break;
          const last = eventPage.at(-1)!;
          after = { occurredAt: last.occurredAt, eventId: last.id };
        }
      }
      const hasMore = nextBeforeSequence !== undefined && (await context.runtime.storage.listSessionMessages({ sessionId: request.sessionId, beforeSequence: nextBeforeSequence, limit: 1, includeSuperseded: request.includeSuperseded ?? false })).length > 0;
      const projected = projectWanexAppSessionTranscriptReadModel(request.sessionId, {
        inputs: [...new Map([...inputs, ...sourceInputs].map(input => [input.id, input])).values()],
        messages,
        turns,
        toolActivities: toolActivityWindows.flat(),
        contextEvents,
      }, {
        limit,
        hasMore,
        ...(hasMore ? { nextBeforeSequence } : {}),
        liveInputsTruncated,
      });
      return { ...projected, history, rows: projected.rows.map(row => row.sequence !== undefined && superseded(row.sequence) ? { ...row, superseded: true } : row) };
    },
    async readExtensionContributions() {
      context.assertActive();
      return context.extensions.readModel();
    },
    async safeCommand(request) {
      return await runWanexAppSafeCommand(request);
    },
    async shutdown() {
      const repeated = isDisposed();
      await context.dispose();
      return {
        disposed: true,
        repeated,
      };
    },
  };
}

function chunk<T>(values: readonly T[], size: number): readonly (readonly T[])[] {
  const result: T[][] = [];
  for (let offset = 0; offset < values.length; offset += size) {
    result.push(values.slice(offset, offset + size));
  }
  return result;
}

function normalizeRecentSessionLimit(limit: number | undefined): number {
  if (limit === undefined) {
    return 10;
  }
  if (!Number.isInteger(limit) || limit <= 0) {
    throw new Error("recent session limit must be a positive integer");
  }
  return limit;
}

async function readExactTranscriptMessage(
  context: WanexAppCommandContext,
  request: import("./types-read-model.js").WanexAppReadSessionTranscriptRequest,
): Promise<import("./types-read-model.js").WanexAppSessionTranscriptReadModel> {
  const sequence = request.atSequence!;
  if (!Number.isSafeInteger(sequence) || sequence < 1 || sequence >= Number.MAX_SAFE_INTEGER ||
      request.beforeSequence !== undefined || request.limit !== undefined) {
    throw new Error("exact transcript sequence must be a positive safe integer and cannot be combined with pagination");
  }
  const [window, history] = await Promise.all([
    context.runtime.storage.listSessionMessages({
      sessionId: request.sessionId, beforeSequence: sequence + 1, limit: 1,
      includeSuperseded: request.includeSuperseded ?? false,
    }),
    context.runtime.storage.readSessionHistory(request.sessionId),
  ]);
  const messages = window.filter(message => message.sequence === sequence);
  const turnIds = [...new Set(messages.flatMap(message => message.turnId === undefined ? [] : [message.turnId]))];
  const turns = turnIds.length === 0 ? [] : await context.runtime.storage.listSessionTurns({ sessionId: request.sessionId, turnIds });
  const inputs = await transcriptSourceInputs(context, request.sessionId, messages);
  const projected = projectWanexAppSessionTranscriptReadModel(request.sessionId, { inputs, messages, turns }, {
    limit: 1, hasMore: false, liveInputsTruncated: false,
  });
  return { ...projected, history, rows: projected.rows.map(row => history.revisions.some(revision =>
    sequence >= revision.fromSequence && sequence <= revision.throughSequence) ? { ...row, superseded: true } : row) };
}

/** Bounded exact input provenance, including completed and paged user messages. */
async function transcriptSourceInputs(context: WanexAppCommandContext, sessionId: string, messages: readonly import("@wanex/protocol").SessionMessageRecord[], knownInputs: readonly import("@wanex/protocol").SessionInputRecord[] = []) {
  const known = new Set(knownInputs.map(input => input.id));
  const missing = messages.filter(message => message.role === "user" && message.inputId !== undefined && !known.has(message.inputId));
  const inputIds = new Set(missing.map(message => message.inputId));
  const turnIds = [...new Set(missing.map(message => message.turnId))];
  const inputs: import("@wanex/protocol").SessionInputRecord[] = [];
  for (const ids of chunk(turnIds, 8)) {
    const queues = await Promise.all(ids.map(lookupTurnId => context.runtime.storage.readSessionTurnQueue({ sessionId, lookupTurnId })));
    for (const queue of queues) if (queue.lookup?.input.sessionId === sessionId && inputIds.has(queue.lookup.input.id)) inputs.push(queue.lookup.input);
  }
  return inputs;
}

function normalizeSessionTranscriptLimit(limit: number | undefined): number {
  if (limit === undefined) return DEFAULT_SESSION_TRANSCRIPT_LIMIT;
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > MAX_SESSION_TRANSCRIPT_LIMIT
  ) {
    throw new Error(
      `session transcript limit must be an integer between 1 and ${MAX_SESSION_TRANSCRIPT_LIMIT}`,
    );
  }
  return limit;
}

function mergeSessionMessages<T extends { readonly id: string; readonly sequence: number }>(
  first: readonly T[],
  second: readonly T[],
): readonly T[] {
  const byId = new Map<string, T>();
  for (const message of [...first, ...second]) byId.set(message.id, message);
  return [...byId.values()].sort(
    (left, right) => left.sequence - right.sequence,
  );
}
