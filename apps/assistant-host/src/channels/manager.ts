import { randomBytes, randomInt, randomUUID } from "node:crypto";
import type { SecretResolverPort, SecretStorePort } from "@wanex/runtime/secrets";
import {
  DEFAULT_DINGTALK_API_BASE_URL,
  DingTalkAuthInvalidError,
  fetchDingTalkAccessToken,
  normalizeDingTalkBaseUrl,
  openDingTalkStreamConnection,
} from "./adapters/dingtalk.js";
import {
  FeishuAuthInvalidError,
  fetchFeishuTenantAccessToken,
  resolveFeishuBaseUrl,
} from "./adapters/feishu.js";
import {
  DEFAULT_QQ_API_BASE_URL,
  DEFAULT_QQ_AUTH_URL,
  fetchQqAccessToken,
  fetchQqGatewayUrl,
  normalizeQqApiBaseUrl,
  QqAuthInvalidError,
} from "./adapters/qq.js";
import {
  DEFAULT_TELEGRAM_API_BASE_URL,
  normalizeTelegramBaseUrl,
  TelegramAuthInvalidError,
  verifyTelegramBotToken,
} from "./adapters/telegram.js";
import {
  normalizeWechatBaseUrl,
  pollWechatQrStatus,
  startWechatQrLogin,
} from "./adapters/wechat-ilink.js";
import {
  normalizeWecomWsUrl,
  verifyWecomCredentials,
  WecomAuthInvalidError,
  type WecomLiveHandle,
} from "./adapters/wecom.js";
import type { ChannelWebSocketFactory } from "./adapters/ws.js";
import {
  ChannelTurnBridge,
  type ChannelBridgeAudioPort,
  type ChannelBridgeShell,
} from "./bridge.js";
import {
  deliverProactiveText,
  findMatchedScheduleBinding,
  readScheduledTurnReply,
} from "./delivery.js";
import {
  LocalChannelError,
  type ChannelAccountView,
  type ChannelConnectionState,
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
  safeEqualText,
  shortIdLabel,
  type ActiveOwnerPairing,
  type ChannelRuntimeContext,
  type ChannelRuntimeState,
} from "./runtime-context.js";
import { runDingTalkLoop, runQqLoop } from "./runtime-dingtalk-qq.js";
import { runFeishuLoop, runWecomLoop } from "./runtime-feishu-wecom.js";
import { runTelegramLoop, runWechatLoop } from "./runtime-wechat-telegram.js";
import {
  LocalChannelStore,
  type ChannelStoragePort,
  type StoredChannelRecord,
} from "./store.js";
import {
  createDurableCredentialRetirement,
} from "../provider/credential-retirement.js";
import { ChannelTokenCache } from "./token-cache.js";

const QR_ONBOARDING_TTL_MS = 5 * 60 * 1_000;
const OWNER_PAIRING_TTL_MS = 10 * 60 * 1_000;
const OWNER_PAIRING_MAX_CODE_ATTEMPTS = 5;
const INITIAL_RETRY_MS = 1_500;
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

