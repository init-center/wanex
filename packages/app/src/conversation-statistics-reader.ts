import { createHash } from "node:crypto";
import type { JsonValue, SessionAccountingSnapshot, SessionTurnRecord } from "@wanex/protocol";
import { projectConversationContext } from "./conversation-context.js";
import { projectConversationStatistics } from "./conversation-statistics.js";
import { decodeStatistics, record, StatisticsSources } from "./conversation-statistics-source.js";
import type { AppStore } from "./storage.js";
import type { WanexAppConversationStatistics } from "./types-conversation-operation.js";

const VERSION = 2;
const OBSERVATION_LIMIT = 32;
export interface StatisticsRead {
  readonly statistics?: WanexAppConversationStatistics;
  readonly statisticsPending: boolean;
  readonly statisticsRevision: number;
}

interface StatisticsOwner {
  readonly sessionId: string;
  readonly turnId: string;
  readonly endpointDigest: string;
  readonly historyDigest: string;
}
interface Observation {
  readonly key: string;
  readonly contextRevision: number;
  readonly summaryContextRevision: number;
  readonly owner?: StatisticsOwner;
  readonly revision: number;
  readonly read: StatisticsRead;
}

/** Storage owns source revisions; App owns normalization and context semantics.
 * Keep one whole accepted snapshot during refresh, never a mixture of source cuts.
 * Observations are bounded read fallbacks, not execution or freshness authority. */
export class ConversationStatisticsReader {
  readonly #inflight = new Map<string, Promise<StatisticsRead>>();
  readonly #observed = new Map<string, Observation>();
  constructor(readonly storage: AppStore) {}

