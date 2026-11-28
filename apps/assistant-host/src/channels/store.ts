import type { JsonValue } from "@wanex/protocol";
import type { CoreStore } from "@wanex/storage";
import type {
  ChannelDmPolicy,
  ChannelPlatform,
  FeishuDomain,
  ScheduleChannelPushBinding,
  ScheduleChannelPushDeliveryRecord,
} from "./model.js";

const VALID_PLATFORMS: ReadonlySet<string> = new Set([
  "wechat",
  "wecom",
  "feishu",
  "dingtalk",
  "qq",
  "telegram",
]);

export const CHANNELS_RECORDS_KEY = "assistant.channels.records.v1";
export const CHANNELS_ROUTES_KEY = "assistant.channels.routes.v1";
export const CHANNELS_CURSORS_KEY = "assistant.channels.cursors.v1";
export const CHANNELS_ROUTES_KEY_PREFIX = "assistant.channels.routes.v2.";
export const CHANNELS_CURSORS_KEY_PREFIX = "assistant.channels.cursors.v2.";
export const CHANNELS_SCHEDULE_PUSHES_KEY = "assistant.channels.schedule-pushes.v1";

export function channelRoutesConfigKey(channelId: string): string {
  return `${CHANNELS_ROUTES_KEY_PREFIX}${channelId}`;
}

export function channelCursorConfigKey(channelId: string): string {
  return `${CHANNELS_CURSORS_KEY_PREFIX}${channelId}`;
}

const MAX_CAS_RETRIES = 6;
const MAX_STORED_CHANNELS = 32;
const MAX_ROUTES = 512;
const MAX_CONTEXT_TOKENS_PER_CHANNEL = 64;
const MAX_DELIVERED_SCHEDULE_TURNS = 128;

export interface StoredChannelRecord {
  readonly channelId: string;
  readonly platform: ChannelPlatform;
  readonly label: string;
  readonly enabled: boolean;
  /** Keychain secret reference; plaintext tokens are never stored in SQLite. */
  readonly credentialRef: string;
  readonly baseUrl?: string;
  readonly authUrl?: string;
  readonly domain?: FeishuDomain;
  readonly botId?: string;
  readonly botUsername?: string;
  readonly robotCode?: string;
  readonly ownerUserId?: string;
  readonly ownerChatId?: string;
  readonly ownerLabel?: string;
  readonly dmPolicy: ChannelDmPolicy;
  readonly allowedPeerIds: readonly string[];
  readonly allowGroups: boolean;
  readonly assistantId?: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly lastActivityAt?: number;
}

export interface StoredChannelRoute {
  readonly sessionId?: string;
  readonly assistantId?: string;
  readonly updatedAt: number;
}

export interface StoredChannelCursor {
  readonly wechatBuf?: string;
  readonly telegramOffset?: number;
  readonly wechatContextTokens?: Readonly<Record<string, string>>;
  readonly updatedAt: number;
}

export interface StoredSchedulePushState {
  readonly bindings: Readonly<Record<string, ScheduleChannelPushBinding>>;
  readonly deliveredTurnIds: readonly string[];
}

export type ChannelStoragePort = Pick<
  CoreStore,
  "getConfigEntry" | "compareAndApplyConfigMutations"
> &
  Partial<Pick<CoreStore, "listConfigEntries" | "getSessionTurn" | "listSessionMessages">>;

export class LocalChannelStore {
  readonly #storage: ChannelStoragePort;

  constructor(storage: ChannelStoragePort) {
    this.#storage = storage;
  }

  async listRecords(): Promise<readonly StoredChannelRecord[]> {
    const entry = await this.#storage.getConfigEntry(CHANNELS_RECORDS_KEY);
    return entry === null ? [] : parseStoredRecords(entry.value);
  }

  async getRecord(channelId: string): Promise<StoredChannelRecord | undefined> {
    const records = await this.listRecords();
    return records.find((item) => item.channelId === channelId);
  }

