import type {
  ChannelAccountView,
  ChannelPlatform,
  FeishuDomain,
} from "../../client/contracts.js";

export const AVAILABLE_PLATFORMS: readonly ChannelPlatform[] = [
  "wechat",
  "wecom",
  "feishu",
  "dingtalk",
  "qq",
  "telegram",
];

export const BOTFATHER_URL = "https://t.me/BotFather";
export const FEISHU_CONSOLE_URL = "https://open.feishu.cn/app";
export const LARK_CONSOLE_URL = "https://open.larksuite.com/app";
export const WECOM_CONSOLE_URL = "https://work.weixin.qq.com/wework_admin/frame#apps";
export const DINGTALK_CONSOLE_URL = "https://open-dev.dingtalk.com";
export const QQ_BOT_QR_URL = "https://q.qq.com/qqbot/openclaw/login.html";

export const WECHAT_POLL_INTERVAL_MS = 1_800;
export const DEFAULT_ASSISTANT_VALUE = "__global_default__";

export type GuidedPlatform = Exclude<ChannelPlatform, "wechat">;

export interface GuidedPlatformSpec {
  readonly portalUrl: string;
  readonly portalAction: string;
  readonly guideTitle: string;
  readonly guideHint: string;
  readonly primaryLabel: string;
  readonly primaryPlaceholder: string;
  readonly primarySecret: boolean;
  readonly secretLabel: string | undefined;
  readonly secretPlaceholder: string | undefined;
}

export function formatPairCode(code: string): string {
  return code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
}

export function channelPlatformLabel(
  platform: ChannelPlatform,
  t: (key: string) => string,
): string {
  switch (platform) {
    case "wechat":
      return t("channelPlatformWechat");
    case "wecom":
      return t("channelPlatformWecom");
    case "feishu":
      return t("channelPlatformFeishu");
    case "dingtalk":
      return t("channelPlatformDingtalk");
    case "qq":
      return t("channelPlatformQq");
    case "telegram":
      return t("channelPlatformTelegram");
  }
}

export function channelStatusLabel(
  channel: ChannelAccountView,
  t: (key: string) => string,
): string {
  switch (channel.state) {
    case "online":
      return t("channelStateOnline");
    case "connecting":
      return t("channelStateConnecting");
    case "reconnecting":
      return t("channelStateReconnecting");
    case "pairing_owner":
      return t("channelStatePairingOwner");
    case "paused":
      return t("channelStatePaused");
    case "error":
      return channel.errorCode === "session_expired" || channel.errorCode === "auth_invalid"
        ? t("channelStateReauth")
        : t("channelStateError");
  }
}

export function guidedPlatformSpec(
  platform: GuidedPlatform,
  feishuDomain: FeishuDomain,
  t: (key: string) => string,
): GuidedPlatformSpec {
  switch (platform) {
    case "telegram":
      return {
        portalUrl: BOTFATHER_URL,
        portalAction: t("channelOpenBotFather"),
        guideTitle: t("channelTelegramStep1Title"),
        guideHint: t("channelTelegramStep1Hint"),
        primaryLabel: t("channelTelegramTokenLabel"),
        primaryPlaceholder: "123456789:AAH...",
        primarySecret: true,
        secretLabel: undefined,
        secretPlaceholder: undefined,
      };
    case "feishu":
      return {
        portalUrl: feishuDomain === "lark" ? LARK_CONSOLE_URL : FEISHU_CONSOLE_URL,
        portalAction:
          feishuDomain === "lark" ? t("channelOpenLarkConsole") : t("channelOpenFeishuConsole"),
        guideTitle: t("channelFeishuStep1Title"),
        guideHint: t("channelFeishuStep1Hint"),
        primaryLabel: "App ID",
        primaryPlaceholder: "cli_...",
        primarySecret: false,
        secretLabel: "App Secret",
        secretPlaceholder: t("channelSecretPlaceholder"),
      };
    case "wecom":
      return {
        portalUrl: WECOM_CONSOLE_URL,
        portalAction: t("channelOpenWecomConsole"),
        guideTitle: t("channelWecomStep1Title"),
        guideHint: t("channelWecomStep1Hint"),
        primaryLabel: "Bot ID",
        primaryPlaceholder: "aib_...",
        primarySecret: false,
        secretLabel: "Secret",
        secretPlaceholder: t("channelSecretPlaceholder"),
      };
    case "dingtalk":
      return {
        portalUrl: DINGTALK_CONSOLE_URL,
        portalAction: t("channelOpenDingtalkConsole"),
        guideTitle: t("channelDingtalkStep1Title"),
        guideHint: t("channelDingtalkStep1Hint"),
        primaryLabel: "Client ID",
        primaryPlaceholder: "ding...",
        primarySecret: false,
        secretLabel: "Client Secret",
        secretPlaceholder: t("channelSecretPlaceholder"),
      };
    case "qq":
      return {
        portalUrl: QQ_BOT_QR_URL,
        portalAction: t("channelOpenQqPortal"),
        guideTitle: t("channelQqStep1Title"),
        guideHint: t("channelQqStep1Hint"),
        primaryLabel: "App ID",
        primaryPlaceholder: "102...",
        primarySecret: false,
        secretLabel: "App Secret",
        secretPlaceholder: t("channelSecretPlaceholder"),
      };
  }
}
