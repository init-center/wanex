export type ChannelPlatform =
  | "wechat"
  | "wecom"
  | "feishu"
  | "dingtalk"
  | "qq"
  | "telegram";

export type FeishuDomain = "feishu" | "lark";

export type ChannelConnectionState =
  | "online"
  | "connecting"
  | "reconnecting"
  | "pairing_owner"
  | "paused"
  | "error";

export type ChannelDmPolicy = "owner_only" | "allowlist";

export type ChannelErrorCode =
  | "session_expired"
  | "auth_invalid"
  | "conflict"
  | "network_error"
  | "rate_limited"
  | "invalid_configuration"
  | "owner_not_bound"
  | "context_required"
  | "channel_not_found"
  | "onboarding_not_found"
  | "unknown";

export interface ChannelOwnerPairingView {
  readonly pairUrl?: string;
  readonly pairCode: string;
  readonly expiresAt: number;
}

/**
 * Secret-free read model projected to the local settings surface.
 * Bot tokens and credentials never leave the host keychain boundary.
 */
export interface ChannelAccountView {
  readonly channelId: string;
  readonly platform: ChannelPlatform;
  readonly label: string;
  readonly enabled: boolean;
  readonly state: ChannelConnectionState;
  readonly botUsername?: string;
  readonly domain?: FeishuDomain;
  readonly ownerBound: boolean;
  readonly ownerLabel?: string;
  readonly dmPolicy: ChannelDmPolicy;
  readonly allowedPeerIds: readonly string[];
  readonly allowGroups: boolean;
  readonly assistantId?: string;
  readonly supportsProactivePush: boolean;
  readonly errorCode?: ChannelErrorCode;
  readonly errorMessage?: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly lastActivityAt?: number;
  readonly ownerPairing?: ChannelOwnerPairingView;
}

export interface ChannelQrStartRequest {
  readonly platform: "wechat";
  /** Optional existing channel ID when re-authorizing an expired WeChat connection. */
  readonly channelId?: string;
  readonly baseUrl?: string;
}

export interface ChannelQrStartResult {
  readonly onboardingId: string;
  readonly platform: "wechat";
  readonly qrText?: string;
  readonly qrImageUrl?: string;
  readonly expiresAt: number;
  readonly status: "wait";
}

export interface ChannelQrStatusResult {
  readonly onboardingId: string;
  readonly platform: "wechat";
  readonly status: "wait" | "scanned" | "confirmed" | "expired" | "failed";
  readonly channel?: ChannelAccountView;
  readonly message?: string;
}

export interface ConnectTelegramChannelRequest {
  readonly botToken: string;
  readonly label?: string;
  readonly assistantId?: string;
  readonly baseUrl?: string;
}

export type ConnectChannelRequest =
  | {
      readonly platform: "feishu";
      readonly appId: string;
      readonly appSecret: string;
      readonly domain?: FeishuDomain;
      readonly label?: string;
      readonly assistantId?: string;
      readonly baseUrl?: string;
    }
  | {
      readonly platform: "wecom";
      readonly botId: string;
      readonly secret: string;
      readonly label?: string;
      readonly assistantId?: string;
      readonly wsUrl?: string;
    }
  | {
      readonly platform: "dingtalk";
      readonly clientId: string;
      readonly clientSecret: string;
      readonly label?: string;
      readonly assistantId?: string;
      readonly baseUrl?: string;
    }
  | {
      readonly platform: "qq";
      readonly appId: string;
      readonly clientSecret: string;
      readonly label?: string;
      readonly assistantId?: string;
      readonly authUrl?: string;
      readonly apiBaseUrl?: string;
    };

export interface UpdateChannelRequest {
  readonly channelId: string;
  readonly label?: string;
  readonly enabled?: boolean;
  readonly dmPolicy?: ChannelDmPolicy;
  readonly allowedPeerIds?: readonly string[];
  readonly allowGroups?: boolean;
  /** Omit to leave unchanged; null clears the bound assistant and falls back to global default. */
  readonly assistantId?: string | null;
}

export interface ChannelTestResult {
  readonly ok: true;
  readonly delivered: boolean;
  readonly message: string;
}

export interface ScheduleChannelPushDeliveryRecord {
  readonly turnId: string;
  readonly at: number;
  readonly status: "sent" | "failed" | "skipped";
  readonly message?: string;
}

export interface ScheduleChannelPushBinding {
  readonly scheduleId: string;
  readonly channelId: string;
  readonly updatedAt: number;
  readonly lastDelivery?: ScheduleChannelPushDeliveryRecord;
}

export interface SetScheduleChannelPushRequest {
  readonly scheduleId: string;
  readonly channelId: string | null;
}

export interface ScheduleTurnTerminalNotice {
  readonly sessionId: string;
  readonly turnId: string;
  readonly jobId: string;
}

export interface LocalChannelPort {
  restore(): Promise<readonly ChannelAccountView[]>;
  listChannels(): Promise<readonly ChannelAccountView[]>;
  startQrOnboarding(request: ChannelQrStartRequest): Promise<ChannelQrStartResult>;
  pollQrOnboarding(request: { readonly onboardingId: string }): Promise<ChannelQrStatusResult>;
  cancelQrOnboarding(request: { readonly onboardingId: string }): Promise<void>;
  connectTelegram(request: ConnectTelegramChannelRequest): Promise<ChannelAccountView>;
  connectChannel(request: ConnectChannelRequest): Promise<ChannelAccountView>;
  refreshOwnerPairing(request: { readonly channelId: string }): Promise<ChannelAccountView>;
  waitOwnerPairing(
    request: { readonly channelId: string },
    signal?: AbortSignal,
  ): Promise<ChannelAccountView>;
  updateChannel(request: UpdateChannelRequest): Promise<ChannelAccountView>;
  sendProactiveMessage(request: {
    readonly channelId: string;
    readonly text: string;
  }): Promise<ChannelTestResult>;
  sendTestMessage(request: { readonly channelId: string }): Promise<ChannelTestResult>;
  listSchedulePushes(): Promise<readonly ScheduleChannelPushBinding[]>;
  setSchedulePush(
    request: SetScheduleChannelPushRequest,
  ): Promise<ScheduleChannelPushBinding | null>;
  handleScheduleTurnTerminal(notice: ScheduleTurnTerminalNotice): Promise<void>;
  disconnectChannel(request: { readonly channelId: string }): Promise<void>;
  stop(): Promise<void>;
  close(): Promise<void>;
}

export class LocalChannelError extends Error {
  readonly statusCode: number;
  readonly code: ChannelErrorCode;

  constructor(statusCode: number, code: ChannelErrorCode, message: string) {
    super(message);
    this.name = "LocalChannelError";
    this.statusCode = statusCode;
    this.code = code;
  }
}