  async mutateRecords(
    updater: (records: readonly StoredChannelRecord[]) => readonly StoredChannelRecord[],
  ): Promise<readonly StoredChannelRecord[]> {
    for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt += 1) {
      const entry = await this.#storage.getConfigEntry(CHANNELS_RECORDS_KEY);
      const current = entry === null ? [] : parseStoredRecords(entry.value);
      const next = updater(current).slice(0, MAX_STORED_CHANNELS);
      const result = await this.#storage.compareAndApplyConfigMutations({
        conditions: [
          { key: CHANNELS_RECORDS_KEY, expectedRevision: entry === null ? null : entry.revision },
        ],
        puts: [
          {
            key: CHANNELS_RECORDS_KEY,
            value: serializeStoredRecords(next),
          },
        ],
        deletes: [],
      });
      if (result.kind === "applied") {
        return next;
      }
    }
    throw new Error("Could not persist channel configuration due to concurrent updates.");
  }

  async readRouteRecord(channelId: string, peerId: string): Promise<StoredChannelRoute | undefined> {
    const perChannelKey = channelRoutesConfigKey(channelId);
    const entry = await this.#storage.getConfigEntry(perChannelKey);
    if (entry !== null) {
      const routes = parseStoredRoutes(entry.value);
      return routes[peerId] ?? routes[routeKey(channelId, peerId)];
    }
    const legacy = await this.#storage.getConfigEntry(CHANNELS_ROUTES_KEY);
    if (legacy === null) return undefined;
    const routes = parseStoredRoutes(legacy.value);
    return routes[routeKey(channelId, peerId)];
  }

  async readRoute(channelId: string, peerId: string): Promise<string | undefined> {
    const route = await this.readRouteRecord(channelId, peerId);
    return route?.sessionId;
  }

  async saveRoute(channelId: string, peerId: string, sessionId: string, now = Date.now()): Promise<void> {
    await this.#mutateChannelRoutes(channelId, (current) => {
      const existing = current[peerId];
      return pruneRoutes({
        ...current,
        [peerId]: {
          sessionId,
          ...(existing?.assistantId === undefined ? {} : { assistantId: existing.assistantId }),
          updatedAt: now,
        },
      });
    }, "Could not persist channel route due to concurrent updates.");
  }

  async deleteRoute(channelId: string, peerId: string): Promise<void> {
    await this.#mutateChannelRoutes(channelId, (current) => {
      const existing = current[peerId];
      if (!existing || existing.sessionId === undefined) return undefined;
      const next = { ...current };
      if (existing.assistantId !== undefined) {
        next[peerId] = { assistantId: existing.assistantId, updatedAt: Date.now() };
      } else {
        delete next[peerId];
      }
      return next;
    }, "Could not delete channel route due to concurrent updates.");
  }

  async setPeerAssistant(
    channelId: string,
    peerId: string,
    assistantId: string | undefined,
    now = Date.now(),
  ): Promise<void> {
    await this.#mutateChannelRoutes(channelId, (current) => {
      const next = { ...current };
      if (assistantId === undefined) {
        if (!(peerId in next)) return undefined;
        delete next[peerId];
      } else {
        // Switching assistant starts a fresh session route so the new assistant identity takes effect cleanly.
        next[peerId] = { assistantId, updatedAt: now };
      }
      return pruneRoutes(next);
    }, "Could not persist peer assistant route due to concurrent updates.");
  }

  async deleteRoutesForChannel(channelId: string): Promise<void> {
    const perChannelKey = channelRoutesConfigKey(channelId);
    for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt += 1) {
      const entry = await this.#storage.getConfigEntry(perChannelKey);
      if (entry === null) break;
      const result = await this.#storage.compareAndApplyConfigMutations({
        conditions: [{ key: perChannelKey, expectedRevision: entry.revision }],
        puts: [],
        deletes: [perChannelKey],
      });
      if (result.kind === "applied") break;
    }
    const prefix = `${channelId}:`;
    for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt += 1) {
      const entry = await this.#storage.getConfigEntry(CHANNELS_ROUTES_KEY);
      if (entry === null) return;
      const current = parseStoredRoutes(entry.value);
      const next: Record<string, StoredChannelRoute> = {};
      let changed = false;
      for (const [k, v] of Object.entries(current)) {
        if (k.startsWith(prefix)) {
          changed = true;
        } else {
          next[k] = v;
        }
      }
      if (!changed) return;
      const result = await this.#storage.compareAndApplyConfigMutations({
        conditions: [{ key: CHANNELS_ROUTES_KEY, expectedRevision: entry.revision }],
        puts: [{ key: CHANNELS_ROUTES_KEY, value: serializeRoutes(next) }],
        deletes: [],
      });
      if (result.kind === "applied") return;
    }
    throw new Error("Could not delete channel routes due to concurrent updates.");
  }

  async #mutateChannelRoutes(
    channelId: string,
    updater: (current: Record<string, StoredChannelRoute>) => Record<string, StoredChannelRoute> | undefined,
    conflictMessage: string,
  ): Promise<void> {
    const perChannelKey = channelRoutesConfigKey(channelId);
    const legacyPrefix = `${channelId}:`;
    for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt += 1) {
      const entry = await this.#storage.getConfigEntry(perChannelKey);
      let current: Record<string, StoredChannelRoute>;
      if (entry !== null) {
        current = parseStoredRoutes(entry.value);
      } else {
        const legacy = await this.#storage.getConfigEntry(CHANNELS_ROUTES_KEY);
        current = {};
        if (legacy !== null) {
          for (const [k, v] of Object.entries(parseStoredRoutes(legacy.value))) {
            if (k.startsWith(legacyPrefix)) {
              current[k.slice(legacyPrefix.length)] = v;
            }
          }
        }
      }
      const next = updater(current);
      if (next === undefined) return;
      const result = await this.#storage.compareAndApplyConfigMutations({
        conditions: [
          { key: perChannelKey, expectedRevision: entry === null ? null : entry.revision },
        ],
        puts: [{ key: perChannelKey, value: serializeRoutes(next) }],
        deletes: [],
      });
      if (result.kind === "applied") return;
    }
    throw new Error(conflictMessage);
  }

  async readCursor(channelId: string): Promise<StoredChannelCursor | undefined> {
    const perChannelKey = channelCursorConfigKey(channelId);
    const entry = await this.#storage.getConfigEntry(perChannelKey);
    if (entry !== null) {
      return parseSingleCursor(entry.value);
    }
    const legacy = await this.#storage.getConfigEntry(CHANNELS_CURSORS_KEY);
    if (legacy === null) return undefined;
    const map = parseStoredCursors(legacy.value);
    return map[channelId];
  }

  async updateCursor(
    channelId: string,
    updater: (current: StoredChannelCursor | undefined) => StoredChannelCursor | undefined,
  ): Promise<void> {
    const perChannelKey = channelCursorConfigKey(channelId);
    for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt += 1) {
      const entry = await this.#storage.getConfigEntry(perChannelKey);
      let current = entry === null ? undefined : parseSingleCursor(entry.value);
      if (entry === null) {
        const legacy = await this.#storage.getConfigEntry(CHANNELS_CURSORS_KEY);
        if (legacy !== null) {
          current = parseStoredCursors(legacy.value)[channelId];
        }
      }
      const nextVal = updater(current);
      if (nextVal === undefined) {
        if (entry === null) return;
        const result = await this.#storage.compareAndApplyConfigMutations({
          conditions: [{ key: perChannelKey, expectedRevision: entry.revision }],
          puts: [],
          deletes: [perChannelKey],
        });
        if (result.kind === "applied") return;
      } else {
        const result = await this.#storage.compareAndApplyConfigMutations({
          conditions: [
            { key: perChannelKey, expectedRevision: entry === null ? null : entry.revision },
          ],
          puts: [{ key: perChannelKey, value: serializeSingleCursor(pruneCursor(nextVal)) }],
          deletes: [],
        });
        if (result.kind === "applied") return;
      }
    }
    throw new Error("Could not persist channel cursor due to concurrent updates.");
  }

  async readSchedulePushes(): Promise<StoredSchedulePushState> {
    const entry = await this.#storage.getConfigEntry(CHANNELS_SCHEDULE_PUSHES_KEY);
    return entry === null ? { bindings: {}, deliveredTurnIds: [] } : parseSchedulePushes(entry.value);
  }

  async listSchedulePushBindings(): Promise<readonly ScheduleChannelPushBinding[]> {
    const state = await this.readSchedulePushes();
    return Object.values(state.bindings).sort((a, b) =>
      a.scheduleId < b.scheduleId ? -1 : a.scheduleId > b.scheduleId ? 1 : 0,
    );
  }

  async setSchedulePushBinding(
    scheduleId: string,
    channelId: string | null,
    now = Date.now(),
  ): Promise<ScheduleChannelPushBinding | null> {
    for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt += 1) {
      const entry = await this.#storage.getConfigEntry(CHANNELS_SCHEDULE_PUSHES_KEY);
      const current =
        entry === null ? { bindings: {}, deliveredTurnIds: [] } : parseSchedulePushes(entry.value);
      const nextBindings: Record<string, ScheduleChannelPushBinding> = { ...current.bindings };
      let saved: ScheduleChannelPushBinding | null = null;
      if (channelId === null) {
        if (!(scheduleId in nextBindings)) return null;
        delete nextBindings[scheduleId];
      } else {
        const existing = nextBindings[scheduleId];
        saved = {
          scheduleId,
          channelId,
          updatedAt: now,
          ...(existing?.channelId === channelId && existing.lastDelivery !== undefined
            ? { lastDelivery: existing.lastDelivery }
            : {}),
        };
        nextBindings[scheduleId] = saved;
      }
      const nextState: StoredSchedulePushState = {
        bindings: nextBindings,
        deliveredTurnIds: current.deliveredTurnIds,
      };
      const result = await this.#storage.compareAndApplyConfigMutations({
        conditions: [
          {
            key: CHANNELS_SCHEDULE_PUSHES_KEY,
            expectedRevision: entry === null ? null : entry.revision,
          },
        ],
        puts: [{ key: CHANNELS_SCHEDULE_PUSHES_KEY, value: serializeSchedulePushes(nextState) }],
        deletes: [],
      });
      if (result.kind === "applied") return saved;
    }
    throw new Error("Could not persist schedule push binding due to concurrent updates.");
  }

  async deleteSchedulePushesForChannel(channelId: string): Promise<void> {
    for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt += 1) {
      const entry = await this.#storage.getConfigEntry(CHANNELS_SCHEDULE_PUSHES_KEY);
      if (entry === null) return;
      const current = parseSchedulePushes(entry.value);
      const nextBindings: Record<string, ScheduleChannelPushBinding> = {};
      let changed = false;
      for (const [scheduleId, binding] of Object.entries(current.bindings)) {
        if (binding.channelId === channelId) {
          changed = true;
        } else {
          nextBindings[scheduleId] = binding;
        }
      }
      if (!changed) return;
      const result = await this.#storage.compareAndApplyConfigMutations({
        conditions: [{ key: CHANNELS_SCHEDULE_PUSHES_KEY, expectedRevision: entry.revision }],
        puts: [
          {
            key: CHANNELS_SCHEDULE_PUSHES_KEY,
            value: serializeSchedulePushes({
              bindings: nextBindings,
              deliveredTurnIds: current.deliveredTurnIds,
            }),
          },
        ],
        deletes: [],
      });
      if (result.kind === "applied") return;
    }
    throw new Error("Could not delete schedule push bindings due to concurrent updates.");
  }

  async recordScheduleTurnDelivery(request: {
    readonly scheduleId: string;
    readonly turnId: string;
    readonly at: number;
    readonly status: "sent" | "failed" | "skipped";
    readonly message?: string;
  }): Promise<void> {
    for (let attempt = 0; attempt < MAX_CAS_RETRIES; attempt += 1) {
      const entry = await this.#storage.getConfigEntry(CHANNELS_SCHEDULE_PUSHES_KEY);
      const current =
        entry === null ? { bindings: {}, deliveredTurnIds: [] } : parseSchedulePushes(entry.value);
      const nextDelivered = current.deliveredTurnIds.includes(request.turnId)
        ? current.deliveredTurnIds
        : [...current.deliveredTurnIds, request.turnId].slice(-MAX_DELIVERED_SCHEDULE_TURNS);
      const nextBindings: Record<string, ScheduleChannelPushBinding> = { ...current.bindings };
      const existing = nextBindings[request.scheduleId];
      if (existing !== undefined) {
        const lastDelivery: ScheduleChannelPushDeliveryRecord = {
          turnId: request.turnId,
          at: request.at,
          status: request.status,
          ...(request.message === undefined ? {} : { message: request.message }),
        };
        nextBindings[request.scheduleId] = {
          ...existing,
          lastDelivery,
        };
      }
      const result = await this.#storage.compareAndApplyConfigMutations({
        conditions: [
          {
            key: CHANNELS_SCHEDULE_PUSHES_KEY,
            expectedRevision: entry === null ? null : entry.revision,
          },
        ],
        puts: [
          {
            key: CHANNELS_SCHEDULE_PUSHES_KEY,
            value: serializeSchedulePushes({
              bindings: nextBindings,
              deliveredTurnIds: nextDelivered,
            }),
          },
        ],
        deletes: [],
      });
      if (result.kind === "applied") return;
    }
    throw new Error("Could not record schedule turn delivery due to concurrent updates.");
  }
}

