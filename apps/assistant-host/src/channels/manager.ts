import { randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import type { SecretResolverPort, SecretStorePort } from "@wanex/runtime/secrets";
import {
  DEFAULT_DINGTALK_API_BASE_URL,
  DingTalkAuthInvalidError,
  downloadDingTalkFile,
  fetchDingTalkAccessToken,
  normalizeDingTalkBaseUrl,
  openDingTalkStreamConnection,
  replyDingTalkSessionWebhook,
  runDingTalkWsSession,
  sendDingTalkMediaMessage,
  sendDingTalkProactiveMessage,
  type DingTalkInboundMessage,
} from "./adapters/dingtalk.js";
import {
  FeishuAuthInvalidError,
  downloadFeishuMessageResource,
  fetchFeishuTenantAccessToken,
  fetchFeishuWsEndpoint,
  resolveFeishuBaseUrl,
  runFeishuWsSession,
  sendFeishuMediaMessage,
  sendFeishuTextMessage,
  type FeishuInboundMessage,
} from "./adapters/feishu.js";
import {
  DEFAULT_QQ_API_BASE_URL,
  DEFAULT_QQ_AUTH_URL,
  downloadQqAttachment,
  fetchQqAccessToken,
  fetchQqGatewayUrl,
  normalizeQqApiBaseUrl,
  QqAuthInvalidError,
  runQqGatewaySession,
  sendQqReplyMessage,
  type QqInboundMessage,
} from "./adapters/qq.js";
import {
  answerTelegramCallbackQuery,
  DEFAULT_TELEGRAM_API_BASE_URL,
  downloadTelegramFile,
  editTelegramMessage,
  normalizeTelegramBaseUrl,
  pollTelegramUpdates,
  sendTelegramChatAction,
  sendTelegramMedia,
  sendTelegramMessage,
  setTelegramBotCommands,
  TelegramAuthInvalidError,
  TelegramConflictError,
  verifyTelegramBotToken,
  type TelegramCallbackQuery,
  type TelegramInboundMessage,
} from "./adapters/telegram.js";
import {
  DEFAULT_WECHAT_ILINK_BASE_URL,
  downloadWechatCdnMedia,
  normalizeWechatBaseUrl,
  pollWechatQrStatus,
  pollWechatUpdates,
  sendWechatMediaMessage,
  sendWechatTextMessage,
  startWechatQrLogin,
  WechatSessionExpiredError,
} from "./adapters/wechat-ilink.js";
import {
  DEFAULT_WECOM_AIBOT_WS_URL,
  downloadWecomMedia,
  encodeWecomStreamImage,
  normalizeWecomWsUrl,
  runWecomWsSession,
  verifyWecomCredentials,
  WecomAuthInvalidError,
  type WecomInboundMessage,
  type WecomLiveHandle,
  type WecomStreamImageItem,
  type WecomStreamResponder,
} from "./adapters/wecom.js";
import type { ChannelWebSocketFactory } from "./adapters/ws.js";
import {
  ChannelTurnBridge,
  formatApprovalPrompt,
  formatUnsentAttachmentsNotice,
  type ChannelBridgeAudioPort,
  type ChannelBridgeShell,
} from "./bridge.js";
import type { ChannelInboundAttachment, ChannelOutboundAttachment } from "./media.js";
import { decodeLocalScheduleOccurrenceEntry } from "../schedule/codec.js";
import { isLocalScheduleId, localScheduleOccurrencePrefix } from "../schedule/identity.js";
import {
  LocalChannelError,
  type ChannelAccountView,
  type ChannelConnectionState,
  type ChannelErrorCode,
  type ChannelOwnerPairingView,
  type ChannelQrStartRequest,
  type ChannelQrStartResult,
  type ChannelQrStatusResult,
  type ChannelTestResult,
  type ConnectChannelRequest,
  type ConnectTelegramChannelRequest,
  type LocalChannelPort,
  type ScheduleChannelPushBinding,
  type ScheduleTurnTerminalNotice,
  type SetScheduleChannelPushRequest,
  type UpdateChannelRequest,
} from "./model.js";
import {
  LocalChannelStore,
  type ChannelStoragePort,
  type StoredChannelRecord,
} from "./store.js";

const QR_ONBOARDING_TTL_MS = 5 * 60 * 1_000;
const OWNER_PAIRING_TTL_MS = 10 * 60 * 1_000;
const OWNER_PAIRING_MAX_CODE_ATTEMPTS = 5;
const INITIAL_RETRY_MS = 1_500;
const MAX_RETRY_MS = 30_000;
const TOKEN_REFRESH_MARGIN_MS = 60_000;

interface ActiveQrOnboarding {
  readonly onboardingId: string;
  readonly platform: "wechat";
  readonly qrcode: string;
  readonly baseUrl: string;
  readonly targetChannelId?: string;
  readonly expiresAt: number;
  status: "wait" | "scanned" | "confirmed" | "expired" | "failed";
}

interface ActiveOwnerPairing {
  readonly token: string;
  readonly code: string;
  readonly pairUrl?: string;
  readonly expiresAt: number;
  remainingCodeAttempts: number;
}

interface ChannelRuntimeState {
  state: ChannelConnectionState;
  errorCode?: ChannelErrorCode | undefined;
  errorMessage?: string | undefined;
  abort?: AbortController | undefined;
  loopPromise?: Promise<void> | undefined;
}

interface CachedAccessToken {
  readonly token: string;
  readonly expiresAt: number;
}

export interface CreateLocalChannelManagerOptions {
  readonly shell: ChannelBridgeShell;
  readonly storage: ChannelStoragePort;
  readonly credentialStore: SecretStorePort;
  readonly secretResolver: SecretResolverPort;
  readonly createCredentialRef: (channelId: string, revisionId: string) => string;
  readonly audioTranscription?: ChannelBridgeAudioPort;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly webSocketFactory?: ChannelWebSocketFactory;
  readonly now?: () => number;
  readonly initialRetryMs?: number;
  readonly telegramPollTimeoutSeconds?: number;
  readonly wecomPingIntervalMs?: number;
  readonly wechatCdnBaseUrl?: string;
  readonly dingtalkOapiBaseUrl?: string;
  readonly turnWaitTimeoutMs?: number;
}

const TELEGRAM_BOT_COMMANDS = [
  { command: "new", description: "开启新对话" },
  { command: "stop", description: "停止当前回复或任务" },
  { command: "status", description: "查看当前助手与频道状态" },
  { command: "assistant", description: "查看或切换助手" },
  { command: "help", description: "查看指令与功能说明" },
] as const;

export function createLocalChannelManager(
  options: CreateLocalChannelManagerOptions,
): LocalChannelPort {
  const store = new LocalChannelStore(options.storage);
  const bridge = new ChannelTurnBridge({
    shell: options.shell,
    store,
    ...(options.audioTranscription === undefined
      ? {}
      : { audioTranscription: options.audioTranscription }),
    ...(options.turnWaitTimeoutMs === undefined
      ? {}
      : { waitTimeoutMs: options.turnWaitTimeoutMs }),
  });
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const wsFactory = options.webSocketFactory;
  const now = options.now ?? Date.now;
  const initialRetryMs = options.initialRetryMs ?? INITIAL_RETRY_MS;
  const telegramPollTimeoutSeconds = options.telegramPollTimeoutSeconds ?? 25;

  const runtimeByChannel = new Map<string, ChannelRuntimeState>();
  const onboardingById = new Map<string, ActiveQrOnboarding>();
  const ownerPairingByChannel = new Map<string, ActiveOwnerPairing>();
  const ownerPairingWaiters = new Map<string, Set<() => void>>();
  const notifyOwnerPairingWaiters = (channelId?: string) => {
    if (channelId !== undefined) {
      const set = ownerPairingWaiters.get(channelId);
      if (!set) return;
      ownerPairingWaiters.delete(channelId);
      for (const wake of set) wake();
      return;
    }
    for (const set of ownerPairingWaiters.values()) {
      for (const wake of set) wake();
    }
    ownerPairingWaiters.clear();
  };
  const wecomLiveHandles = new Map<string, WecomLiveHandle>();
  const feishuTokenCache = new Map<string, CachedAccessToken>();
  const dingtalkTokenCache = new Map<string, CachedAccessToken>();
  const qqTokenCache = new Map<string, CachedAccessToken>();
  const telegramCommandsSynced = new Set<string>();
  const inFlightScheduleTurns = new Set<string>();
  let closed = false;

  function assertNotClosed(): void {
    if (closed) {
      throw new LocalChannelError(503, "unknown", "Channel manager is closed.");
    }
  }

  function runtimeFor(
    channelId: string,
    enabled: boolean,
    ownerBound: boolean,
  ): ChannelRuntimeState {
    let rt = runtimeByChannel.get(channelId);
    if (!rt) {
      rt = {
        state: !enabled ? "paused" : ownerBound ? "connecting" : "pairing_owner",
      };
      runtimeByChannel.set(channelId, rt);
    }
    return rt;
  }

  function getActiveOwnerPairing(record: StoredChannelRecord): ChannelOwnerPairingView | undefined {
    if (record.ownerUserId !== undefined) return undefined;
    const pairing = ownerPairingByChannel.get(record.channelId);
    if (!pairing || pairing.expiresAt <= now()) {
      ownerPairingByChannel.delete(record.channelId);
      return undefined;
    }
    return {
      ...(pairing.pairUrl === undefined ? {} : { pairUrl: pairing.pairUrl }),
      pairCode: pairing.code,
      expiresAt: pairing.expiresAt,
    };
  }

  function issueOwnerPairing(record: StoredChannelRecord): ActiveOwnerPairing {
    const token = randomBytes(16).toString("base64url");
    const code = String(randomInt(100_000, 1_000_000));
    const pairUrl =
      record.platform === "telegram" && record.botUsername
        ? `https://t.me/${encodeURIComponent(record.botUsername)}?start=${encodeURIComponent(token)}`
        : undefined;
    const pairing: ActiveOwnerPairing = {
      token,
      code,
      ...(pairUrl === undefined ? {} : { pairUrl }),
      expiresAt: now() + OWNER_PAIRING_TTL_MS,
      remainingCodeAttempts: OWNER_PAIRING_MAX_CODE_ATTEMPTS,
    };
    ownerPairingByChannel.set(record.channelId, pairing);
    return pairing;
  }

  function toView(record: StoredChannelRecord): ChannelAccountView {
    const ownerBound = record.ownerUserId !== undefined;
    const rt = runtimeFor(record.channelId, record.enabled, ownerBound);
    const effectiveState: ChannelConnectionState = !record.enabled
      ? "paused"
      : rt.state === "error"
        ? "error"
        : !ownerBound
          ? "pairing_owner"
          : rt.state;
    const ownerPairing = getActiveOwnerPairing(record);
    return {
      channelId: record.channelId,
      platform: record.platform,
      label: record.label,
      enabled: record.enabled,
      state: effectiveState,
      ...(record.botUsername === undefined ? {} : { botUsername: record.botUsername }),
      ...(record.domain === undefined ? {} : { domain: record.domain }),
      ownerBound,
      ...(record.ownerLabel === undefined ? {} : { ownerLabel: record.ownerLabel }),
      dmPolicy: record.dmPolicy,
      allowedPeerIds: [...record.allowedPeerIds],
      allowGroups: record.allowGroups,
      ...(record.assistantId === undefined ? {} : { assistantId: record.assistantId }),
      supportsProactivePush:
        record.platform === "telegram" ||
        record.platform === "feishu" ||
        record.platform === "wecom" ||
        record.platform === "dingtalk",
      ...(rt.errorCode === undefined ? {} : { errorCode: rt.errorCode }),
      ...(rt.errorMessage === undefined ? {} : { errorMessage: rt.errorMessage }),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      ...(record.lastActivityAt === undefined ? {} : { lastActivityAt: record.lastActivityAt }),
      ...(ownerPairing === undefined ? {} : { ownerPairing }),
    };
  }

  async function resolveRawSecret(record: StoredChannelRecord): Promise<string | undefined> {
    try {
      const resolved = await options.secretResolver.resolve(record.credentialRef);
      try {
        const value = resolved.reveal().trim();
        return value.length > 0 ? value : undefined;
      } finally {
        resolved.dispose();
      }
    } catch {
      return undefined;
    }
  }

  async function resolvePairSecret(
    record: StoredChannelRecord,
  ): Promise<{ readonly id: string; readonly secret: string } | undefined> {
    const raw = await resolveRawSecret(record);
    if (!raw) return undefined;
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const id = typeof parsed.id === "string" ? parsed.id.trim() : "";
      const secret = typeof parsed.secret === "string" ? parsed.secret.trim() : "";
      if (id.length > 0 && secret.length > 0) return { id, secret };
    } catch {
      // Malformed credential payload.
    }
    return undefined;
  }

  async function getFeishuToken(
    record: StoredChannelRecord,
    creds: { readonly id: string; readonly secret: string },
    signal?: AbortSignal,
  ): Promise<string> {
    const cached = feishuTokenCache.get(record.channelId);
    if (cached && cached.expiresAt - TOKEN_REFRESH_MARGIN_MS > now()) {
      return cached.token;
    }
    const baseUrl = resolveFeishuBaseUrl(record.domain, record.baseUrl);
    const fetched = await fetchFeishuTenantAccessToken({
      baseUrl,
      appId: creds.id,
      appSecret: creds.secret,
      fetchImpl,
      ...(signal === undefined ? {} : { signal }),
    });
    feishuTokenCache.set(record.channelId, {
      token: fetched.token,
      expiresAt: now() + fetched.expireSeconds * 1_000,
    });
    return fetched.token;
  }

  async function getDingTalkToken(
    record: StoredChannelRecord,
    creds: { readonly id: string; readonly secret: string },
    signal?: AbortSignal,
  ): Promise<string> {
    const cached = dingtalkTokenCache.get(record.channelId);
    if (cached && cached.expiresAt - TOKEN_REFRESH_MARGIN_MS > now()) {
      return cached.token;
    }
    const fetched = await fetchDingTalkAccessToken({
      baseUrl: record.baseUrl ?? DEFAULT_DINGTALK_API_BASE_URL,
      clientId: creds.id,
      clientSecret: creds.secret,
      fetchImpl,
      ...(signal === undefined ? {} : { signal }),
    });
    dingtalkTokenCache.set(record.channelId, {
      token: fetched.accessToken,
      expiresAt: now() + fetched.expireInSeconds * 1_000,
    });
    return fetched.accessToken;
  }

  async function getQqToken(
    record: StoredChannelRecord,
    creds: { readonly id: string; readonly secret: string },
    signal?: AbortSignal,
  ): Promise<string> {
    const cached = qqTokenCache.get(record.channelId);
    if (cached && cached.expiresAt - TOKEN_REFRESH_MARGIN_MS > now()) {
      return cached.token;
    }
    const fetched = await fetchQqAccessToken({
      authUrl: record.authUrl ?? DEFAULT_QQ_AUTH_URL,
      appId: creds.id,
      clientSecret: creds.secret,
      fetchImpl,
      ...(signal === undefined ? {} : { signal }),
    });
    qqTokenCache.set(record.channelId, {
      token: fetched.accessToken,
      expiresAt: now() + fetched.expiresInSeconds * 1_000,
    });
    return fetched.accessToken;
  }

  async function stopWorker(channelId: string): Promise<void> {
    const rt = runtimeByChannel.get(channelId);
    wecomLiveHandles.delete(channelId);
    if (!rt) return;
    rt.abort?.abort();
    const pending = rt.loopPromise;
    rt.abort = undefined;
    rt.loopPromise = undefined;
    bridge.clearChannelApprovals(channelId);
    if (pending) {
      await pending.catch(() => {});
    }
  }

  function startWorker(record: StoredChannelRecord): void {
    if (closed || !record.enabled) return;
    const existing = runtimeByChannel.get(record.channelId);
    if (existing?.abort && !existing.abort.signal.aborted) return;

    const abort = new AbortController();
    const rt: ChannelRuntimeState = {
      state: record.ownerUserId ? "connecting" : "pairing_owner",
      abort,
    };
    runtimeByChannel.set(record.channelId, rt);

    let loop: Promise<void>;
    switch (record.platform) {
      case "wechat":
        loop = runWechatLoop(record.channelId, rt, abort.signal);
        break;
      case "telegram":
        loop = runTelegramLoop(record.channelId, rt, abort.signal);
        break;
      case "feishu":
        loop = runFeishuLoop(record.channelId, rt, abort.signal);
        break;
      case "wecom":
        loop = runWecomLoop(record.channelId, rt, abort.signal);
        break;
      case "dingtalk":
        loop = runDingTalkLoop(record.channelId, rt, abort.signal);
        break;
      case "qq":
        loop = runQqLoop(record.channelId, rt, abort.signal);
        break;
    }

    rt.loopPromise = loop.finally(() => {
      wecomLiveHandles.delete(record.channelId);
      if (rt.abort === abort) {
        rt.abort = undefined;
        rt.loopPromise = undefined;
      }
    });
  }

  async function restartWorker(record: StoredChannelRecord): Promise<void> {
    await stopWorker(record.channelId);
    if (!closed && record.enabled) {
      startWorker(record);
    } else {
      const rt = runtimeByChannel.get(record.channelId);
      if (rt) {
        rt.state = "paused";
        rt.errorCode = undefined;
        rt.errorMessage = undefined;
      }
    }
  }

  function isPeerAuthorized(record: StoredChannelRecord, senderId: string): boolean {
    if (!record.ownerUserId) return false;
    if (senderId === record.ownerUserId) return true;
    if (record.dmPolicy === "allowlist" && record.allowedPeerIds.includes(senderId)) {
      return true;
    }
    return false;
  }

  async function touchLastActivity(channelId: string): Promise<void> {
    const at = now();
    await store.mutateRecords((records) =>
      records.map((item) =>
        item.channelId === channelId ? { ...item, lastActivityAt: at } : item,
      ),
    );
  }

  async function tryClaimOwnerByCode(optionsClaim: {
    readonly channelId: string;
    readonly senderId: string;
    readonly chatId: string;
    readonly senderLabel: string;
    readonly text: string;
    readonly rt: ChannelRuntimeState;
    readonly robotCode?: string;
  }): Promise<boolean> {
    const pairing = ownerPairingByChannel.get(optionsClaim.channelId);
    if (!pairing || pairing.expiresAt <= now()) {
      ownerPairingByChannel.delete(optionsClaim.channelId);
      return false;
    }
    const normalized = optionsClaim.text.replace(/\s+/g, "");
    if (!/^\d{6}$/.test(normalized)) {
      return false;
    }
    if (!safeEqualText(normalized, pairing.code)) {
      pairing.remainingCodeAttempts -= 1;
      if (pairing.remainingCodeAttempts <= 0) {
        ownerPairingByChannel.delete(optionsClaim.channelId);
      }
      return false;
    }
    ownerPairingByChannel.delete(optionsClaim.channelId);
    const at = now();
    await store.mutateRecords((records) =>
      records.map((item) =>
        item.channelId === optionsClaim.channelId
          ? {
              ...item,
              ownerUserId: optionsClaim.senderId,
              ownerChatId: optionsClaim.chatId,
              ownerLabel: optionsClaim.senderLabel,
              ...(optionsClaim.robotCode === undefined ? {} : { robotCode: optionsClaim.robotCode }),
              updatedAt: at,
              lastActivityAt: at,
            }
          : item,
      ),
    );
    optionsClaim.rt.state = "online";
    optionsClaim.rt.errorCode = undefined;
    optionsClaim.rt.errorMessage = undefined;
    notifyOwnerPairingWaiters(optionsClaim.channelId);
    return true;
  }

  // ── WeChat (iLink) Loop ────────────────────────────────────────────────────

  async function runWechatLoop(
    channelId: string,
    rt: ChannelRuntimeState,
    signal: AbortSignal,
  ): Promise<void> {
    let retryDelay = initialRetryMs;
    while (!signal.aborted && !closed) {
      const record = await store.getRecord(channelId);
      if (!record || !record.enabled) {
        rt.state = "paused";
        return;
      }
      const token = await resolveRawSecret(record);
      if (!token) {
        rt.state = "error";
        rt.errorCode = "auth_invalid";
        rt.errorMessage = "WeChat credential is unavailable; scan the QR code again.";
        return;
      }
      try {
        const cursor = await store.readCursor(channelId);
        const currentBuf = cursor?.wechatBuf ?? "";
        const result = await pollWechatUpdates({
          baseUrl: record.baseUrl ?? DEFAULT_WECHAT_ILINK_BASE_URL,
          botToken: token,
          getUpdatesBuf: currentBuf,
          fetchImpl,
          signal,
        });
        if (signal.aborted) return;

        retryDelay = initialRetryMs;
        rt.state = record.ownerUserId ? "online" : "pairing_owner";
        rt.errorCode = undefined;
        rt.errorMessage = undefined;

        if (result.nextBuf !== currentBuf || result.messages.length > 0) {
          await store.updateCursor(channelId, (prev) => {
            const nextTokens: Record<string, string> = { ...(prev?.wechatContextTokens ?? {}) };
            for (const msg of result.messages) {
              nextTokens[msg.fromUserId] = msg.contextToken;
            }
            return {
              ...prev,
              wechatBuf: result.nextBuf,
              ...(Object.keys(nextTokens).length > 0 ? { wechatContextTokens: nextTokens } : {}),
              updatedAt: now(),
            };
          });
        }

        for (const msg of result.messages) {
          if (signal.aborted) return;
          const latestRecord = (await store.getRecord(channelId)) ?? record;
          if (!isPeerAuthorized(latestRecord, msg.fromUserId)) continue;
          await touchLastActivity(channelId);
          const wechatBaseUrl = latestRecord.baseUrl ?? DEFAULT_WECHAT_ILINK_BASE_URL;
          const inboundAttachments: ChannelInboundAttachment[] = (msg.attachments ?? []).map(
            (att) => ({
              kind: att.kind,
              ...(att.filename === undefined ? {} : { filename: att.filename }),
              ...(att.preTranscribedText === undefined
                ? {}
                : { preTranscribedText: att.preTranscribedText }),
              ...(att.encryptQueryParam || att.fullUrl
                ? {
                    download: (dlSignal?: AbortSignal) =>
                      downloadWechatCdnMedia({
                        ...(options.wechatCdnBaseUrl === undefined
                          ? {}
                          : { cdnBaseUrl: options.wechatCdnBaseUrl }),
                        ...(att.encryptQueryParam === undefined
                          ? {}
                          : { encryptQueryParam: att.encryptQueryParam }),
                        ...(att.fullUrl === undefined ? {} : { fullUrl: att.fullUrl }),
                        ...(att.aesKey === undefined ? {} : { aesKey: att.aesKey }),
                        ...(att.filename === undefined ? {} : { filename: att.filename }),
                        fallbackKind: att.kind,
                        fetchImpl,
                        signal: dlSignal ?? signal,
                      }),
                  }
                : {}),
            }),
          );
          void bridge.enqueueInbound({
            channelId,
            channelLabel: latestRecord.label,
            platform: "wechat",
            peerId: msg.fromUserId,
            text: msg.text,
            ...(inboundAttachments.length > 0 ? { attachments: inboundAttachments } : {}),
            externalMessageId: msg.messageId,
            ...(latestRecord.assistantId === undefined
              ? {}
              : { assistantId: latestRecord.assistantId }),
            signal,
            onApprovalRequired: async (approval) => {
              await sendWechatTextMessage({
                baseUrl: wechatBaseUrl,
                botToken: token,
                toUserId: msg.fromUserId,
                contextToken: msg.contextToken,
                text: `${formatApprovalPrompt(approval)}\n\n请在 Wanex 桌面端确认是否允许此操作。`,
                fetchImpl,
                signal,
              });
            },
            onReply: async (replyText, outboundAttachments) => {
              if (replyText.trim().length > 0) {
                await sendWechatTextMessage({
                  baseUrl: wechatBaseUrl,
                  botToken: token,
                  toUserId: msg.fromUserId,
                  contextToken: msg.contextToken,
                  text: replyText,
                  fetchImpl,
                  signal,
                });
              }
              if (outboundAttachments && outboundAttachments.length > 0) {
                const unsent: string[] = [];
                for (const att of outboundAttachments) {
                  try {
                    await sendWechatMediaMessage({
                      baseUrl: wechatBaseUrl,
                      ...(options.wechatCdnBaseUrl === undefined
                        ? {}
                        : { cdnBaseUrl: options.wechatCdnBaseUrl }),
                      botToken: token,
                      toUserId: msg.fromUserId,
                      contextToken: msg.contextToken,
                      kind: att.kind,
                      content: att.content,
                      mediaType: att.mediaType,
                      filename: att.filename,
                      fetchImpl,
                      signal,
                    });
                  } catch {
                    unsent.push(att.filename);
                  }
                }
                if (unsent.length > 0) {
                  await sendWechatTextMessage({
                    baseUrl: wechatBaseUrl,
                    botToken: token,
                    toUserId: msg.fromUserId,
                    contextToken: msg.contextToken,
                    text: formatUnsentAttachmentsNotice(unsent),
                    fetchImpl,
                    signal,
                  }).catch(() => {});
                }
              }
            },
          });
        }
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof WechatSessionExpiredError) {
          rt.state = "error";
          rt.errorCode = "session_expired";
          rt.errorMessage = error.message;
          return;
        }
        rt.state = "reconnecting";
        rt.errorCode = "network_error";
        rt.errorMessage = error instanceof Error ? error.message : "WeChat connection interrupted.";
        await sleepAbortable(retryDelay, signal);
        retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS);
      }
    }
  }

  // ── Telegram Loop ──────────────────────────────────────────────────────────

  async function runTelegramLoop(
    channelId: string,
    rt: ChannelRuntimeState,
    signal: AbortSignal,
  ): Promise<void> {
    let retryDelay = initialRetryMs;
    while (!signal.aborted && !closed) {
      const record = await store.getRecord(channelId);
      if (!record || !record.enabled) {
        rt.state = "paused";
        return;
      }
      const token = await resolveRawSecret(record);
      if (!token) {
        rt.state = "error";
        rt.errorCode = "auth_invalid";
        rt.errorMessage = "Telegram bot token is unavailable.";
        return;
      }
      try {
        if (!telegramCommandsSynced.has(channelId)) {
          telegramCommandsSynced.add(channelId);
          void setTelegramBotCommands({
            baseUrl: record.baseUrl ?? DEFAULT_TELEGRAM_API_BASE_URL,
            botToken: token,
            commands: TELEGRAM_BOT_COMMANDS,
            fetchImpl,
            signal,
          }).catch(() => {});
        }
        const cursor = await store.readCursor(channelId);
        const result = await pollTelegramUpdates({
          baseUrl: record.baseUrl ?? DEFAULT_TELEGRAM_API_BASE_URL,
          botToken: token,
          ...(cursor?.telegramOffset === undefined ? {} : { offset: cursor.telegramOffset }),
          timeoutSeconds: telegramPollTimeoutSeconds,
          fetchImpl,
          signal,
        });
        if (signal.aborted) return;

        retryDelay = initialRetryMs;
        rt.state = record.ownerUserId ? "online" : "pairing_owner";
        rt.errorCode = undefined;
        rt.errorMessage = undefined;

        if (result.nextOffset !== undefined) {
          const nextOffset = result.nextOffset;
          await store.updateCursor(channelId, (prev) => ({
            ...prev,
            telegramOffset: nextOffset,
            updatedAt: now(),
          }));
        }

        for (const event of result.events) {
          if (signal.aborted) return;
          if (event.kind === "callback_query") {
            await handleTelegramCallback(channelId, token, event, signal);
          } else {
            await handleTelegramMessage(channelId, token, event, rt, signal);
          }
        }
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof TelegramAuthInvalidError) {
          rt.state = "error";
          rt.errorCode = "auth_invalid";
          rt.errorMessage = error.message;
          return;
        }
        if (error instanceof TelegramConflictError) {
          rt.state = "error";
          rt.errorCode = "conflict";
          rt.errorMessage = error.message;
          return;
        }
        rt.state = "reconnecting";
        rt.errorCode = "network_error";
        rt.errorMessage =
          error instanceof Error ? error.message : "Telegram connection interrupted.";
        await sleepAbortable(retryDelay, signal);
        retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS);
      }
    }
  }

  async function handleTelegramCallback(
    channelId: string,
    botToken: string,
    query: TelegramCallbackQuery,
    signal: AbortSignal,
  ): Promise<void> {
    const record = await store.getRecord(channelId);
    if (!record || !isPeerAuthorized(record, query.fromUserId)) {
      await answerTelegramCallbackQuery({
        baseUrl: record?.baseUrl ?? DEFAULT_TELEGRAM_API_BASE_URL,
        botToken,
        callbackQueryId: query.callbackQueryId,
        text: "无权执行此操作",
        fetchImpl,
        signal,
      }).catch(() => {});
      return;
    }

    const match = /^wanex_apr:(allow|deny):([A-Za-z0-9_-]{8,32})$/.exec(query.data);
    if (!match) {
      await answerTelegramCallbackQuery({
        baseUrl: record.baseUrl ?? DEFAULT_TELEGRAM_API_BASE_URL,
        botToken,
        callbackQueryId: query.callbackQueryId,
        fetchImpl,
        signal,
      }).catch(() => {});
      return;
    }

    const decision = match[1] === "allow" ? "approve_once" : "deny";
    const token = match[2]!;
    const resolved = await bridge.resolveApprovalByToken({
      token,
      channelId,
      decision,
    });
    await answerTelegramCallbackQuery({
      baseUrl: record.baseUrl ?? DEFAULT_TELEGRAM_API_BASE_URL,
      botToken,
      callbackQueryId: query.callbackQueryId,
      text: resolved.message,
      fetchImpl,
      signal,
    }).catch(() => {});
    if (query.messageId !== undefined && resolved.ok) {
      await editTelegramMessage({
        baseUrl: record.baseUrl ?? DEFAULT_TELEGRAM_API_BASE_URL,
        botToken,
        chatId: query.chatId,
        messageId: query.messageId,
        text: decision === "approve_once" ? "✓ 已允许该操作，正在继续执行…" : "✕ 已拒绝该操作。",
        clearInlineKeyboard: true,
        fetchImpl,
        signal,
      }).catch(() => {});
    }
  }

  async function handleTelegramMessage(
    channelId: string,
    botToken: string,
    msg: TelegramInboundMessage,
    rt: ChannelRuntimeState,
    signal: AbortSignal,
  ): Promise<void> {
    const record = await store.getRecord(channelId);
    if (!record || !record.enabled) return;
    const baseUrl = record.baseUrl ?? DEFAULT_TELEGRAM_API_BASE_URL;

    if (!record.ownerUserId) {
      if (msg.chatType !== "private") return;
      const pairing = ownerPairingByChannel.get(channelId);
      if (!pairing || pairing.expiresAt <= now()) {
        ownerPairingByChannel.delete(channelId);
        return;
      }
      const startMatch = /^\/start(?:\s+(\S+))?$/i.exec(msg.text);
      const tokenCandidate = startMatch?.[1]?.trim();
      const normalizedCode = msg.text.replace(/\s+/g, "");
      let matched = false;
      if (tokenCandidate && safeEqualText(tokenCandidate, pairing.token)) {
        matched = true;
      } else if (/^\d{6}$/.test(normalizedCode)) {
        if (safeEqualText(normalizedCode, pairing.code)) {
          matched = true;
        } else {
          pairing.remainingCodeAttempts -= 1;
          if (pairing.remainingCodeAttempts <= 0) {
            ownerPairingByChannel.delete(channelId);
          }
        }
      }
      if (!matched) return;

      ownerPairingByChannel.delete(channelId);
      const at = now();
      await store.mutateRecords((records) =>
        records.map((item) =>
          item.channelId === channelId
            ? {
                ...item,
                ownerUserId: msg.fromUserId,
                ownerChatId: msg.chatId,
                ownerLabel: msg.fromLabel,
                updatedAt: at,
                lastActivityAt: at,
              }
            : item,
        ),
      );
      rt.state = "online";
      rt.errorCode = undefined;
      rt.errorMessage = undefined;
      notifyOwnerPairingWaiters(channelId);
      await sendTelegramMessage({
        baseUrl,
        botToken,
        chatId: msg.chatId,
        text: "绑定成功，现在可以直接在这里与 Wanex 对话。发送 /new 可开启新对话。",
        fetchImpl,
        signal,
      }).catch(() => {});
      return;
    }

    if (!isPeerAuthorized(record, msg.fromUserId)) return;

    let promptText = msg.text;
    const hasMedia = (msg.attachments?.length ?? 0) > 0;
    if (msg.chatType !== "private") {
      if (!record.allowGroups || !record.botUsername) return;
      const mentionRegex = new RegExp(`@${escapeRegex(record.botUsername)}\\b`, "i");
      if (!mentionRegex.test(promptText)) return;
      promptText = promptText.replace(mentionRegex, "").trim();
      if (promptText.length === 0 && !hasMedia) return;
    } else if (!hasMedia && /^\/start(?:\s.*)?$/i.test(promptText)) {
      await sendTelegramMessage({
        baseUrl,
        botToken,
        chatId: msg.chatId,
        text: "Wanex 已就绪，直接发送文字、图片、语音或文件即可开始对话。发送 /new 可开启新对话，发送 /help 查看全部指令。",
        fetchImpl,
        signal,
      }).catch(() => {});
      return;
    }

    await touchLastActivity(channelId);

    const inboundAttachments: ChannelInboundAttachment[] = (msg.attachments ?? []).map((att) => ({
      kind: att.kind,
      ...(att.filename === undefined ? {} : { filename: att.filename }),
      ...(att.mediaType === undefined ? {} : { mediaType: att.mediaType }),
      ...(att.sizeBytes === undefined ? {} : { sizeBytes: att.sizeBytes }),
      download: (dlSignal?: AbortSignal) =>
        downloadTelegramFile({
          baseUrl,
          botToken,
          fileId: att.fileId,
          ...(att.filename === undefined ? {} : { filename: att.filename }),
          ...(att.mediaType === undefined ? {} : { mediaType: att.mediaType }),
          fallbackKind: att.kind,
          fetchImpl,
          signal: dlSignal ?? signal,
        }),
    }));

    let streamMessageId: number | undefined;
    let lastSentStreamText = "";

    void bridge.enqueueInbound({
      channelId,
      channelLabel: record.label,
      platform: "telegram",
      peerId: msg.chatId,
      text: promptText,
      ...(inboundAttachments.length > 0 ? { attachments: inboundAttachments } : {}),
      externalMessageId: String(msg.messageId || msg.updateId),
      ...(record.assistantId === undefined ? {} : { assistantId: record.assistantId }),
      signal,
      onTyping: async () => {
        await sendTelegramChatAction({
          baseUrl,
          botToken,
          chatId: msg.chatId,
          action: "typing",
          fetchImpl,
          signal,
        }).catch(() => {});
      },
      onStreamText: async (text) => {
        const preview = text.trim();
        if (preview.length === 0 || preview === lastSentStreamText) return;
        lastSentStreamText = preview;
        if (streamMessageId === undefined) {
          const sent = await sendTelegramMessage({
            baseUrl,
            botToken,
            chatId: msg.chatId,
            text: preview,
            ...(msg.messageId ? { replyToMessageId: msg.messageId } : {}),
            fetchImpl,
            signal,
          }).catch(() => undefined);
          if (sent?.messageId !== undefined) streamMessageId = sent.messageId;
        } else {
          await editTelegramMessage({
            baseUrl,
            botToken,
            chatId: msg.chatId,
            messageId: streamMessageId,
            text: preview,
            fetchImpl,
            signal,
          }).catch(() => {});
        }
      },
      onApprovalRequired: async (approval) => {
        await sendTelegramMessage({
          baseUrl,
          botToken,
          chatId: msg.chatId,
          text: formatApprovalPrompt(approval),
          inlineKeyboard: [
            [
              { text: "允许一次", callback_data: `wanex_apr:allow:${approval.token}` },
              { text: "拒绝", callback_data: `wanex_apr:deny:${approval.token}` },
            ],
          ],
          fetchImpl,
          signal,
        });
      },
      onReply: async (replyText, outboundAttachments) => {
        if (replyText.trim().length > 0) {
          if (streamMessageId !== undefined && replyText.length <= 4_000) {
            if (replyText !== lastSentStreamText) {
              await editTelegramMessage({
                baseUrl,
                botToken,
                chatId: msg.chatId,
                messageId: streamMessageId,
                text: replyText,
                fetchImpl,
                signal,
              }).catch(async () => {
                await sendTelegramMessage({
                  baseUrl,
                  botToken,
                  chatId: msg.chatId,
                  text: replyText,
                  fetchImpl,
                  signal,
                });
              });
            }
          } else {
            await sendTelegramMessage({
              baseUrl,
              botToken,
              chatId: msg.chatId,
              text: replyText,
              ...(msg.messageId ? { replyToMessageId: msg.messageId } : {}),
              fetchImpl,
              signal,
            });
          }
        }
        if (outboundAttachments && outboundAttachments.length > 0) {
          const unsent: string[] = [];
          for (const att of outboundAttachments) {
            await sendTelegramChatAction({
              baseUrl,
              botToken,
              chatId: msg.chatId,
              action: att.kind === "image" ? "upload_photo" : "upload_document",
              fetchImpl,
              signal,
            }).catch(() => {});
            try {
              await sendTelegramMedia({
                baseUrl,
                botToken,
                chatId: msg.chatId,
                kind: att.kind,
                content: att.content,
                mediaType: att.mediaType,
                filename: att.filename,
                ...(msg.messageId ? { replyToMessageId: msg.messageId } : {}),
                fetchImpl,
                signal,
              });
            } catch {
              unsent.push(att.filename);
            }
          }
          if (unsent.length > 0) {
            await sendTelegramMessage({
              baseUrl,
              botToken,
              chatId: msg.chatId,
              text: formatUnsentAttachmentsNotice(unsent),
              fetchImpl,
              signal,
            }).catch(() => {});
          }
        }
      },
    });
  }

  // ── Feishu / Lark WebSocket Loop ───────────────────────────────────────────

  async function runFeishuLoop(
    channelId: string,
    rt: ChannelRuntimeState,
    signal: AbortSignal,
  ): Promise<void> {
    let retryDelay = initialRetryMs;
    while (!signal.aborted && !closed) {
      const record = await store.getRecord(channelId);
      if (!record || !record.enabled) {
        rt.state = "paused";
        return;
      }
      const creds = await resolvePairSecret(record);
      if (!creds) {
        rt.state = "error";
        rt.errorCode = "auth_invalid";
        rt.errorMessage = "Feishu/Lark credentials are unavailable.";
        return;
      }
      const baseUrl = resolveFeishuBaseUrl(record.domain, record.baseUrl);
      try {
        const endpoint = await fetchFeishuWsEndpoint({
          baseUrl,
          appId: creds.id,
          appSecret: creds.secret,
          fetchImpl,
          signal,
        });
        await runFeishuWsSession({
          url: endpoint.url,
          serviceId: endpoint.serviceId,
          pingIntervalSeconds: endpoint.pingIntervalSeconds,
          signal,
          ...(wsFactory === undefined ? {} : { wsFactory }),
          onReady: () => {
            retryDelay = initialRetryMs;
            rt.state = record.ownerUserId ? "online" : "pairing_owner";
            rt.errorCode = undefined;
            rt.errorMessage = undefined;
          },
          onMessage: (msg) => {
            void handleFeishuMessage(channelId, creds, baseUrl, msg, rt, signal);
          },
        });
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof FeishuAuthInvalidError) {
          rt.state = "error";
          rt.errorCode = "auth_invalid";
          rt.errorMessage = error.message;
          return;
        }
        rt.state = "reconnecting";
        rt.errorCode = "network_error";
        rt.errorMessage = error instanceof Error ? error.message : "Feishu connection interrupted.";
        await sleepAbortable(retryDelay, signal);
        retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS);
      }
    }
  }

  async function handleFeishuMessage(
    channelId: string,
    creds: { readonly id: string; readonly secret: string },
    baseUrl: string,
    msg: FeishuInboundMessage,
    rt: ChannelRuntimeState,
    signal: AbortSignal,
  ): Promise<void> {
    const record = await store.getRecord(channelId);
    if (!record || !record.enabled) return;

    const replyViaFeishu = async (
      text: string,
      outboundAttachments?: readonly ChannelOutboundAttachment[],
    ): Promise<void> => {
      const token = await getFeishuToken(record, creds, signal);
      if (text.trim().length > 0) {
        await sendFeishuTextMessage({
          baseUrl,
          tenantAccessToken: token,
          receiveIdType: "chat_id",
          receiveId: msg.chatId,
          text,
          fetchImpl,
          signal,
        });
      }
      if (outboundAttachments && outboundAttachments.length > 0) {
        const unsent: string[] = [];
        for (const att of outboundAttachments) {
          try {
            await sendFeishuMediaMessage({
              baseUrl,
              tenantAccessToken: token,
              receiveIdType: "chat_id",
              receiveId: msg.chatId,
              kind: att.kind,
              content: att.content,
              mediaType: att.mediaType,
              filename: att.filename,
              fetchImpl,
              signal,
            });
          } catch {
            unsent.push(att.filename);
          }
        }
        if (unsent.length > 0) {
          await sendFeishuTextMessage({
            baseUrl,
            tenantAccessToken: token,
            receiveIdType: "chat_id",
            receiveId: msg.chatId,
            text: formatUnsentAttachmentsNotice(unsent),
            fetchImpl,
            signal,
          }).catch(() => {});
        }
      }
    };

    if (!record.ownerUserId) {
      if (msg.chatType !== "p2p") return;
      const claimed = await tryClaimOwnerByCode({
        channelId,
        senderId: msg.senderOpenId,
        chatId: msg.chatId,
        senderLabel: shortIdLabel(msg.senderOpenId),
        text: msg.text,
        rt,
      });
      if (claimed) {
        await replyViaFeishu(
          "绑定成功，现在可以直接在这里与 Wanex 对话。发送 /new 可开启新对话，发送 /help 查看全部指令。",
        ).catch(() => {});
      }
      return;
    }

    if (!isPeerAuthorized(record, msg.senderOpenId)) return;
    if (msg.chatType === "group" && (!record.allowGroups || !msg.hasMentions)) return;

    await touchLastActivity(channelId);
    const inboundAttachments: ChannelInboundAttachment[] = (msg.attachments ?? []).map((att) => ({
      kind: att.kind,
      ...(att.filename === undefined ? {} : { filename: att.filename }),
      download: async (dlSignal?: AbortSignal) => {
        const token = await getFeishuToken(record, creds, dlSignal ?? signal);
        return await downloadFeishuMessageResource({
          baseUrl,
          tenantAccessToken: token,
          messageId: msg.messageId,
          fileKey: att.fileKey,
          resourceType: att.resourceType,
          ...(att.filename === undefined ? {} : { filename: att.filename }),
          fallbackKind: att.kind,
          fetchImpl,
          signal: dlSignal ?? signal,
        });
      },
    }));
    void bridge.enqueueInbound({
      channelId,
      channelLabel: record.label,
      platform: "feishu",
      peerId: msg.chatId,
      text: msg.text,
      ...(inboundAttachments.length > 0 ? { attachments: inboundAttachments } : {}),
      externalMessageId: msg.messageId,
      ...(record.assistantId === undefined ? {} : { assistantId: record.assistantId }),
      signal,
      onApprovalRequired: async (approval) => {
        await replyViaFeishu(
          `${formatApprovalPrompt(approval)}\n\n请在 Wanex 桌面端确认是否允许此操作。`,
        );
      },
      onReply: replyViaFeishu,
    });
  }

  // ── WeCom (AIBot) WebSocket Loop ───────────────────────────────────────────

  async function runWecomLoop(
    channelId: string,
    rt: ChannelRuntimeState,
    signal: AbortSignal,
  ): Promise<void> {
    let retryDelay = initialRetryMs;
    while (!signal.aborted && !closed) {
      const record = await store.getRecord(channelId);
      if (!record || !record.enabled) {
        rt.state = "paused";
        return;
      }
      const creds = await resolvePairSecret(record);
      if (!creds) {
        rt.state = "error";
        rt.errorCode = "auth_invalid";
        rt.errorMessage = "WeCom Bot ID or Secret is unavailable.";
        return;
      }
      try {
        await runWecomWsSession({
          wsUrl: record.baseUrl ?? DEFAULT_WECOM_AIBOT_WS_URL,
          botId: creds.id,
          secret: creds.secret,
          signal,
          ...(wsFactory === undefined ? {} : { wsFactory }),
          ...(options.wecomPingIntervalMs === undefined
            ? {}
            : { pingIntervalMs: options.wecomPingIntervalMs }),
          onReady: (handle) => {
            retryDelay = initialRetryMs;
            wecomLiveHandles.set(channelId, handle);
            rt.state = record.ownerUserId ? "online" : "pairing_owner";
            rt.errorCode = undefined;
            rt.errorMessage = undefined;
          },
          onMessage: (msg, responder) => {
            void handleWecomMessage(channelId, msg, responder, rt, signal);
          },
        });
      } catch (error) {
        wecomLiveHandles.delete(channelId);
        if (signal.aborted) return;
        if (error instanceof WecomAuthInvalidError) {
          rt.state = "error";
          rt.errorCode = "auth_invalid";
          rt.errorMessage = error.message;
          return;
        }
        rt.state = "reconnecting";
        rt.errorCode = "network_error";
        rt.errorMessage = error instanceof Error ? error.message : "WeCom connection interrupted.";
        await sleepAbortable(retryDelay, signal);
        retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS);
      }
    }
  }

  async function handleWecomMessage(
    channelId: string,
    msg: WecomInboundMessage,
    responder: WecomStreamResponder,
    rt: ChannelRuntimeState,
    signal: AbortSignal,
  ): Promise<void> {
    const record = await store.getRecord(channelId);
    if (!record || !record.enabled) return;

    if (!record.ownerUserId) {
      if (msg.chatType !== "single") return;
      const claimed = await tryClaimOwnerByCode({
        channelId,
        senderId: msg.fromUserId,
        chatId: msg.chatId,
        senderLabel: msg.fromUserId,
        text: msg.text,
        rt,
      });
      if (claimed) {
        responder.sendStream(
          `stream_${randomUUID().slice(0, 12)}`,
          "绑定成功，现在可以直接在这里与 Wanex 对话。发送 /new 可开启新对话。",
          true,
        );
      }
      return;
    }

    if (!isPeerAuthorized(record, msg.fromUserId)) return;
    if (msg.chatType === "group" && !record.allowGroups) return;

    await touchLastActivity(channelId);
    const inboundAttachments: ChannelInboundAttachment[] = (msg.attachments ?? []).map((att) => ({
      kind: att.kind,
      ...(att.filename === undefined ? {} : { filename: att.filename }),
      ...(att.preTranscribedText === undefined
        ? {}
        : { preTranscribedText: att.preTranscribedText }),
      ...(att.url
        ? {
            download: (dlSignal?: AbortSignal) =>
              downloadWecomMedia({
                url: att.url!,
                ...(att.aesKey === undefined ? {} : { aesKey: att.aesKey }),
                ...(att.filename === undefined ? {} : { filename: att.filename }),
                fallbackKind: att.kind,
                fetchImpl,
                signal: dlSignal ?? signal,
              }),
          }
        : {}),
    }));
    const streamId = `stream_${randomUUID().slice(0, 12)}`;
    void bridge.enqueueInbound({
      channelId,
      channelLabel: record.label,
      platform: "wecom",
      peerId: msg.chatId,
      text: msg.text,
      ...(inboundAttachments.length > 0 ? { attachments: inboundAttachments } : {}),
      externalMessageId: msg.msgId,
      ...(record.assistantId === undefined ? {} : { assistantId: record.assistantId }),
      signal,
      onStreamText: (text) => {
        responder.sendStream(streamId, text, false);
      },
      onApprovalRequired: (approval) => {
        responder.sendStream(
          streamId,
          `${formatApprovalPrompt(approval)}\n\n请在 Wanex 桌面端确认是否允许此操作。`,
          false,
        );
      },
      onReply: async (replyText, outboundAttachments) => {
        const inlineImages: WecomStreamImageItem[] = [];
        const unsent: string[] = [];
        for (const att of outboundAttachments ?? []) {
          if (att.kind === "image" && att.mediaType.startsWith("image/")) {
            const encoded = encodeWecomStreamImage(att.content);
            if (encoded) {
              inlineImages.push(encoded);
              continue;
            }
          }
          unsent.push(att.filename);
        }
        const suffix = unsent.length > 0 ? formatUnsentAttachmentsNotice(unsent) : "";
        const combined = [replyText.trim(), suffix].filter((p) => p.length > 0).join("\n\n");
        responder.sendStream(
          streamId,
          combined,
          true,
          inlineImages.length > 0 ? inlineImages : undefined,
        );
      },
    });
  }

  // ── DingTalk Stream Loop ───────────────────────────────────────────────────

  async function runDingTalkLoop(
    channelId: string,
    rt: ChannelRuntimeState,
    signal: AbortSignal,
  ): Promise<void> {
    let retryDelay = initialRetryMs;
    while (!signal.aborted && !closed) {
      const record = await store.getRecord(channelId);
      if (!record || !record.enabled) {
        rt.state = "paused";
        return;
      }
      const creds = await resolvePairSecret(record);
      if (!creds) {
        rt.state = "error";
        rt.errorCode = "auth_invalid";
        rt.errorMessage = "DingTalk Client ID or Client Secret is unavailable.";
        return;
      }
      try {
        const conn = await openDingTalkStreamConnection({
          baseUrl: record.baseUrl ?? DEFAULT_DINGTALK_API_BASE_URL,
          clientId: creds.id,
          clientSecret: creds.secret,
          fetchImpl,
          signal,
        });
        await runDingTalkWsSession({
          endpoint: conn.endpoint,
          ticket: conn.ticket,
          signal,
          ...(wsFactory === undefined ? {} : { wsFactory }),
          onReady: () => {
            retryDelay = initialRetryMs;
            rt.state = record.ownerUserId ? "online" : "pairing_owner";
            rt.errorCode = undefined;
            rt.errorMessage = undefined;
          },
          onMessage: (msg) => {
            void handleDingTalkMessage(channelId, creds, msg, rt, signal);
          },
        });
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof DingTalkAuthInvalidError) {
          rt.state = "error";
          rt.errorCode = "auth_invalid";
          rt.errorMessage = error.message;
          return;
        }
        rt.state = "reconnecting";
        rt.errorCode = "network_error";
        rt.errorMessage =
          error instanceof Error ? error.message : "DingTalk connection interrupted.";
        await sleepAbortable(retryDelay, signal);
        retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS);
      }
    }
  }

  async function handleDingTalkMessage(
    channelId: string,
    creds: { readonly id: string; readonly secret: string },
    msg: DingTalkInboundMessage,
    rt: ChannelRuntimeState,
    signal: AbortSignal,
  ): Promise<void> {
    const record = await store.getRecord(channelId);
    if (!record || !record.enabled) return;

    if (!record.ownerUserId) {
      if (msg.chatType !== "dm") return;
      const claimed = await tryClaimOwnerByCode({
        channelId,
        senderId: msg.senderId,
        chatId: msg.conversationId,
        senderLabel: msg.senderLabel,
        text: msg.text,
        rt,
        ...(msg.robotCode === undefined ? {} : { robotCode: msg.robotCode }),
      });
      if (claimed) {
        await replyDingTalkSessionWebhook({
          sessionWebhook: msg.sessionWebhook,
          text: "绑定成功，现在可以直接在这里与 Wanex 对话。发送 /new 可开启新对话，发送 /help 查看全部指令。",
          fetchImpl,
          signal,
        }).catch(() => {});
      }
      return;
    }

    if (!isPeerAuthorized(record, msg.senderId)) return;
    if (msg.chatType === "group" && !record.allowGroups) return;

    const effectiveRobotCode = msg.robotCode ?? record.robotCode;
    if (msg.robotCode && record.robotCode !== msg.robotCode) {
      const nextRobotCode = msg.robotCode;
      await store.mutateRecords((records) =>
        records.map((item) =>
          item.channelId === channelId ? { ...item, robotCode: nextRobotCode } : item,
        ),
      );
    }

    await touchLastActivity(channelId);
    const inboundAttachments: ChannelInboundAttachment[] = (msg.attachments ?? []).map((att) => ({
      kind: att.kind,
      ...(att.filename === undefined ? {} : { filename: att.filename }),
      ...(att.preTranscribedText === undefined
        ? {}
        : { preTranscribedText: att.preTranscribedText }),
      ...(att.downloadCode && effectiveRobotCode
        ? {
            download: async (dlSignal?: AbortSignal) => {
              const accessToken = await getDingTalkToken(record, creds, dlSignal ?? signal);
              return await downloadDingTalkFile({
                baseUrl: record.baseUrl ?? DEFAULT_DINGTALK_API_BASE_URL,
                accessToken,
                downloadCode: att.downloadCode!,
                robotCode: effectiveRobotCode,
                ...(att.filename === undefined ? {} : { filename: att.filename }),
                fallbackKind: att.kind,
                fetchImpl,
                signal: dlSignal ?? signal,
              });
            },
          }
        : {}),
    }));
    void bridge.enqueueInbound({
      channelId,
      channelLabel: record.label,
      platform: "dingtalk",
      peerId: msg.conversationId,
      text: msg.text,
      ...(inboundAttachments.length > 0 ? { attachments: inboundAttachments } : {}),
      externalMessageId: msg.messageId,
      ...(record.assistantId === undefined ? {} : { assistantId: record.assistantId }),
      signal,
      onApprovalRequired: async (approval) => {
        await replyDingTalkSessionWebhook({
          sessionWebhook: msg.sessionWebhook,
          text: `${formatApprovalPrompt(approval)}\n\n请在 Wanex 桌面端确认是否允许此操作。`,
          fetchImpl,
          signal,
        });
      },
      onReply: async (replyText, outboundAttachments) => {
        if (replyText.trim().length > 0) {
          await replyDingTalkSessionWebhook({
            sessionWebhook: msg.sessionWebhook,
            text: replyText,
            fetchImpl,
            signal,
          });
        }
        if (outboundAttachments && outboundAttachments.length > 0) {
          const unsent: string[] = [];
          if (msg.chatType === "dm" && effectiveRobotCode) {
            let accessToken: string | undefined;
            try {
              accessToken = await getDingTalkToken(record, creds, signal);
            } catch {
              accessToken = undefined;
            }
            for (const att of outboundAttachments) {
              if (!accessToken) {
                unsent.push(att.filename);
                continue;
              }
              try {
                await sendDingTalkMediaMessage({
                  baseUrl: record.baseUrl ?? DEFAULT_DINGTALK_API_BASE_URL,
                  ...(options.dingtalkOapiBaseUrl === undefined
                    ? {}
                    : { oapiBaseUrl: options.dingtalkOapiBaseUrl }),
                  accessToken,
                  robotCode: effectiveRobotCode,
                  userId: msg.senderId,
                  kind: att.kind,
                  content: att.content,
                  mediaType: att.mediaType,
                  filename: att.filename,
                  fetchImpl,
                  signal,
                });
              } catch {
                unsent.push(att.filename);
              }
            }
          } else {
            for (const att of outboundAttachments) unsent.push(att.filename);
          }
          if (unsent.length > 0) {
            await replyDingTalkSessionWebhook({
              sessionWebhook: msg.sessionWebhook,
              text: formatUnsentAttachmentsNotice(unsent),
              fetchImpl,
              signal,
            }).catch(() => {});
          }
        }
      },
    });
  }

  // ── QQ Official Bot Gateway Loop ───────────────────────────────────────────

  async function runQqLoop(
    channelId: string,
    rt: ChannelRuntimeState,
    signal: AbortSignal,
  ): Promise<void> {
    let retryDelay = initialRetryMs;
    while (!signal.aborted && !closed) {
      const record = await store.getRecord(channelId);
      if (!record || !record.enabled) {
        rt.state = "paused";
        return;
      }
      const creds = await resolvePairSecret(record);
      if (!creds) {
        rt.state = "error";
        rt.errorCode = "auth_invalid";
        rt.errorMessage = "QQ Bot AppID or AppSecret is unavailable.";
        return;
      }
      const apiBaseUrl = normalizeQqApiBaseUrl(record.baseUrl);
      try {
        const accessToken = await getQqToken(record, creds, signal);
        const gatewayUrl = await fetchQqGatewayUrl({
          apiBaseUrl,
          accessToken,
          fetchImpl,
          signal,
        });
        await runQqGatewaySession({
          gatewayUrl,
          accessToken,
          signal,
          ...(wsFactory === undefined ? {} : { wsFactory }),
          onReady: () => {
            retryDelay = initialRetryMs;
            rt.state = record.ownerUserId ? "online" : "pairing_owner";
            rt.errorCode = undefined;
            rt.errorMessage = undefined;
          },
          onMessage: (msg) => {
            void handleQqMessage(channelId, creds, apiBaseUrl, msg, rt, signal);
          },
        });
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof QqAuthInvalidError) {
          qqTokenCache.delete(channelId);
          rt.state = "error";
          rt.errorCode = "auth_invalid";
          rt.errorMessage = error.message;
          return;
        }
        rt.state = "reconnecting";
        rt.errorCode = "network_error";
        rt.errorMessage = error instanceof Error ? error.message : "QQ connection interrupted.";
        await sleepAbortable(retryDelay, signal);
        retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS);
      }
    }
  }

  async function handleQqMessage(
    channelId: string,
    creds: { readonly id: string; readonly secret: string },
    apiBaseUrl: string,
    msg: QqInboundMessage,
    rt: ChannelRuntimeState,
    signal: AbortSignal,
  ): Promise<void> {
    const record = await store.getRecord(channelId);
    if (!record || !record.enabled) return;

    let msgSeq = 1;
    const replyViaQq = async (text: string): Promise<void> => {
      const token = await getQqToken(record, creds, signal);
      msgSeq = await sendQqReplyMessage({
        apiBaseUrl,
        accessToken: token,
        targetKind: msg.targetKind,
        targetId: msg.targetId,
        content: text,
        msgId: msg.messageId,
        msgSeqStart: msgSeq,
        fetchImpl,
        signal,
      });
    };

    if (!record.ownerUserId) {
      if (msg.targetKind !== "c2c") return;
      const claimed = await tryClaimOwnerByCode({
        channelId,
        senderId: msg.senderOpenId,
        chatId: msg.targetId,
        senderLabel: shortIdLabel(msg.senderOpenId),
        text: msg.text,
        rt,
      });
      if (claimed) {
        await replyViaQq(
          "绑定成功，现在可以直接在这里与 Wanex 对话。发送 /new 可开启新对话。",
        ).catch(() => {});
      }
      return;
    }

    if (!isPeerAuthorized(record, msg.senderOpenId)) return;
    if (msg.targetKind === "group" && !record.allowGroups) return;

    await touchLastActivity(channelId);
    const inboundAttachments: ChannelInboundAttachment[] = (msg.attachments ?? []).map((att) => ({
      kind: att.kind,
      ...(att.filename === undefined ? {} : { filename: att.filename }),
      ...(att.mediaType === undefined ? {} : { mediaType: att.mediaType }),
      ...(att.sizeBytes === undefined ? {} : { sizeBytes: att.sizeBytes }),
      download: (dlSignal?: AbortSignal) =>
        downloadQqAttachment({
          url: att.url,
          ...(att.filename === undefined ? {} : { filename: att.filename }),
          ...(att.mediaType === undefined ? {} : { mediaType: att.mediaType }),
          fallbackKind: att.kind,
          fetchImpl,
          signal: dlSignal ?? signal,
        }),
    }));
    void bridge.enqueueInbound({
      channelId,
      channelLabel: record.label,
      platform: "qq",
      peerId: `${msg.targetKind}:${msg.targetId}`,
      text: msg.text,
      ...(inboundAttachments.length > 0 ? { attachments: inboundAttachments } : {}),
      externalMessageId: msg.messageId,
      ...(record.assistantId === undefined ? {} : { assistantId: record.assistantId }),
      signal,
      onApprovalRequired: async (approval) => {
        await replyViaQq(
          `${formatApprovalPrompt(approval)}\n\n请在 Wanex 桌面端确认是否允许此操作。`,
        );
      },
      onReply: async (replyText, outboundAttachments) => {
        const unsent = (outboundAttachments ?? []).map((att) => att.filename);
        const suffix = unsent.length > 0 ? formatUnsentAttachmentsNotice(unsent) : "";
        const combined = [replyText.trim(), suffix].filter((p) => p.length > 0).join("\n\n");
        if (combined.length > 0) {
          await replyViaQq(combined);
        }
      },
    });
  }

  // ── Public LocalChannelPort API ────────────────────────────────────────────

  async function upsertPairChannelRecord(params: {
    readonly platform: "feishu" | "wecom" | "dingtalk" | "qq";
    readonly botId: string;
    readonly secret: string;
    readonly defaultLabel: string;
    readonly label?: string;
    readonly assistantId?: string;
    readonly baseUrl?: string;
    readonly authUrl?: string;
    readonly domain?: "feishu" | "lark";
  }): Promise<ChannelAccountView> {
    const existing = await store.listRecords();
    const matched = existing.find(
      (item) => item.platform === params.platform && item.botId === params.botId,
    );
    const channelId =
      matched?.channelId ?? `ch-${params.platform}-${randomUUID().slice(0, 8)}`;
    const revisionId = randomUUID().slice(0, 12);
    const credentialRef = options.createCredentialRef(channelId, revisionId);
    await options.credentialStore.put({
      ref: credentialRef,
      value: JSON.stringify({ id: params.botId, secret: params.secret }),
    });

    const oldCredentialRef = matched?.credentialRef;
    const at = now();
    const saved: StoredChannelRecord = {
      channelId,
      platform: params.platform,
      label: params.label?.trim() || matched?.label || params.defaultLabel,
      enabled: true,
      credentialRef,
      ...(params.baseUrl === undefined ? {} : { baseUrl: params.baseUrl }),
      ...(params.authUrl === undefined ? {} : { authUrl: params.authUrl }),
      ...(params.domain === undefined ? {} : { domain: params.domain }),
      botId: params.botId,
      ...(matched?.robotCode === undefined ? {} : { robotCode: matched.robotCode }),
      ...(matched?.ownerUserId === undefined ? {} : { ownerUserId: matched.ownerUserId }),
      ...(matched?.ownerChatId === undefined ? {} : { ownerChatId: matched.ownerChatId }),
      ...(matched?.ownerLabel === undefined ? {} : { ownerLabel: matched.ownerLabel }),
      dmPolicy: matched?.dmPolicy ?? "owner_only",
      allowedPeerIds: matched?.allowedPeerIds ?? [],
      allowGroups: matched?.allowGroups ?? false,
      ...(params.assistantId !== undefined
        ? params.assistantId.trim().length > 0
          ? { assistantId: params.assistantId.trim() }
          : {}
        : matched?.assistantId === undefined
          ? {}
          : { assistantId: matched.assistantId }),
      createdAt: matched?.createdAt ?? at,
      updatedAt: at,
      ...(matched?.lastActivityAt === undefined ? {} : { lastActivityAt: matched.lastActivityAt }),
    };

    await store.mutateRecords((records) => {
      const filtered = records.filter((item) => item.channelId !== channelId);
      return [...filtered, saved];
    });
    if (oldCredentialRef && oldCredentialRef !== credentialRef) {
      await options.credentialStore.delete(oldCredentialRef).catch(() => {});
    }

    if (!saved.ownerUserId) {
      issueOwnerPairing(saved);
    }
    await restartWorker(saved);
    return toView(saved);
  }

  async function deliverProactiveText(
    channelId: string,
    text: string,
    isTest = false,
  ): Promise<ChannelTestResult> {
    const record = await store.getRecord(channelId);
    if (!record) {
      throw new LocalChannelError(404, "channel_not_found", "Channel not found.");
    }

    if (record.platform === "telegram") {
      const token = await resolveRawSecret(record);
      if (!token) throw new LocalChannelError(400, "auth_invalid", "Saved channel credential is missing.");
      const chatId = record.ownerChatId ?? record.ownerUserId;
      if (!chatId) {
        throw new LocalChannelError(
          400,
          "owner_not_bound",
          "Scan the binding QR code in Telegram first to link your account.",
        );
      }
      try {
        await sendTelegramMessage({
          baseUrl: record.baseUrl ?? DEFAULT_TELEGRAM_API_BASE_URL,
          botToken: token,
          chatId,
          text,
          fetchImpl,
        });
      } catch (error) {
        throw new LocalChannelError(
          502,
          error instanceof TelegramAuthInvalidError ? "auth_invalid" : "network_error",
          error instanceof Error ? error.message : "Could not send message.",
        );
      }
      return {
        ok: true,
        delivered: true,
        message: isTest ? "测试消息已发送到你的 Telegram。" : "已推送到你的 Telegram。",
      };
    }

    if (record.platform === "wechat") {
      const token = await resolveRawSecret(record);
      if (!token) throw new LocalChannelError(400, "auth_invalid", "Saved channel credential is missing.");
      const cursor = await store.readCursor(record.channelId);
      const targetUserId = record.ownerUserId;
      const contextToken =
        targetUserId !== undefined ? cursor?.wechatContextTokens?.[targetUserId] : undefined;
      if (!targetUserId || !contextToken) {
        return {
          ok: true,
          delivered: false,
          message: "请先在微信中向机器人发送一条任意消息，即可开始双向对话。",
        };
      }
      try {
        await sendWechatTextMessage({
          baseUrl: record.baseUrl ?? DEFAULT_WECHAT_ILINK_BASE_URL,
          botToken: token,
          toUserId: targetUserId,
          contextToken,
          text,
          fetchImpl,
        });
      } catch (error) {
        if (error instanceof WechatSessionExpiredError) {
          const rt = runtimeFor(record.channelId, record.enabled, true);
          rt.state = "error";
          rt.errorCode = "session_expired";
          rt.errorMessage = error.message;
          throw new LocalChannelError(400, "session_expired", error.message);
        }
        throw new LocalChannelError(
          502,
          "network_error",
          error instanceof Error ? error.message : "Could not send WeChat message.",
        );
      }
      return {
        ok: true,
        delivered: true,
        message: isTest ? "测试消息已发送到你的微信。" : "已推送到你的微信。",
      };
    }

    if (record.platform === "feishu") {
      const creds = await resolvePairSecret(record);
      if (!creds) throw new LocalChannelError(400, "auth_invalid", "Saved Feishu credentials are missing.");
      const targetId = record.ownerChatId ?? record.ownerUserId;
      if (!targetId) {
        throw new LocalChannelError(400, "owner_not_bound", "请先向飞书机器人发送配对码完成绑定。");
      }
      try {
        const token = await getFeishuToken(record, creds);
        await sendFeishuTextMessage({
          baseUrl: resolveFeishuBaseUrl(record.domain, record.baseUrl),
          tenantAccessToken: token,
          receiveIdType: record.ownerChatId ? "chat_id" : "open_id",
          receiveId: targetId,
          text,
          fetchImpl,
        });
      } catch (error) {
        throw new LocalChannelError(
          502,
          error instanceof FeishuAuthInvalidError ? "auth_invalid" : "network_error",
          error instanceof Error ? error.message : "Could not send Feishu message.",
        );
      }
      return {
        ok: true,
        delivered: true,
        message: isTest ? "测试消息已发送到你的飞书。" : "已推送到你的飞书。",
      };
    }

    if (record.platform === "wecom") {
      const chatId = record.ownerChatId ?? record.ownerUserId;
      if (!chatId) {
        throw new LocalChannelError(400, "owner_not_bound", "请先向企业微信机器人发送配对码完成绑定。");
      }
      const live = wecomLiveHandles.get(record.channelId);
      if (!live) {
        throw new LocalChannelError(503, "network_error", "企业微信长连接尚未就绪，请稍后重试。");
      }
      live.sendProactiveMarkdown(chatId, text);
      return {
        ok: true,
        delivered: true,
        message: isTest ? "测试消息已发送到你的企业微信。" : "已推送到你的企业微信。",
      };
    }

    if (record.platform === "dingtalk") {
      const creds = await resolvePairSecret(record);
      if (!creds) throw new LocalChannelError(400, "auth_invalid", "Saved DingTalk credentials are missing.");
      if (!record.ownerUserId) {
        throw new LocalChannelError(400, "owner_not_bound", "请先向钉钉机器人发送配对码完成绑定。");
      }
      if (!record.robotCode) {
        return {
          ok: true,
          delivered: false,
          message: "请直接在钉钉中向机器人发送任意消息测试双向对话。",
        };
      }
      try {
        await sendDingTalkProactiveMessage({
          baseUrl: record.baseUrl ?? DEFAULT_DINGTALK_API_BASE_URL,
          clientId: creds.id,
          clientSecret: creds.secret,
          robotCode: record.robotCode,
          userId: record.ownerUserId,
          text,
          fetchImpl,
        });
      } catch (error) {
        throw new LocalChannelError(
          502,
          error instanceof DingTalkAuthInvalidError ? "auth_invalid" : "network_error",
          error instanceof Error ? error.message : "Could not send DingTalk message.",
        );
      }
      return {
        ok: true,
        delivered: true,
        message: isTest ? "测试消息已发送到你的钉钉。" : "已推送到你的钉钉。",
      };
    }

    // QQ Official Bot relies primarily on passive msg_id replies.
    return {
      ok: true,
      delivered: false,
      message: "QQ 机器人采用被动回复机制，请直接在 QQ 中向机器人发送一条消息测试。",
    };
  }

  async function findMatchedScheduleBinding(
    bindings: readonly ScheduleChannelPushBinding[],
    notice: ScheduleTurnTerminalNotice,
  ): Promise<{ readonly scheduleId: string; readonly title?: string } | undefined> {
    if (options.storage.listConfigEntries) {
      for (const binding of bindings) {
        if (!isLocalScheduleId(binding.scheduleId)) continue;
        try {
          const prefix = localScheduleOccurrencePrefix(binding.scheduleId);
          let afterKey: string | undefined;
          for (let page = 0; page < 20; page += 1) {
            const entries = await options.storage.listConfigEntries({
              prefix,
              ...(afterKey === undefined ? {} : { afterKey }),
              limit: 200,
            });
            for (const entry of entries) {
              try {
                const occ = decodeLocalScheduleOccurrenceEntry(entry);
                if (occ.record.execution.turnId === notice.turnId) {
                  return {
                    scheduleId: binding.scheduleId,
                    ...(occ.record.definition.title === undefined
                      ? {}
                      : { title: occ.record.definition.title }),
                  };
                }
              } catch {
                // Ignore malformed occurrence entries.
              }
            }
            if (entries.length < 200) break;
            afterKey = entries.at(-1)?.key;
            if (afterKey === undefined) break;
          }
        } catch {
          // Ignore storage read failure for a single schedule and continue scanning.
        }
      }
    }
    return undefined;
  }

  async function readScheduledTurnReply(sessionId: string, turnId: string): Promise<string> {
    if (!options.storage.listSessionMessages) return "";
    try {
      const messages = await options.storage.listSessionMessages({
        sessionId,
        turnIds: [turnId],
        limit: 20,
      });
      const assistantMessages = messages.filter(
        (msg) => msg.role === "assistant" && msg.turnId === turnId,
      );
      const finalAnswers = assistantMessages.filter((msg) => msg.outputPhase === "final_answer");
      const selected = finalAnswers.length > 0 ? finalAnswers : assistantMessages;
      const chunks: string[] = [];
      for (const msg of selected) {
        const partTexts: string[] = [];
        for (const part of msg.content) {
          if (
            part.type === "text" &&
            part.visibility !== "internal" &&
            part.visibility !== "provider_replay_only" &&
            part.text.trim().length > 0
          ) {
            partTexts.push(part.text.trim());
          }
        }
        if (partTexts.length > 0) {
          chunks.push(partTexts.join("\n\n"));
        }
      }
      return chunks.join("\n\n").trim();
    } catch {
      return "";
    }
  }

  return {
    async restore() {
      assertNotClosed();
      const records = await store.listRecords();
      for (const record of records) {
        if (record.enabled) {
          if (!record.ownerUserId && record.platform !== "wechat") {
            issueOwnerPairing(record);
          }
          startWorker(record);
        }
      }
      return records.map(toView);
    },

    async listChannels() {
      const records = await store.listRecords();
      return records.map(toView);
    },

    async startQrOnboarding(request: ChannelQrStartRequest): Promise<ChannelQrStartResult> {
      assertNotClosed();
      if (request.platform !== "wechat") {
        throw new LocalChannelError(400, "invalid_configuration", "Unsupported QR platform.");
      }
      pruneExpiredOnboardings(onboardingById, now());
      const baseUrl = normalizeWechatBaseUrl(request.baseUrl);
      let qr;
      try {
        qr = await startWechatQrLogin({ baseUrl, fetchImpl });
      } catch (error) {
        throw new LocalChannelError(
          502,
          "network_error",
          error instanceof Error ? error.message : "Could not load WeChat QR code.",
        );
      }
      const onboardingId = randomUUID();
      const expiresAt = now() + QR_ONBOARDING_TTL_MS;
      onboardingById.set(onboardingId, {
        onboardingId,
        platform: "wechat",
        qrcode: qr.qrcode,
        baseUrl,
        ...(request.channelId === undefined ? {} : { targetChannelId: request.channelId }),
        expiresAt,
        status: "wait",
      });
      const isDataImage = qr.qrcodeImgContent.startsWith("data:image/");
      return {
        onboardingId,
        platform: "wechat",
        ...(isDataImage
          ? { qrImageUrl: qr.qrcodeImgContent }
          : { qrText: qr.qrcodeImgContent }),
        expiresAt,
        status: "wait",
      };
    },

    async pollQrOnboarding(request: {
      readonly onboardingId: string;
    }): Promise<ChannelQrStatusResult> {
      assertNotClosed();
      const session = onboardingById.get(request.onboardingId);
      if (!session) {
        throw new LocalChannelError(404, "onboarding_not_found", "QR login session not found.");
      }
      if (session.expiresAt <= now()) {
        onboardingById.delete(session.onboardingId);
        return {
          onboardingId: session.onboardingId,
          platform: "wechat",
          status: "expired",
        };
      }
      let poll;
      try {
        poll = await pollWechatQrStatus({
          baseUrl: session.baseUrl,
          qrcode: session.qrcode,
          fetchImpl,
        });
      } catch (error) {
        return {
          onboardingId: session.onboardingId,
          platform: "wechat",
          status: "failed",
          message: error instanceof Error ? error.message : "Could not check QR status.",
        };
      }

      if (poll.status === "wait" || poll.status === "scanned") {
        session.status = poll.status;
        return {
          onboardingId: session.onboardingId,
          platform: "wechat",
          status: poll.status,
        };
      }
      if (poll.status === "expired") {
        onboardingById.delete(session.onboardingId);
        return {
          onboardingId: session.onboardingId,
          platform: "wechat",
          status: "expired",
        };
      }

      onboardingById.delete(session.onboardingId);
      const existing = await store.listRecords();
      const matched = existing.find(
        (item) =>
          item.platform === "wechat" &&
          ((session.targetChannelId !== undefined && item.channelId === session.targetChannelId) ||
            (poll.ilinkBotId !== undefined && item.botId === poll.ilinkBotId) ||
            (poll.ilinkUserId !== undefined && item.ownerUserId === poll.ilinkUserId)),
      );
      const channelId = matched?.channelId ?? `ch-wechat-${randomUUID().slice(0, 8)}`;
      const revisionId = randomUUID().slice(0, 12);
      const credentialRef = options.createCredentialRef(channelId, revisionId);
      await options.credentialStore.put({ ref: credentialRef, value: poll.botToken! });

      const oldCredentialRef = matched?.credentialRef;
      const at = now();
      const resolvedBaseUrl = poll.baseUrl ?? session.baseUrl;
      const saved: StoredChannelRecord = {
        channelId,
        platform: "wechat",
        label: matched?.label ?? "微信",
        enabled: true,
        credentialRef,
        baseUrl: resolvedBaseUrl,
        ...(poll.ilinkBotId === undefined
          ? matched?.botId === undefined
            ? {}
            : { botId: matched.botId }
          : { botId: poll.ilinkBotId }),
        ...(poll.ilinkUserId === undefined
          ? matched?.ownerUserId === undefined
            ? {}
            : { ownerUserId: matched.ownerUserId }
          : { ownerUserId: poll.ilinkUserId }),
        ...(matched?.ownerLabel !== undefined
          ? { ownerLabel: matched.ownerLabel }
          : poll.ilinkUserId !== undefined
            ? { ownerLabel: shortWechatOwnerLabel(poll.ilinkUserId) }
            : {}),
        dmPolicy: matched?.dmPolicy ?? "owner_only",
        allowedPeerIds: matched?.allowedPeerIds ?? [],
        allowGroups: false,
        ...(matched?.assistantId === undefined ? {} : { assistantId: matched.assistantId }),
        createdAt: matched?.createdAt ?? at,
        updatedAt: at,
        ...(matched?.lastActivityAt === undefined ? {} : { lastActivityAt: matched.lastActivityAt }),
      };

      await store.mutateRecords((records) => {
        const filtered = records.filter((item) => item.channelId !== channelId);
        return [...filtered, saved];
      });
      if (oldCredentialRef && oldCredentialRef !== credentialRef) {
        await options.credentialStore.delete(oldCredentialRef).catch(() => {});
      }

      await restartWorker(saved);
      return {
        onboardingId: session.onboardingId,
        platform: "wechat",
        status: "confirmed",
        channel: toView(saved),
      };
    },

    async cancelQrOnboarding(request: { readonly onboardingId: string }): Promise<void> {
      onboardingById.delete(request.onboardingId);
    },

    async connectTelegram(request: ConnectTelegramChannelRequest): Promise<ChannelAccountView> {
      assertNotClosed();
      const botToken = request.botToken.trim();
      if (botToken.length < 16 || !botToken.includes(":")) {
        throw new LocalChannelError(
          400,
          "invalid_configuration",
          "Please enter a valid Telegram Bot Token from @BotFather.",
        );
      }
      const baseUrl = normalizeTelegramBaseUrl(request.baseUrl);
      let profile;
      try {
        profile = await verifyTelegramBotToken({ baseUrl, botToken, fetchImpl });
      } catch (error) {
        if (error instanceof TelegramAuthInvalidError) {
          throw new LocalChannelError(400, "auth_invalid", error.message);
        }
        throw new LocalChannelError(
          502,
          "network_error",
          error instanceof Error ? error.message : "Could not verify Telegram Bot Token.",
        );
      }

      const existing = await store.listRecords();
      const matched = existing.find(
        (item) => item.platform === "telegram" && item.botId === profile.id,
      );
      const channelId = matched?.channelId ?? `ch-telegram-${randomUUID().slice(0, 8)}`;
      const revisionId = randomUUID().slice(0, 12);
      const credentialRef = options.createCredentialRef(channelId, revisionId);
      await options.credentialStore.put({ ref: credentialRef, value: botToken });

      const oldCredentialRef = matched?.credentialRef;
      const at = now();
      const label =
        request.label?.trim() ||
        matched?.label ||
        profile.firstName ||
        `@${profile.username}`;
      const saved: StoredChannelRecord = {
        channelId,
        platform: "telegram",
        label,
        enabled: true,
        credentialRef,
        baseUrl,
        botId: profile.id,
        botUsername: profile.username,
        ...(matched?.ownerUserId === undefined ? {} : { ownerUserId: matched.ownerUserId }),
        ...(matched?.ownerChatId === undefined ? {} : { ownerChatId: matched.ownerChatId }),
        ...(matched?.ownerLabel === undefined ? {} : { ownerLabel: matched.ownerLabel }),
        dmPolicy: matched?.dmPolicy ?? "owner_only",
        allowedPeerIds: matched?.allowedPeerIds ?? [],
        allowGroups: matched?.allowGroups ?? false,
        ...(request.assistantId !== undefined
          ? request.assistantId.trim().length > 0
            ? { assistantId: request.assistantId.trim() }
            : {}
          : matched?.assistantId === undefined
            ? {}
            : { assistantId: matched.assistantId }),
        createdAt: matched?.createdAt ?? at,
        updatedAt: at,
        ...(matched?.lastActivityAt === undefined ? {} : { lastActivityAt: matched.lastActivityAt }),
      };

      await store.mutateRecords((records) => {
        const filtered = records.filter((item) => item.channelId !== channelId);
        return [...filtered, saved];
      });
      if (oldCredentialRef && oldCredentialRef !== credentialRef) {
        await options.credentialStore.delete(oldCredentialRef).catch(() => {});
      }

      if (!saved.ownerUserId) {
        issueOwnerPairing(saved);
      }
      await restartWorker(saved);
      return toView(saved);
    },

    async connectChannel(request: ConnectChannelRequest): Promise<ChannelAccountView> {
      assertNotClosed();
      switch (request.platform) {
        case "feishu": {
          const appId = request.appId.trim();
          const appSecret = request.appSecret.trim();
          if (!appId || !appSecret) {
            throw new LocalChannelError(
              400,
              "invalid_configuration",
              "Enter both App ID and App Secret.",
            );
          }
          const domain = request.domain ?? "feishu";
          const baseUrl = resolveFeishuBaseUrl(domain, request.baseUrl);
          try {
            await fetchFeishuTenantAccessToken({ baseUrl, appId, appSecret, fetchImpl });
          } catch (error) {
            throw new LocalChannelError(
              error instanceof FeishuAuthInvalidError ? 400 : 502,
              error instanceof FeishuAuthInvalidError ? "auth_invalid" : "network_error",
              error instanceof Error ? error.message : "Could not verify Feishu/Lark credentials.",
            );
          }
          return await upsertPairChannelRecord({
            platform: "feishu",
            botId: appId,
            secret: appSecret,
            defaultLabel: domain === "lark" ? "Lark" : "飞书",
            domain,
            baseUrl,
            ...(request.label === undefined ? {} : { label: request.label }),
            ...(request.assistantId === undefined ? {} : { assistantId: request.assistantId }),
          });
        }
        case "wecom": {
          const botId = request.botId.trim();
          const secret = request.secret.trim();
          if (!botId || !secret) {
            throw new LocalChannelError(
              400,
              "invalid_configuration",
              "Enter both Bot ID and Secret.",
            );
          }
          const wsUrl = normalizeWecomWsUrl(request.wsUrl);
          try {
            await verifyWecomCredentials({
              wsUrl,
              botId,
              secret,
              ...(wsFactory === undefined ? {} : { wsFactory }),
            });
          } catch (error) {
            throw new LocalChannelError(
              error instanceof WecomAuthInvalidError ? 400 : 502,
              error instanceof WecomAuthInvalidError ? "auth_invalid" : "network_error",
              error instanceof Error ? error.message : "Could not verify WeCom Bot credentials.",
            );
          }
          return await upsertPairChannelRecord({
            platform: "wecom",
            botId,
            secret,
            defaultLabel: "企业微信",
            baseUrl: wsUrl,
            ...(request.label === undefined ? {} : { label: request.label }),
            ...(request.assistantId === undefined ? {} : { assistantId: request.assistantId }),
          });
        }
        case "dingtalk": {
          const clientId = request.clientId.trim();
          const clientSecret = request.clientSecret.trim();
          if (!clientId || !clientSecret) {
            throw new LocalChannelError(
              400,
              "invalid_configuration",
              "Enter both Client ID and Client Secret.",
            );
          }
          const baseUrl = normalizeDingTalkBaseUrl(request.baseUrl);
          try {
            await openDingTalkStreamConnection({
              baseUrl,
              clientId,
              clientSecret,
              fetchImpl,
            });
          } catch (error) {
            throw new LocalChannelError(
              error instanceof DingTalkAuthInvalidError ? 400 : 502,
              error instanceof DingTalkAuthInvalidError ? "auth_invalid" : "network_error",
              error instanceof Error ? error.message : "Could not verify DingTalk credentials.",
            );
          }
          return await upsertPairChannelRecord({
            platform: "dingtalk",
            botId: clientId,
            secret: clientSecret,
            defaultLabel: "钉钉",
            baseUrl,
            ...(request.label === undefined ? {} : { label: request.label }),
            ...(request.assistantId === undefined ? {} : { assistantId: request.assistantId }),
          });
        }
        case "qq": {
          const appId = request.appId.trim();
          const clientSecret = request.clientSecret.trim();
          if (!appId || !clientSecret) {
            throw new LocalChannelError(
              400,
              "invalid_configuration",
              "Enter both App ID and App Secret.",
            );
          }
          const authUrl = request.authUrl ?? DEFAULT_QQ_AUTH_URL;
          const apiBaseUrl = normalizeQqApiBaseUrl(request.apiBaseUrl);
          try {
            const { accessToken } = await fetchQqAccessToken({
              authUrl,
              appId,
              clientSecret,
              fetchImpl,
            });
            await fetchQqGatewayUrl({ apiBaseUrl, accessToken, fetchImpl });
          } catch (error) {
            throw new LocalChannelError(
              error instanceof QqAuthInvalidError ? 400 : 502,
              error instanceof QqAuthInvalidError ? "auth_invalid" : "network_error",
              error instanceof Error ? error.message : "Could not verify QQ Bot credentials.",
            );
          }
          return await upsertPairChannelRecord({
            platform: "qq",
            botId: appId,
            secret: clientSecret,
            defaultLabel: "QQ",
            baseUrl: apiBaseUrl,
            authUrl,
            ...(request.label === undefined ? {} : { label: request.label }),
            ...(request.assistantId === undefined ? {} : { assistantId: request.assistantId }),
          });
        }
      }
    },

    async refreshOwnerPairing(request: { readonly channelId: string }): Promise<ChannelAccountView> {
      assertNotClosed();
      const record = await store.getRecord(request.channelId);
      if (!record) {
        throw new LocalChannelError(404, "channel_not_found", "Channel not found.");
      }
      if (!record.ownerUserId) {
        issueOwnerPairing(record);
      }
      if (record.enabled) {
        startWorker(record);
      }
      return toView(record);
    },

    async waitOwnerPairing(
      request: { readonly channelId: string },
      signal?: AbortSignal,
    ): Promise<ChannelAccountView> {
      assertNotClosed();
      const current = await store.getRecord(request.channelId);
      if (!current) {
        throw new LocalChannelError(404, "channel_not_found", "Channel not found.");
      }
      if (current.ownerUserId !== undefined || signal?.aborted) {
        return toView(current);
      }
      const pairing = ownerPairingByChannel.get(request.channelId);
      const remainingMs = pairing ? pairing.expiresAt - now() : 0;
      if (remainingMs <= 0) {
        return toView(current);
      }
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          signal?.removeEventListener("abort", finish);
          const set = ownerPairingWaiters.get(request.channelId);
          if (set) {
            set.delete(finish);
            if (set.size === 0) ownerPairingWaiters.delete(request.channelId);
          }
          resolve();
        };
        let set = ownerPairingWaiters.get(request.channelId);
        if (!set) {
          set = new Set();
          ownerPairingWaiters.set(request.channelId, set);
        }
        set.add(finish);
        signal?.addEventListener("abort", finish, { once: true });
        const timer = setTimeout(finish, Math.min(remainingMs, OWNER_PAIRING_TTL_MS));
        timer.unref?.();
      });
      if (closed) {
        return toView(current);
      }
      const latest = await store.getRecord(request.channelId);
      if (!latest) {
        throw new LocalChannelError(404, "channel_not_found", "Channel not found.");
      }
      return toView(latest);
    },

    async updateChannel(request: UpdateChannelRequest): Promise<ChannelAccountView> {
      assertNotClosed();
      const existing = await store.getRecord(request.channelId);
      if (!existing) {
        throw new LocalChannelError(404, "channel_not_found", "Channel not found.");
      }
      const nextLabel =
        request.label !== undefined && request.label.trim().length > 0
          ? request.label.trim()
          : existing.label;
      const nextEnabled = request.enabled ?? existing.enabled;
      const nextDmPolicy = request.dmPolicy ?? existing.dmPolicy;
      const nextAllowedPeers =
        request.allowedPeerIds === undefined
          ? existing.allowedPeerIds
          : [...new Set(request.allowedPeerIds.map((v) => v.trim()).filter((v) => v.length > 0))];
      const nextAllowGroups =
        existing.platform === "wechat" ? false : (request.allowGroups ?? existing.allowGroups);
      const nextAssistantId =
        request.assistantId === undefined
          ? existing.assistantId
          : request.assistantId === null || request.assistantId.trim().length === 0
            ? undefined
            : request.assistantId.trim();

      const { assistantId: _ignoredAssistantId, ...existingWithoutAssistant } = existing;
      void _ignoredAssistantId;
      const updated: StoredChannelRecord = {
        ...existingWithoutAssistant,
        label: nextLabel,
        enabled: nextEnabled,
        dmPolicy: nextDmPolicy,
        allowedPeerIds: nextAllowedPeers,
        allowGroups: nextAllowGroups,
        ...(nextAssistantId === undefined ? {} : { assistantId: nextAssistantId }),
        updatedAt: now(),
      };

      await store.mutateRecords((records) =>
        records.map((item) => (item.channelId === updated.channelId ? updated : item)),
      );

      if (nextEnabled !== existing.enabled) {
        if (nextEnabled) {
          if (!updated.ownerUserId && updated.platform !== "wechat") {
            issueOwnerPairing(updated);
          }
          await restartWorker(updated);
        } else {
          await stopWorker(updated.channelId);
          const rt = runtimeByChannel.get(updated.channelId);
          if (rt) {
            rt.state = "paused";
            rt.errorCode = undefined;
            rt.errorMessage = undefined;
          }
        }
      }

      return toView(updated);
    },

    async sendProactiveMessage(request: {
      readonly channelId: string;
      readonly text: string;
    }): Promise<ChannelTestResult> {
      assertNotClosed();
      const text = request.text.trim();
      if (text.length === 0) {
        throw new LocalChannelError(400, "invalid_configuration", "Message text cannot be empty.");
      }
      return await deliverProactiveText(request.channelId, text);
    },

    async sendTestMessage(request: { readonly channelId: string }): Promise<ChannelTestResult> {
      assertNotClosed();
      return await deliverProactiveText(
        request.channelId,
        "你好，这是来自 Wanex 的测试消息，频道连接正常。",
        true,
      );
    },

    async listSchedulePushes(): Promise<readonly ScheduleChannelPushBinding[]> {
      assertNotClosed();
      return await store.listSchedulePushBindings();
    },

    async setSchedulePush(
      request: SetScheduleChannelPushRequest,
    ): Promise<ScheduleChannelPushBinding | null> {
      assertNotClosed();
      const scheduleId = request.scheduleId.trim();
      if (scheduleId.length === 0) {
        throw new LocalChannelError(400, "invalid_configuration", "Schedule ID is required.");
      }
      if (request.channelId === null) {
        return await store.setSchedulePushBinding(scheduleId, null, now());
      }
      const channelId = request.channelId.trim();
      const channel = await store.getRecord(channelId);
      if (!channel) {
        throw new LocalChannelError(404, "channel_not_found", "Selected channel was not found.");
      }
      return await store.setSchedulePushBinding(scheduleId, channelId, now());
    },

    async handleScheduleTurnTerminal(notice: ScheduleTurnTerminalNotice): Promise<void> {
      if (closed || inFlightScheduleTurns.has(notice.turnId)) return;
      const pushState = await store.readSchedulePushes();
      const bindings = Object.values(pushState.bindings);
      if (bindings.length === 0 || pushState.deliveredTurnIds.includes(notice.turnId)) {
        return;
      }

      const matched = await findMatchedScheduleBinding(bindings, notice);
      if (!matched) return;

      inFlightScheduleTurns.add(notice.turnId);
      try {
        const latestState = await store.readSchedulePushes();
        if (latestState.deliveredTurnIds.includes(notice.turnId)) return;
        const binding = latestState.bindings[matched.scheduleId];
        if (!binding) return;

        const record = await store.getRecord(binding.channelId);
        if (!record || !record.enabled || !record.ownerUserId) {
          await store.recordScheduleTurnDelivery({
            scheduleId: matched.scheduleId,
            turnId: notice.turnId,
            at: now(),
            status: "skipped",
            message: !record
              ? "Target channel was removed."
              : !record.enabled
                ? "Target channel is paused."
                : "Target channel owner is not bound yet.",
          });
          return;
        }

        const turn = options.storage.getSessionTurn
          ? await options.storage.getSessionTurn(notice.turnId).catch(() => null)
          : null;
        if (turn?.state === "cancelled") {
          await store.recordScheduleTurnDelivery({
            scheduleId: matched.scheduleId,
            turnId: notice.turnId,
            at: now(),
            status: "skipped",
            message: "Scheduled run was cancelled.",
          });
          return;
        }

        const replyText = await readScheduledTurnReply(notice.sessionId, notice.turnId);
        const title = matched.title?.trim();
        let messageText = "";
        if (replyText.length > 0) {
          messageText = title ? `【${title}】\n\n${replyText}` : replyText;
        } else if (
          turn?.state === "failed" ||
          turn?.state === "interrupted" ||
          turn?.state === "recovery_required"
        ) {
          const errText = extractTurnErrorText(turn.error);
          const heading = title ? `【${title}】` : "【定时任务】";
          messageText = errText
            ? `${heading}\n\n运行未能完成：${errText}`
            : `${heading}\n\n运行未能完成，请打开 Wanex 查看详情。`;
        } else {
          await store.recordScheduleTurnDelivery({
            scheduleId: matched.scheduleId,
            turnId: notice.turnId,
            at: now(),
            status: "skipped",
            message: "No assistant reply produced.",
          });
          return;
        }

        try {
          const delivered = await deliverProactiveText(binding.channelId, messageText);
          await store.recordScheduleTurnDelivery({
            scheduleId: matched.scheduleId,
            turnId: notice.turnId,
            at: now(),
            status: delivered.delivered ? "sent" : "skipped",
            message: delivered.message,
          });
        } catch (error) {
          await store.recordScheduleTurnDelivery({
            scheduleId: matched.scheduleId,
            turnId: notice.turnId,
            at: now(),
            status: "failed",
            message: error instanceof Error ? error.message : "Could not deliver scheduled message.",
          });
        }
      } finally {
        inFlightScheduleTurns.delete(notice.turnId);
      }
    },

    async disconnectChannel(request: { readonly channelId: string }): Promise<void> {
      assertNotClosed();
      const record = await store.getRecord(request.channelId);
      if (!record) return;
      await stopWorker(record.channelId);
      ownerPairingByChannel.delete(record.channelId);
      notifyOwnerPairingWaiters(record.channelId);
      runtimeByChannel.delete(record.channelId);
      feishuTokenCache.delete(record.channelId);
      dingtalkTokenCache.delete(record.channelId);
      qqTokenCache.delete(record.channelId);
      telegramCommandsSynced.delete(record.channelId);
      await store.mutateRecords((records) =>
        records.filter((item) => item.channelId !== record.channelId),
      );
      await store.deleteRoutesForChannel(record.channelId);
      await store.deleteSchedulePushesForChannel(record.channelId);
      await store.updateCursor(record.channelId, () => undefined);
      await options.credentialStore.delete(record.credentialRef).catch(() => {});
    },

    async stop(): Promise<void> {
      onboardingById.clear();
      const ids = [...runtimeByChannel.keys()];
      await Promise.all(ids.map((id) => stopWorker(id)));
    },

    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      onboardingById.clear();
      ownerPairingByChannel.clear();
      notifyOwnerPairingWaiters();
      feishuTokenCache.clear();
      dingtalkTokenCache.clear();
      qqTokenCache.clear();
      telegramCommandsSynced.clear();
      const ids = [...runtimeByChannel.keys()];
      await Promise.all(ids.map((id) => stopWorker(id)));
      runtimeByChannel.clear();
    },
  };
}

