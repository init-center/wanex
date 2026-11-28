import { timingSafeEqual } from "node:crypto";
import type { ChannelWebSocketFactory } from "./adapters/ws.js";
import type { WecomLiveHandle } from "./adapters/wecom.js";
import type { ChannelTurnBridge } from "./bridge.js";
import type { ChannelConnectionState, ChannelErrorCode } from "./model.js";
import type { ChannelStoragePort, LocalChannelStore, StoredChannelRecord } from "./store.js";
import type { ChannelTokenCache } from "./token-cache.js";

export const MAX_RETRY_MS = 30_000;

export const TELEGRAM_BOT_COMMANDS = [
  { command: "new", description: "开始新对话" },
  { command: "assistants", description: "切换助手" },
  { command: "stop", description: "停止当前回复" },
  { command: "status", description: "查看当前状态" },
  { command: "help", description: "查看可用指令" },
] as const;

export interface ActiveOwnerPairing {
  readonly token: string;
  readonly code: string;
  readonly pairUrl?: string;
  readonly expiresAt: number;
  remainingCodeAttempts: number;
}

export interface ChannelRuntimeState {
  state: ChannelConnectionState;
  errorCode?: ChannelErrorCode | undefined;
  errorMessage?: string | undefined;
  abort?: AbortController | undefined;
  loopPromise?: Promise<void> | undefined;
}

export interface ChannelPairSecret {
  readonly id: string;
  readonly secret: string;
}

export interface ChannelRuntimeContext {
  readonly store: LocalChannelStore;
  readonly storage: ChannelStoragePort;
  readonly bridge: ChannelTurnBridge;
  readonly fetchImpl: typeof globalThis.fetch;
  readonly wsFactory?: ChannelWebSocketFactory;
  readonly now: () => number;
  readonly initialRetryMs: number;
  readonly telegramPollTimeoutSeconds: number;
  readonly wechatCdnBaseUrl?: string;
  readonly wecomPingIntervalMs?: number;
  readonly dingtalkOapiBaseUrl?: string;
  readonly ownerPairingByChannel: Map<string, ActiveOwnerPairing>;
  readonly wecomLiveHandles: Map<string, WecomLiveHandle>;
  readonly telegramCommandsSynced: Set<string>;
  readonly qqTokenCache: ChannelTokenCache;
  isClosed(): boolean;
  runtimeFor(channelId: string, enabled: boolean, ownerBound: boolean): ChannelRuntimeState;
  notifyOwnerPairingWaiters(channelId?: string): void;
  resolveRawSecret(record: StoredChannelRecord): Promise<string | undefined>;
  resolvePairSecret(record: StoredChannelRecord): Promise<ChannelPairSecret | undefined>;
  getFeishuToken(
    record: StoredChannelRecord,
    creds: ChannelPairSecret,
    signal?: AbortSignal,
  ): Promise<string>;
  getDingTalkToken(
    record: StoredChannelRecord,
    creds: ChannelPairSecret,
    signal?: AbortSignal,
  ): Promise<string>;
  getQqToken(
    record: StoredChannelRecord,
    creds: ChannelPairSecret,
    signal?: AbortSignal,
  ): Promise<string>;
  isPeerAuthorized(record: StoredChannelRecord, senderId: string): boolean;
  touchLastActivity(channelId: string): Promise<void>;
  tryClaimOwnerByCode(optionsClaim: {
    readonly channelId: string;
    readonly senderId: string;
    readonly chatId: string;
    readonly senderLabel: string;
    readonly text: string;
    readonly rt: ChannelRuntimeState;
    readonly robotCode?: string;
  }): Promise<boolean>;
}

export function shortIdLabel(raw: string): string {
  return raw.length > 14 ? `${raw.slice(0, 6)}…${raw.slice(-4)}` : raw;
}

export function safeEqualText(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