function routeKey(channelId: string, peerId: string): string {
  return `${channelId}:${peerId}`;
}

function parseStoredRecords(value: JsonValue): StoredChannelRecord[] {
  if (!Array.isArray(value)) return [];
  const out: StoredChannelRecord[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    if (
      typeof rec.channelId !== "string" ||
      typeof rec.platform !== "string" ||
      !VALID_PLATFORMS.has(rec.platform) ||
      typeof rec.label !== "string" ||
      typeof rec.enabled !== "boolean" ||
      typeof rec.credentialRef !== "string" ||
      typeof rec.createdAt !== "number" ||
      typeof rec.updatedAt !== "number"
    ) {
      continue;
    }
    const dmPolicy: ChannelDmPolicy =
      rec.dmPolicy === "allowlist" ? "allowlist" : "owner_only";
    const allowedPeerIds = Array.isArray(rec.allowedPeerIds)
      ? rec.allowedPeerIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
      : [];
    out.push({
      channelId: rec.channelId,
      platform: rec.platform as ChannelPlatform,
      label: rec.label,
      enabled: rec.enabled,
      credentialRef: rec.credentialRef,
      ...(typeof rec.baseUrl === "string" && rec.baseUrl.length > 0 ? { baseUrl: rec.baseUrl } : {}),
      ...(typeof rec.authUrl === "string" && rec.authUrl.length > 0 ? { authUrl: rec.authUrl } : {}),
      ...(rec.domain === "feishu" || rec.domain === "lark" ? { domain: rec.domain } : {}),
      ...(typeof rec.botId === "string" && rec.botId.length > 0 ? { botId: rec.botId } : {}),
      ...(typeof rec.botUsername === "string" && rec.botUsername.length > 0
        ? { botUsername: rec.botUsername }
        : {}),
      ...(typeof rec.robotCode === "string" && rec.robotCode.length > 0
        ? { robotCode: rec.robotCode }
        : {}),
      ...(typeof rec.ownerUserId === "string" && rec.ownerUserId.length > 0
        ? { ownerUserId: rec.ownerUserId }
        : {}),
      ...(typeof rec.ownerChatId === "string" && rec.ownerChatId.length > 0
        ? { ownerChatId: rec.ownerChatId }
        : {}),
      ...(typeof rec.ownerLabel === "string" && rec.ownerLabel.length > 0
        ? { ownerLabel: rec.ownerLabel }
        : {}),
      dmPolicy,
      allowedPeerIds,
      allowGroups: rec.allowGroups === true,
      ...(typeof rec.assistantId === "string" && rec.assistantId.length > 0
        ? { assistantId: rec.assistantId }
        : {}),
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt,
      ...(typeof rec.lastActivityAt === "number" ? { lastActivityAt: rec.lastActivityAt } : {}),
    });
  }
  return out;
}