export function createLocalChannelManager(
  options: CreateLocalChannelManagerOptions,
): LocalChannelPort {
  const store = new LocalChannelStore(options.storage);
  const credentialRetirement = createDurableCredentialRetirement({
    configKey: "assistant.channels.credential_retirement.v1",
    recordKind: "wanex.assistant.channels.credential_retirement.v1",
    label: "channel",
    configuration: options.storage,
    credentialStore: options.credentialStore,
    ownsCredentialRef: (ref) => ref.length > 0,
    readLiveCredentialRefs: async () => {
      const records = await store.listRecords();
      return new Set(records.map((item) => item.credentialRef));
    },
  });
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
  const feishuTokenCache = new ChannelTokenCache(now, TOKEN_REFRESH_MARGIN_MS);
  const dingtalkTokenCache = new ChannelTokenCache(now, TOKEN_REFRESH_MARGIN_MS);
  const qqTokenCache = new ChannelTokenCache(now, TOKEN_REFRESH_MARGIN_MS);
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
    return await feishuTokenCache.getOrFetch(record.channelId, async () => {
      const baseUrl = resolveFeishuBaseUrl(record.domain, record.baseUrl);
      return await fetchFeishuTenantAccessToken({
        baseUrl,
        appId: creds.id,
        appSecret: creds.secret,
        fetchImpl,
        ...(signal === undefined ? {} : { signal }),
      });
    });
  }

  async function getDingTalkToken(
    record: StoredChannelRecord,
    creds: { readonly id: string; readonly secret: string },
    signal?: AbortSignal,
  ): Promise<string> {
    return await dingtalkTokenCache.getOrFetch(record.channelId, async () => {
      const fetched = await fetchDingTalkAccessToken({
        baseUrl: record.baseUrl ?? DEFAULT_DINGTALK_API_BASE_URL,
        clientId: creds.id,
        clientSecret: creds.secret,
        fetchImpl,
        ...(signal === undefined ? {} : { signal }),
      });
      return { token: fetched.accessToken, expireSeconds: fetched.expireInSeconds };
    });
  }

  async function getQqToken(
    record: StoredChannelRecord,
    creds: { readonly id: string; readonly secret: string },
    signal?: AbortSignal,
  ): Promise<string> {
    return await qqTokenCache.getOrFetch(record.channelId, async () => {
      const fetched = await fetchQqAccessToken({
        authUrl: record.authUrl ?? DEFAULT_QQ_AUTH_URL,
        appId: creds.id,
        clientSecret: creds.secret,
        fetchImpl,
        ...(signal === undefined ? {} : { signal }),
      });
      return { token: fetched.accessToken, expireSeconds: fetched.expiresInSeconds };
    });
  }

  const runtimeCtx: ChannelRuntimeContext = {
    store,
    storage: options.storage,
    bridge,
    fetchImpl,
    ...(wsFactory === undefined ? {} : { wsFactory }),
    now,
    initialRetryMs,
    telegramPollTimeoutSeconds,
    ...(options.wechatCdnBaseUrl === undefined
      ? {}
      : { wechatCdnBaseUrl: options.wechatCdnBaseUrl }),
    ...(options.wecomPingIntervalMs === undefined
      ? {}
      : { wecomPingIntervalMs: options.wecomPingIntervalMs }),
    ...(options.dingtalkOapiBaseUrl === undefined
      ? {}
      : { dingtalkOapiBaseUrl: options.dingtalkOapiBaseUrl }),
    ownerPairingByChannel,
    wecomLiveHandles,
    telegramCommandsSynced,
    qqTokenCache,
    isClosed: () => closed,
    runtimeFor,
    notifyOwnerPairingWaiters,
    resolveRawSecret,
    resolvePairSecret,
    getFeishuToken,
    getDingTalkToken,
    getQqToken,
    isPeerAuthorized,
    touchLastActivity,
    tryClaimOwnerByCode,
  };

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
        loop = runWechatLoop(runtimeCtx, record.channelId, rt, abort.signal);
        break;
      case "telegram":
        loop = runTelegramLoop(runtimeCtx, record.channelId, rt, abort.signal);
        break;
      case "feishu":
        loop = runFeishuLoop(runtimeCtx, record.channelId, rt, abort.signal);
        break;
      case "wecom":
        loop = runWecomLoop(runtimeCtx, record.channelId, rt, abort.signal);
        break;
      case "dingtalk":
        loop = runDingTalkLoop(runtimeCtx, record.channelId, rt, abort.signal);
        break;
      case "qq":
        loop = runQqLoop(runtimeCtx, record.channelId, rt, abort.signal);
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
      await credentialRetirement.retire(oldCredentialRef);
    }

    if (!saved.ownerUserId) {
      issueOwnerPairing(saved);
    }
    await restartWorker(saved);
    return toView(saved);
  }

  return {
    async restore() {
      assertNotClosed();
      await credentialRetirement.reconcile().catch(() => {});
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
        await credentialRetirement.retire(oldCredentialRef);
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
        await credentialRetirement.retire(oldCredentialRef);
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
      return await deliverProactiveText(runtimeCtx, request.channelId, text);
    },

    async sendTestMessage(request: { readonly channelId: string }): Promise<ChannelTestResult> {
      assertNotClosed();
      return await deliverProactiveText(
        runtimeCtx,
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

      const matched = await findMatchedScheduleBinding(runtimeCtx, bindings, notice);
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

        const replyText = await readScheduledTurnReply(runtimeCtx, notice.sessionId, notice.turnId);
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
          const delivered = await deliverProactiveText(runtimeCtx, binding.channelId, messageText);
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
      await credentialRetirement.retire(record.credentialRef);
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