  async cached(sessionId: string, turn: SessionTurnRecord): Promise<StatisticsRead> {
    try {
      const snapshot = await this.storage.readSessionAccounting({ sessionId, version: VERSION });
      return (await this.#cached(snapshot, sessionId, turn)).read;
    } catch {
      // An optional read failure must neither break the transcript nor erase a
      // previously accepted snapshot belonging to this exact turn/model.
      return this.#fallback(sessionId, turn);
    }
  }
  async current(sessionId: string, turn: SessionTurnRecord): Promise<StatisticsRead> {
    const key = turnKey(turn);
    const existing = this.#inflight.get(key);
    if (existing) return existing;
    const work = this.#update(sessionId, turn).catch(() => this.#fallback(sessionId, turn));
    this.#inflight.set(key, work);
    try { return await work; }
    finally { if (this.#inflight.get(key) === work) this.#inflight.delete(key); }
  }
  #fallback(sessionId: string, turn: SessionTurnRecord): StatisticsRead {
    const previous = this.#observed.get(sessionId);
    return previous?.key === turnKey(turn) && turn.sessionId === sessionId
      ? { ...previous.read, statisticsPending: previous.read.statistics === undefined ? previous.read.statisticsPending : true }
      : { statisticsPending: true, statisticsRevision: 0 };
  }
  #remember(snapshot: SessionAccountingSnapshot, turn: SessionTurnRecord, read: StatisticsRead, owner?: StatisticsOwner,
    summaryContextRevision = snapshot.checkpoint?.contextRevision ?? 0): void {
    const previous = this.#observed.get(turn.sessionId);
    if (previous && (previous.revision > snapshot.revision || previous.contextRevision > snapshot.contextRevision)) return;
    this.#observed.delete(turn.sessionId);
    this.#observed.set(turn.sessionId, { key: turnKey(turn), ...(owner === undefined ? {} : { owner }),
      revision: snapshot.revision, contextRevision: snapshot.contextRevision, summaryContextRevision, read });
    if (this.#observed.size > OBSERVATION_LIMIT) this.#observed.delete(this.#observed.keys().next().value!);
  }
  async #owner(sessionId: string, turn: SessionTurnRecord, saved?: StatisticsOwner): Promise<StatisticsOwner> {
    const known = this.#observed.get(sessionId)?.owner ?? saved;
    if (known && matchesTurn(known, turn)) return known;
    // Editing history admits a different immutable turn. A turn boundary needs
    // only revision identities; ordinary streaming reads need no transcript scan.
    const history = await this.storage.readSessionHistory(sessionId);
    if (history.sessionId !== sessionId) throw new Error("Mismatched statistics history");
    return { sessionId, turnId: turn.id, endpointDigest: turn.executionBinding.modelEndpoint.endpointDigest,
      historyDigest: createHash("sha256").update(JSON.stringify(history.revisions.map(item => item.id).sort())).digest("hex") };
  }
  async #cached(snapshot: SessionAccountingSnapshot, sessionId: string, turn: SessionTurnRecord): Promise<{ read: StatisticsRead; owner?: StatisticsOwner; contextInvalidated?: boolean }> {
    const saved = snapshot.checkpoint;
    if (snapshot.sessionId !== sessionId || turn.sessionId !== sessionId) {
      this.#observed.delete(sessionId);
      return { read: { statisticsPending: true, statisticsRevision: 0 } };
    }
    const previous = this.#observed.get(sessionId);
    if (previous?.key === turnKey(turn) && (previous.revision > snapshot.revision || previous.contextRevision > snapshot.contextRevision))
      return { read: previous.read, ...(previous.owner === undefined ? {} : { owner: previous.owner }) };
    if (!snapshot.hasUsage || saved === undefined || saved.revision < snapshot.resetRevision || saved.revision > snapshot.revision) {
      const read = { statisticsPending: snapshot.hasUsage, statisticsRevision: snapshot.revision };
      this.#remember(snapshot, turn, read);
      return { read };
    }
    let decoded: ReturnType<typeof decodeCheckpoint>;
    try { decoded = decodeCheckpoint(saved.summary, sessionId); }
    catch {
      const read = { statisticsPending: snapshot.hasUsage, statisticsRevision: snapshot.revision };
      this.#remember(snapshot, turn, read);
      return { read };
    }
    const owner = await this.#owner(sessionId, turn, decoded.owner);
    const compatible = decoded.owner?.endpointDigest === owner.endpointDigest && decoded.owner.historyDigest === owner.historyDigest;
    const latest = this.#observed.get(sessionId);
    if (compatible && latest?.key === turnKey(turn) && (latest.read.statisticsRevision > saved.revision ||
      (latest.read.statisticsRevision === saved.revision && latest.summaryContextRevision > saved.contextRevision)))
      return { read: latest.read, ...(latest.owner === undefined ? {} : { owner: latest.owner }) };
    let statistics = decoded.statistics;
    // A genuine history/model replacement revokes context, not cumulative usage.
    // An ordinary source watermark advance keeps the entire older snapshot.
    if (!compatible && statistics?.contextUsage !== undefined) {
      const { contextUsage: _invalidated, ...usage } = statistics;
      statistics = usage;
    }
    const read = { ...(statistics === undefined ? {} : { statistics }),
      statisticsPending: !compatible || saved.revision !== snapshot.revision || saved.contextRevision !== snapshot.contextRevision,
      statisticsRevision: saved.revision };
    this.#remember(snapshot, turn, read, owner);
    return { read, owner, contextInvalidated: !compatible };
  }
  async #update(sessionId: string, turn: SessionTurnRecord): Promise<StatisticsRead> {
    // Read projections may race real work, but may never retry that work. Two
    // bounded observation attempts handle an intervening commit; otherwise the
    // next ordinary refresh catches up from the durable source watermark.
    for (let attempt = 0; attempt < 2; attempt++) {
      let snapshot = await this.storage.readSessionAccounting({ sessionId, version: VERSION, changes: true });
      const { read: cached, owner: savedOwner, contextInvalidated } = await this.#cached(snapshot, sessionId, turn);
      if (snapshot.sessionId !== sessionId || turn.sessionId !== sessionId) return cached;
      if (snapshot.checkpoint?.revision === snapshot.revision && !cached.statisticsPending) return cached;
      let sources: StatisticsSources;
      try {
        if (snapshot.checkpoint !== undefined && snapshot.checkpoint.summary !== null && cached.statistics === undefined) throw new Error("Invalid statistics summary");
        if (snapshot.checkpoint !== undefined && snapshot.checkpoint.state === undefined) throw new Error("Missing accounting fold state");
        sources = new StatisticsSources(sessionId, snapshot.checkpoint?.state);
      }
      catch {
        sources = new StatisticsSources(sessionId);
        snapshot = await this.storage.readSessionAccounting({ sessionId, version: VERSION, changes: true, afterRevision: 0 });
      }
      const revision = snapshot.revision;
      for (;;) {
        if (snapshot.changes === undefined || snapshot.revision !== revision) break;
        for (const change of snapshot.changes) sources.apply(change);
        if (!snapshot.hasMore) break;
        const next = snapshot.throughRevision;
        if (next === undefined) throw new Error("Missing accounting page cursor");
        snapshot = await this.storage.readSessionAccounting({ sessionId, version: VERSION, changes: true, afterRevision: next, expectedRevision: revision });
      }
      if (snapshot.changes === undefined || snapshot.revision !== revision) continue;
      let owner = savedOwner ?? await this.#owner(sessionId, turn);
      let contextUsage = cached.statistics?.contextUsage;
      if (sources.invocations.size > 0 && (contextInvalidated || cached.statistics === undefined || snapshot.checkpoint?.contextRevision !== snapshot.contextRevision)) {
        if (cached.statistics?.contextUsage !== undefined && ![...sources.invocations.values()].some(invocation =>
          invocation.turnId === turn.id && invocation.state === "succeeded" && invocation.assistantMessageId !== undefined &&
          invocation.responseCheckpoint?.contextUsage !== undefined)) return { ...cached, statisticsPending: true };
        const [messages, activeEpoch, epochs] = await Promise.all([
          this.storage.listSessionMessages({ sessionId }), this.storage.getActiveContextEpoch({ sessionId }),
          this.storage.listContextEpochs({ sessionId }),
        ]);
        const contextTurnId = messages.at(-1)?.turnId;
        const contextTurn = contextTurnId === undefined || contextTurnId === turn.id ? turn : await this.storage.getSessionTurn(contextTurnId);
        if (contextTurn !== null && contextTurn.id !== turn.id) owner = await this.#owner(sessionId, contextTurn);
        contextUsage = contextTurn === null ? undefined : await projectConversationContext({
          turn: contextTurn, invocations: [...sources.invocations.values()], messages, activeEpoch, epochs,
        });
      }
      if (contextUsage === undefined && cached.statistics?.contextUsage !== undefined) {
        // No successful new anchor yet (or a racing optional context read).
        // Leave the durable complete snapshot intact, also across process restart.
        return { ...cached, statisticsPending: true };
      }
      const statistics = projectConversationStatistics({ sessionId }, [...sources.invocations.values()], [...sources.tools.values()], contextUsage,
        [...sources.turns.values()], [...sources.calls.values()].map(call => call.record));
      const accepted = await this.storage.checkpointSessionAccounting({ sessionId, version: VERSION,
        expectedRevision: revision, contextRevision: snapshot.contextRevision,
        summary: statistics === undefined ? null : json({ statistics, owner }), state: sources.checkpoint(),
      });
      if (accepted) {
        const read = { ...(statistics === undefined ? {} : { statistics }), statisticsPending: false, statisticsRevision: revision };
        this.#remember(snapshot, turn, read, owner, snapshot.contextRevision);
        return read;
      }
    }
    return this.cached(sessionId, turn);
  }
}

function json(value: unknown): JsonValue { return JSON.parse(JSON.stringify(value)) as JsonValue; }
function turnKey(turn: SessionTurnRecord): string {
  return JSON.stringify([turn.sessionId, turn.id, turn.executionBinding.modelEndpoint.endpointDigest]);
}
function matchesTurn(owner: StatisticsOwner, turn: SessionTurnRecord): boolean {
  return owner.sessionId === turn.sessionId && owner.turnId === turn.id && owner.endpointDigest === turn.executionBinding.modelEndpoint.endpointDigest;
}
function decodeCheckpoint(value: JsonValue, sessionId: string): { statistics?: WanexAppConversationStatistics; owner?: StatisticsOwner } {
  if (value === null) return {};
  const item = record(value), owner = record(item.owner);
  for (const key of ["sessionId", "turnId", "endpointDigest", "historyDigest"] as const)
    if (typeof owner[key] !== "string" || owner[key].length === 0) throw new Error("Invalid statistics owner");
  if (owner.sessionId !== sessionId) throw new Error("Mismatched statistics owner");
  const statistics = decodeStatistics(item.statistics!);
  return { ...(statistics === undefined ? {} : { statistics }), owner: owner as unknown as StatisticsOwner };
}