function extractTurnErrorText(error: unknown): string | undefined {
  if (typeof error === "string" && error.trim().length > 0) {
    return error.trim().slice(0, 200);
  }
  if (typeof error === "object" && error !== null && !Array.isArray(error)) {
    const rec = error as Record<string, unknown>;
    if (typeof rec.message === "string" && rec.message.trim().length > 0) {
      return rec.message.trim().slice(0, 200);
    }
    if (typeof rec.code === "string" && rec.code.trim().length > 0) {
      return rec.code.trim().slice(0, 200);
    }
  }
  return undefined;
}

function pruneExpiredOnboardings(
  map: Map<string, ActiveQrOnboarding>,
  currentTime: number,
): void {
  for (const [id, session] of map) {
    if (session.expiresAt <= currentTime) {
      map.delete(id);
    }
  }
}

function shortWechatOwnerLabel(ilinkUserId: string): string {
  const atIdx = ilinkUserId.indexOf("@");
  const core = atIdx > 0 ? ilinkUserId.slice(0, atIdx) : ilinkUserId;
  return shortIdLabel(core);
}

function shortIdLabel(raw: string): string {
  return raw.length > 14 ? `${raw.slice(0, 6)}…${raw.slice(-4)}` : raw;
}

function safeEqualText(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.byteLength !== bufB.byteLength) return false;
  return timingSafeEqual(bufA, bufB);
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