function serializeStoredRecords(records: readonly StoredChannelRecord[]): JsonValue {
  return records.map((rec) => ({
    channelId: rec.channelId,
    platform: rec.platform,
    label: rec.label,
    enabled: rec.enabled,
    credentialRef: rec.credentialRef,
    ...(rec.baseUrl === undefined ? {} : { baseUrl: rec.baseUrl }),
    ...(rec.authUrl === undefined ? {} : { authUrl: rec.authUrl }),
    ...(rec.domain === undefined ? {} : { domain: rec.domain }),
    ...(rec.botId === undefined ? {} : { botId: rec.botId }),
    ...(rec.botUsername === undefined ? {} : { botUsername: rec.botUsername }),
    ...(rec.robotCode === undefined ? {} : { robotCode: rec.robotCode }),
    ...(rec.ownerUserId === undefined ? {} : { ownerUserId: rec.ownerUserId }),
    ...(rec.ownerChatId === undefined ? {} : { ownerChatId: rec.ownerChatId }),
    ...(rec.ownerLabel === undefined ? {} : { ownerLabel: rec.ownerLabel }),
    dmPolicy: rec.dmPolicy,
    allowedPeerIds: [...rec.allowedPeerIds],
    allowGroups: rec.allowGroups,
    ...(rec.assistantId === undefined ? {} : { assistantId: rec.assistantId }),
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
    ...(rec.lastActivityAt === undefined ? {} : { lastActivityAt: rec.lastActivityAt }),
  }));
}

function parseStoredRoutes(value: JsonValue): Record<string, StoredChannelRoute> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const out: Record<string, StoredChannelRoute> = {};
  for (const [k, raw] of Object.entries(value)) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) continue;
    const rec = raw as Record<string, unknown>;
    const sessionId =
      typeof rec.sessionId === "string" && rec.sessionId.trim().length > 0
        ? rec.sessionId.trim()
        : undefined;
    const assistantId =
      typeof rec.assistantId === "string" && rec.assistantId.trim().length > 0
        ? rec.assistantId.trim()
        : undefined;
    if ((sessionId !== undefined || assistantId !== undefined) && typeof rec.updatedAt === "number") {
      out[k] = {
        ...(sessionId === undefined ? {} : { sessionId }),
        ...(assistantId === undefined ? {} : { assistantId }),
        updatedAt: rec.updatedAt,
      };
    }
  }
  return out;
}

function pruneRoutes(routes: Record<string, StoredChannelRoute>): Record<string, StoredChannelRoute> {
  const entries = Object.entries(routes);
  if (entries.length <= MAX_ROUTES) return routes;
  entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
  return Object.fromEntries(entries.slice(0, MAX_ROUTES));
}

function serializeRoutes(routes: Record<string, StoredChannelRoute>): JsonValue {
  const out: Record<string, JsonValue> = {};
  for (const [k, v] of Object.entries(routes)) {
    out[k] = {
      ...(v.sessionId === undefined ? {} : { sessionId: v.sessionId }),
      ...(v.assistantId === undefined ? {} : { assistantId: v.assistantId }),
      updatedAt: v.updatedAt,
    };
  }
  return out;
}

function parseSingleCursor(raw: unknown): StoredChannelCursor | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  const tokens: Record<string, string> = {};
  if (
    typeof rec.wechatContextTokens === "object" &&
    rec.wechatContextTokens !== null &&
    !Array.isArray(rec.wechatContextTokens)
  ) {
    for (const [peer, token] of Object.entries(rec.wechatContextTokens)) {
      if (typeof token === "string" && token.length > 0) {
        tokens[peer] = token;
      }
    }
  }
  return {
    ...(typeof rec.wechatBuf === "string" ? { wechatBuf: rec.wechatBuf } : {}),
    ...(typeof rec.telegramOffset === "number" && Number.isSafeInteger(rec.telegramOffset)
      ? { telegramOffset: rec.telegramOffset }
      : {}),
    ...(Object.keys(tokens).length > 0 ? { wechatContextTokens: tokens } : {}),
    updatedAt: typeof rec.updatedAt === "number" ? rec.updatedAt : 0,
  };
}

function parseStoredCursors(value: JsonValue): Record<string, StoredChannelCursor> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const out: Record<string, StoredChannelCursor> = {};
  for (const [channelId, raw] of Object.entries(value)) {
    const parsed = parseSingleCursor(raw);
    if (parsed !== undefined) out[channelId] = parsed;
  }
  return out;
}

function pruneCursor(cursor: StoredChannelCursor): StoredChannelCursor {
  const tokens = cursor.wechatContextTokens;
  if (!tokens) return cursor;
  const entries = Object.entries(tokens);
  if (entries.length <= MAX_CONTEXT_TOKENS_PER_CHANNEL) return cursor;
  return {
    ...cursor,
    wechatContextTokens: Object.fromEntries(entries.slice(-MAX_CONTEXT_TOKENS_PER_CHANNEL)),
  };
}

function serializeSingleCursor(cur: StoredChannelCursor): JsonValue {
  return {
    ...(cur.wechatBuf === undefined ? {} : { wechatBuf: cur.wechatBuf }),
    ...(cur.telegramOffset === undefined ? {} : { telegramOffset: cur.telegramOffset }),
    ...(cur.wechatContextTokens === undefined
      ? {}
      : { wechatContextTokens: { ...cur.wechatContextTokens } }),
    updatedAt: cur.updatedAt,
  };
}

function parseSchedulePushes(value: JsonValue): StoredSchedulePushState {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { bindings: {}, deliveredTurnIds: [] };
  }
  const raw = value as Record<string, unknown>;
  const bindings: Record<string, ScheduleChannelPushBinding> = {};
  if (
    typeof raw.bindings === "object" &&
    raw.bindings !== null &&
    !Array.isArray(raw.bindings)
  ) {
    for (const [scheduleId, entry] of Object.entries(raw.bindings)) {
      if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
      const rec = entry as Record<string, unknown>;
      if (typeof rec.channelId !== "string" || rec.channelId.length === 0) continue;
      const updatedAt = typeof rec.updatedAt === "number" ? rec.updatedAt : 0;
      let lastDelivery: ScheduleChannelPushDeliveryRecord | undefined;
      if (
        typeof rec.lastDelivery === "object" &&
        rec.lastDelivery !== null &&
        !Array.isArray(rec.lastDelivery)
      ) {
        const d = rec.lastDelivery as Record<string, unknown>;
        if (
          typeof d.turnId === "string" &&
          typeof d.at === "number" &&
          (d.status === "sent" || d.status === "failed" || d.status === "skipped")
        ) {
          lastDelivery = {
            turnId: d.turnId,
            at: d.at,
            status: d.status,
            ...(typeof d.message === "string" && d.message.length > 0 ? { message: d.message } : {}),
          };
        }
      }
      bindings[scheduleId] = {
        scheduleId,
        channelId: rec.channelId,
        updatedAt,
        ...(lastDelivery === undefined ? {} : { lastDelivery }),
      };
    }
  }
  const deliveredTurnIds = Array.isArray(raw.deliveredTurnIds)
    ? raw.deliveredTurnIds
        .filter((id): id is string => typeof id === "string" && id.length > 0)
        .slice(-MAX_DELIVERED_SCHEDULE_TURNS)
    : [];
  return { bindings, deliveredTurnIds };
}

function serializeSchedulePushes(state: StoredSchedulePushState): JsonValue {
  const bindings: Record<string, JsonValue> = {};
  for (const [scheduleId, binding] of Object.entries(state.bindings)) {
    bindings[scheduleId] = {
      scheduleId: binding.scheduleId,
      channelId: binding.channelId,
      updatedAt: binding.updatedAt,
      ...(binding.lastDelivery === undefined
        ? {}
        : {
            lastDelivery: {
              turnId: binding.lastDelivery.turnId,
              at: binding.lastDelivery.at,
              status: binding.lastDelivery.status,
              ...(binding.lastDelivery.message === undefined
                ? {}
                : { message: binding.lastDelivery.message }),
            },
          }),
    };
  }
  return {
    bindings,
    deliveredTurnIds: state.deliveredTurnIds.slice(-MAX_DELIVERED_SCHEDULE_TURNS),
  };
}
