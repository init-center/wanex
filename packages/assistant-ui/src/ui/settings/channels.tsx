import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { AssistantProfile } from "@wanex/assistant/assistants";
import type { Snapshot } from "../../application/model.js";
import type {
  ChannelAccountView,
  ChannelDmPolicy,
  ChannelPlatform,
  ChannelQrStartResult,
  ChannelSettingsClient,
  ChannelTestResult,
  FeishuDomain,
} from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import {
  Check,
  CheckCircle2,
  Copy,
  Ellipsis,
  ExternalLink,
  LoaderCircle,
  Maximize2,
  RefreshCw,
} from "../icons/index.js";
import { EditorDialog } from "../primitives/editor-dialog.js";
import { MagicTreeQr, type MagicTreeQrLabels } from "../primitives/magic-tree-qr.js";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "../primitives/menu.js";
import { Segmented } from "../primitives/segmented.js";
import { Select } from "../primitives/select.js";
import buttons from "../primitives/styles.module.css";
import { Switch } from "../primitives/switch.js";
import { StatusToast } from "../primitives/toast.js";
import type { DispatchActionResult } from "../shared/action.js";
import sharedStyles from "../shared/styles.module.css";
import { ChannelMark } from "./channel-mark.js";
import { SettingsConfirmation } from "./confirmation.js";
import { SettingsHeading } from "./heading.js";
import styles from "./channels.module.css";
import settings from "./styles.module.css";

const AVAILABLE_PLATFORMS: readonly ChannelPlatform[] = [
  "wechat",
  "wecom",
  "feishu",
  "dingtalk",
  "qq",
  "telegram",
];
const BOTFATHER_URL = "https://t.me/BotFather";
const FEISHU_CONSOLE_URL = "https://open.feishu.cn/app";
const LARK_CONSOLE_URL = "https://open.larksuite.com/app";
const WECOM_CONSOLE_URL = "https://work.weixin.qq.com/wework_admin/frame#apps";
const DINGTALK_CONSOLE_URL = "https://open-dev.dingtalk.com";
const QQ_BOT_QR_URL = "https://q.qq.com/qqbot/openclaw/login.html";

const WECHAT_POLL_INTERVAL_MS = 1_800;
const DEFAULT_ASSISTANT_VALUE = "__global_default__";

type GuidedPlatform = Exclude<ChannelPlatform, "wechat">;

function formatPairCode(code: string): string {
  return code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
}

export function ChannelsSection({
  channels: channelClient,
  snapshot,
  dispatch,
  openExternalUrl,
}: {
  readonly channels?: ChannelSettingsClient;
  readonly snapshot: Snapshot;
  readonly dispatch?: DispatchActionResult;
  readonly openExternalUrl?: (url: string) => Promise<void>;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  const { t: controlsT } = useAppTranslation("controls");
  const [items, setItems] = useState<readonly ChannelAccountView[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string>();
  const [toast, setToast] = useState<string>();
  const [busyId, setBusyId] = useState<string>();

  // WeChat native QR onboarding dialog state.
  const [wechatDialog, setWechatDialog] = useState<{ readonly reauthChannelId?: string }>();
  const [wechatQr, setWechatQr] = useState<ChannelQrStartResult>();
  const [wechatStatus, setWechatStatus] = useState<
    "loading" | "wait" | "scanned" | "confirmed" | "expired" | "failed"
  >("loading");
  const [wechatError, setWechatError] = useState<string>();
  const wechatOnboardingRef = useRef<string | undefined>(undefined);

  // Unified guided 2-step dialog for Telegram / Feishu / WeCom / DingTalk / QQ.
  const [guidedDialog, setGuidedDialog] = useState<
    | { readonly step: "credentials"; readonly platform: GuidedPlatform }
    | { readonly step: "pair"; readonly channel: ChannelAccountView }
  >();
  const [feishuDomain, setFeishuDomain] = useState<FeishuDomain>("feishu");
  const [credPrimary, setCredPrimary] = useState("");
  const [credSecret, setCredSecret] = useState("");
  const [guidedSubmitting, setGuidedSubmitting] = useState(false);
  const [guidedError, setGuidedError] = useState<string>();
  const [copiedCode, setCopiedCode] = useState(false);
  const [zoomQr, setZoomQr] = useState<{ readonly title: string; readonly text: string }>();

  const qrLabels = useMemo<MagicTreeQrLabels>(
    () => ({
      showTree: t("channelQrShowTree"),
      showFlat: t("channelQrShowFlat"),
      useClassic: t("channelQrUseClassic"),
      useTree: t("channelQrUseTree"),
    }),
    [t],
  );

  // Edit settings dialog state.
  const [editing, setEditing] = useState<ChannelAccountView>();
  const [editLabel, setEditLabel] = useState("");
  const [editAssistantId, setEditAssistantId] = useState(DEFAULT_ASSISTANT_VALUE);
  const [editDmPolicy, setEditDmPolicy] = useState<ChannelDmPolicy>("owner_only");
  const [editAllowedPeers, setEditAllowedPeers] = useState("");
  const [editAllowGroups, setEditAllowGroups] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string>();
  const [testPending, setTestPending] = useState(false);
  const [testFeedback, setTestFeedback] = useState<ChannelTestResult>();

  // Disconnect confirmation state.
  const [disconnecting, setDisconnecting] = useState<ChannelAccountView>();
  const [disconnectBusy, setDisconnectBusy] = useState(false);
  const [disconnectError, setDisconnectError] = useState<string>();
  const disconnectBusyRef = useRef(false);
  const sectionRef = useRef<HTMLElement>(null);
  const disconnectReturnFocus = useRef<HTMLElement | null>(null);

  // Assistants list for default assistant picker.
  const [assistants, setAssistants] = useState<readonly AssistantProfile[]>([]);
  const assistantsLoaded = useRef(false);
  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;

  const assistantsAvailable = snapshot.team?.availability?.state === "ready";
  useEffect(() => {
    if (!assistantsAvailable || assistantsLoaded.current || !dispatchRef.current) return;
    let active = true;
    void Promise.resolve(dispatchRef.current({ type: "list-assistants" }))
      .then((result) => {
        if (!active || !result?.ok) return;
        assistantsLoaded.current = true;
        const output = result.output;
        if (
          output &&
          typeof output === "object" &&
          "assistants" in output &&
          Array.isArray(output.assistants)
        ) {
          setAssistants(output.assistants as readonly AssistantProfile[]);
        } else if (
          output &&
          typeof output === "object" &&
          "result" in output &&
          output.result &&
          typeof output.result === "object" &&
          "assistants" in output.result &&
          Array.isArray(output.result.assistants)
        ) {
          setAssistants(output.result.assistants as readonly AssistantProfile[]);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [assistantsAvailable]);

  const assistantNames = useMemo(
    () => new Map(assistants.map((item) => [item.id, item.name] as const)),
    [assistants],
  );

  const reload = useCallback(async () => {
    if (!channelClient) return;
    try {
      const next = await channelClient.listChannels();
      setItems(next);
      setLoadError(undefined);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : t("channelsLoadFailed"));
    } finally {
      setLoading(false);
    }
  }, [channelClient, t]);

  useEffect(() => {
    if (!channelClient) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void reload();
  }, [channelClient, reload]);

  const showToast = useCallback((message: string) => {
    setToast(message);
  }, []);

  const openExternal = useCallback(
    (url: string) => {
      if (openExternalUrl) {
        void openExternalUrl(url).catch(() => {});
      } else if (typeof window !== "undefined") {
        window.open(url, "_blank", "noopener,noreferrer");
      }
    },
    [openExternalUrl],
  );

  const beginWechatQr = useCallback(
    async (reauthChannelId?: string) => {
      if (!channelClient) return;
      if (wechatOnboardingRef.current) {
        const previousId = wechatOnboardingRef.current;
        wechatOnboardingRef.current = undefined;
        void channelClient.cancelQrOnboarding({ onboardingId: previousId }).catch(() => {});
      }
      setWechatStatus("loading");
      setWechatError(undefined);
      setWechatQr(undefined);
      try {
        const started = await channelClient.startQrOnboarding({
          platform: "wechat",
          ...(reauthChannelId === undefined ? {} : { channelId: reauthChannelId }),
        });
        wechatOnboardingRef.current = started.onboardingId;
        setWechatQr(started);
        setWechatStatus("wait");
      } catch (error) {
        setWechatStatus("failed");
        setWechatError(error instanceof Error ? error.message : t("channelQrFailed"));
      }
    },
    [channelClient, t],
  );

  const closeWechatDialog = useCallback(() => {
    const activeId = wechatOnboardingRef.current;
    wechatOnboardingRef.current = undefined;
    if (activeId && channelClient) {
      void channelClient.cancelQrOnboarding({ onboardingId: activeId }).catch(() => {});
    }
    setWechatDialog(undefined);
    setWechatQr(undefined);
    setWechatError(undefined);
  }, [channelClient]);

  // Poll WeChat native QR onboarding status while waiting or scanned.
  useEffect(() => {
    if (
      !wechatDialog ||
      !channelClient ||
      !wechatQr ||
      (wechatStatus !== "wait" && wechatStatus !== "scanned")
    ) {
      return;
    }
    let active = true;
    let inFlight = false;
    const poll = async () => {
      if (!active || inFlight) return;
      inFlight = true;
      try {
        const res = await channelClient.pollQrOnboarding({ onboardingId: wechatQr.onboardingId });
        if (!active) return;
        if (res.status === "wait" || res.status === "scanned") {
          setWechatStatus(res.status);
          return;
        }
        wechatOnboardingRef.current = undefined;
        if (res.status === "confirmed") {
          setWechatStatus("confirmed");
          await reload();
          showToast(t("channelConnectedToast", { name: t("channelPlatformWechat") }));
          return;
        }
        if (res.status === "expired") {
          setWechatStatus("expired");
          return;
        }
        setWechatStatus("failed");
        setWechatError(res.message ?? t("channelQrFailed"));
      } catch (error) {
        if (!active) return;
        setWechatStatus("failed");
        setWechatError(error instanceof Error ? error.message : t("channelQrFailed"));
      } finally {
        inFlight = false;
      }
    };
    const timer = setInterval(() => {
      void poll();
    }, WECHAT_POLL_INTERVAL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [wechatDialog, wechatQr, wechatStatus, channelClient, reload, showToast, t]);

  const pairingChannelId =
    guidedDialog?.step === "pair" && !guidedDialog.channel.ownerBound
      ? guidedDialog.channel.channelId
      : undefined;
  const pairingExpiresAt =
    guidedDialog?.step === "pair" && !guidedDialog.channel.ownerBound
      ? guidedDialog.channel.ownerPairing?.expiresAt
      : undefined;

  // Wait for owner binding event while Step 2 pairing dialog is open (zero polling).
  useEffect(() => {
    if (!channelClient?.waitOwnerPairing || !pairingChannelId) {
      return;
    }
    let active = true;
    const controller = new AbortController();
    void channelClient
      .waitOwnerPairing({ channelId: pairingChannelId }, { signal: controller.signal })
      .then((updated) => {
        if (!active || controller.signal.aborted) return;
        setItems((prev) => {
          const exists = prev.some((item) => item.channelId === updated.channelId);
          return exists
            ? prev.map((item) => (item.channelId === updated.channelId ? updated : item))
            : [...prev, updated];
        });
        setGuidedDialog((prev) =>
          prev?.step === "pair" && prev.channel.channelId === updated.channelId
            ? { step: "pair", channel: updated }
            : prev,
        );
        if (updated.ownerBound) {
          showToast(t("channelBoundToast"));
        }
      })
      .catch(() => {
        // Dialog closed, channel disconnected, or wait aborted.
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [channelClient, pairingChannelId, pairingExpiresAt, showToast, t]);

  const openWechatConnect = (reauthChannelId?: string) => {
    setWechatDialog(reauthChannelId === undefined ? {} : { reauthChannelId });
    void beginWechatQr(reauthChannelId);
  };

  const openGuidedConnect = (platform: GuidedPlatform) => {
    setFeishuDomain("feishu");
    setCredPrimary("");
    setCredSecret("");
    setGuidedError(undefined);
    setGuidedSubmitting(false);
    setCopiedCode(false);
    setGuidedDialog({ step: "credentials", platform });
  };

  const openOwnerPairDialog = async (channel: ChannelAccountView) => {
    if (!channelClient) return;
    setGuidedError(undefined);
    setCopiedCode(false);
    try {
      const refreshed = await channelClient.refreshOwnerPairing({ channelId: channel.channelId });
      setItems((prev) =>
        prev.map((item) => (item.channelId === refreshed.channelId ? refreshed : item)),
      );
      setGuidedDialog({ step: "pair", channel: refreshed });
    } catch (error) {
      showToast(error instanceof Error ? error.message : t("channelSaveFailed"));
    }
  };

  const handleGuidedSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!channelClient || guidedSubmitting || guidedDialog?.step !== "credentials") return;
    const primary = credPrimary.trim();
    const secret = credSecret.trim();
    const platform = guidedDialog.platform;
    if (platform === "telegram") {
      if (primary.length === 0) {
        setGuidedError(t("channelTelegramTokenRequired"));
        return;
      }
    } else if (primary.length === 0 || secret.length === 0) {
      setGuidedError(t("channelCredentialsRequired"));
      return;
    }

    setGuidedSubmitting(true);
    setGuidedError(undefined);
    try {
      let connected: ChannelAccountView;
      if (platform === "telegram") {
        connected = await channelClient.connectTelegram({ botToken: primary });
      } else if (platform === "feishu") {
        connected = await channelClient.connectChannel({
          platform: "feishu",
          appId: primary,
          appSecret: secret,
          domain: feishuDomain,
        });
      } else if (platform === "wecom") {
        connected = await channelClient.connectChannel({
          platform: "wecom",
          botId: primary,
          secret,
        });
      } else if (platform === "dingtalk") {
        connected = await channelClient.connectChannel({
          platform: "dingtalk",
          clientId: primary,
          clientSecret: secret,
        });
      } else {
        connected = await channelClient.connectChannel({
          platform: "qq",
          appId: primary,
          clientSecret: secret,
        });
      }
      await reload();
      if (connected.ownerBound) {
        setGuidedDialog(undefined);
        showToast(t("channelConnectedToast", { name: connected.label }));
      } else {
        setGuidedDialog({ step: "pair", channel: connected });
      }
    } catch (error) {
      setGuidedError(error instanceof Error ? error.message : t("channelCredentialsInvalid"));
    } finally {
      setGuidedSubmitting(false);
    }
  };

  const handleRefreshOwnerPair = async () => {
    if (!channelClient || guidedDialog?.step !== "pair") return;
    setGuidedError(undefined);
    try {
      const refreshed = await channelClient.refreshOwnerPairing({
        channelId: guidedDialog.channel.channelId,
      });
      setGuidedDialog({ step: "pair", channel: refreshed });
      setItems((prev) =>
        prev.map((item) => (item.channelId === refreshed.channelId ? refreshed : item)),
      );
    } catch (error) {
      setGuidedError(error instanceof Error ? error.message : t("channelQrFailed"));
    }
  };

  const copyPairCode = (code: string) => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1_800);
    }).catch(() => {});
  };

  const openEditDialog = (channel: ChannelAccountView) => {
    setEditing(channel);
    setEditLabel(channel.label);
    setEditAssistantId(channel.assistantId ?? DEFAULT_ASSISTANT_VALUE);
    setEditDmPolicy(channel.dmPolicy);
    setEditAllowedPeers(channel.allowedPeerIds.join("\n"));
    setEditAllowGroups(channel.allowGroups);
    setEditError(undefined);
    setTestFeedback(undefined);
  };

  const handleEditSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!channelClient || !editing || editSaving) return;
    setEditSaving(true);
    setEditError(undefined);
    try {
      const allowedPeerIds = editAllowedPeers
        .split(/[\n,]+/)
        .map((v) => v.trim())
        .filter((v) => v.length > 0);
      const updated = await channelClient.updateChannel({
        channelId: editing.channelId,
        label: editLabel.trim() || editing.label,
        dmPolicy: editDmPolicy,
        allowedPeerIds,
        allowGroups: editAllowGroups,
        assistantId: editAssistantId === DEFAULT_ASSISTANT_VALUE ? null : editAssistantId,
      });
      setItems((prev) =>
        prev.map((item) => (item.channelId === updated.channelId ? updated : item)),
      );
      setEditing(undefined);
      showToast(t("channelSavedToast"));
    } catch (error) {
      setEditError(error instanceof Error ? error.message : t("channelSaveFailed"));
    } finally {
      setEditSaving(false);
    }
  };

  const handleToggleEnabled = async (channel: ChannelAccountView, enabled: boolean) => {
    if (!channelClient || busyId !== undefined) return;
    setBusyId(channel.channelId);
    try {
      const updated = await channelClient.updateChannel({
        channelId: channel.channelId,
        enabled,
      });
      setItems((prev) =>
        prev.map((item) => (item.channelId === updated.channelId ? updated : item)),
      );
    } catch (error) {
      showToast(error instanceof Error ? error.message : t("channelSaveFailed"));
    } finally {
      setBusyId(undefined);
    }
  };

  const handleSendTest = async (channel: ChannelAccountView, inDialog = false) => {
    if (!channelClient || testPending) return;
    setTestPending(true);
    if (inDialog) {
      setEditError(undefined);
      setTestFeedback(undefined);
    }
    try {
      const result = await channelClient.sendTestMessage({ channelId: channel.channelId });
      if (inDialog) {
        setTestFeedback(result);
      } else {
        showToast(result.message);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : t("channelTestFailed");
      if (inDialog) {
        setEditError(message);
      } else {
        showToast(message);
      }
    } finally {
      setTestPending(false);
    }
  };

  const confirmDisconnect = async () => {
    if (!channelClient || !disconnecting || disconnectBusyRef.current) return;
    disconnectBusyRef.current = true;
    setDisconnectBusy(true);
    setDisconnectError(undefined);
    try {
      await channelClient.disconnectChannel({ channelId: disconnecting.channelId });
      setItems((prev) => prev.filter((item) => item.channelId !== disconnecting.channelId));
      const label = disconnecting.label;
      setDisconnecting(undefined);
      showToast(t("channelDisconnectedToast", { name: label }));
    } catch (error) {
      setDisconnectError(error instanceof Error ? error.message : t("channelDisconnectFailed"));
    } finally {
      disconnectBusyRef.current = false;
      setDisconnectBusy(false);
    }
  };

  const platformLabel = (platform: ChannelPlatform): string => {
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
  };

  const statusLabel = (channel: ChannelAccountView): string => {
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
  };

  const channelMeta = (channel: ChannelAccountView): string => {
    const parts: string[] = [];
    if (channel.platform === "telegram" && channel.botUsername) {
      parts.push(`@${channel.botUsername}`);
    } else if (channel.platform === "feishu" && channel.domain === "lark") {
      parts.push("Lark");
    }
    if (channel.ownerBound) {
      parts.push(
        channel.ownerLabel
          ? t("channelOwnerLabel", { owner: channel.ownerLabel })
          : t("channelOwnerBound"),
      );
    } else {
      parts.push(t("channelOwnerPending"));
    }
    if (channel.assistantId) {
      const assistantName = assistantNames.get(channel.assistantId);
      if (assistantName) parts.push(assistantName);
    }
    return parts.join(" · ");
  };

  const assistantOptions = useMemo(
    () => [
      { value: DEFAULT_ASSISTANT_VALUE, label: t("channelDefaultAssistantGlobal") },
      ...assistants
        .filter((item) => !item.archived)
        .map((item) => ({ value: item.id, label: item.name })),
    ],
    [assistants, t],
  );

  const guidedSpec = (platform: GuidedPlatform) => {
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
  };

  const guidedPlatformForTitle: ChannelPlatform | undefined =
    guidedDialog?.step === "credentials"
      ? guidedDialog.platform
      : guidedDialog?.channel.platform;

  return (
    <section
      ref={sectionRef}
      className={settings["preference-section"]}
      data-ui-channels-section
    >
      <SettingsHeading title={t("channels")} description={t("channelsHint")} />

      {loadError ? (
        <div className={settings["settings-error"]} role="alert">
          {loadError}
        </div>
      ) : null}

      {loading ? (
        <p className={styles.feedbackInfo}>{t("modelsLoading")}</p>
      ) : null}

      {!loading && items.length > 0 ? (
        <div className={settings["preference-group"]}>
          <h3 className={settings["settings-subheading"]}>{t("connectedProviders")}</h3>
          <div className={styles.tray} data-ui-connected-channels>
            {items.map((channel) => (
              <div
                key={channel.channelId}
                className={styles.channelRow}
                data-ui-channel-row={channel.channelId}
                data-ui-channel-platform={channel.platform}
              >
                <span className={styles.mark}>
                  <ChannelMark platform={channel.platform} size={18} />
                </span>
                <div className={styles.copy}>
                  <strong>{channel.label}</strong>
                  <small>{channelMeta(channel)}</small>
                </div>
                <div className={styles.controls}>
                  <span
                    className={styles.statusPill}
                    data-state={channel.state}
                    data-ui-channel-state={channel.state}
                  >
                    <span className={styles.statusDot} aria-hidden="true" />
                    {statusLabel(channel)}
                  </span>
                  <Switch
                    checked={channel.enabled}
                    disabled={busyId === channel.channelId}
                    aria-label={t("channelEnableToggle", { name: channel.label })}
                    onChange={(event) =>
                      void handleToggleEnabled(channel, event.currentTarget.checked)
                    }
                  />
                  <Menu>
                    <MenuTrigger>
                      <button
                        type="button"
                        aria-label={t("providerMore", { name: channel.label })}
                        className={sharedStyles["icon-button"]}
                        data-ui-channel-menu={channel.channelId}
                      >
                        <Ellipsis size={16} aria-hidden="true" />
                      </button>
                    </MenuTrigger>
                    <MenuContent
                      label={t("providerMore", { name: channel.label })}
                      side="bottom"
                      align="end"
                    >
                      {!channel.ownerBound && channel.platform !== "wechat" ? (
                        <MenuItem
                          data-ui-channel-action="pair-owner"
                          title={t("channelBindOwnerAction")}
                          onSelect={() => void openOwnerPairDialog(channel)}
                        />
                      ) : null}
                      {channel.platform === "wechat" ? (
                        <MenuItem
                          data-ui-channel-action="reauth-qr"
                          title={t("channelRescanQr")}
                          onSelect={() => openWechatConnect(channel.channelId)}
                        />
                      ) : null}
                      <MenuItem
                        data-ui-channel-action="configure"
                        title={t("channelSettingsAction")}
                        onSelect={() => openEditDialog(channel)}
                      />
                      <MenuItem
                        data-ui-channel-action="test"
                        title={t("channelSendTest")}
                        onSelect={() => void handleSendTest(channel, false)}
                      />
                      <MenuSeparator />
                      <MenuItem
                        data-ui-channel-action="disconnect"
                        tone="danger"
                        title={t("disconnectProvider")}
                        onSelect={() => {
                          disconnectReturnFocus.current =
                            sectionRef.current?.querySelector<HTMLElement>(
                              `[data-ui-channel-menu="${channel.channelId}"]`,
                            ) ?? null;
                          setDisconnectError(undefined);
                          setDisconnecting(channel);
                        }}
                      />
                    </MenuContent>
                  </Menu>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <div className={settings["preference-group"]}>
        <h3 className={settings["settings-subheading"]}>{t("channelAddHeading")}</h3>
        <div className={styles.platformGrid} data-ui-available-channels>
          {AVAILABLE_PLATFORMS.map((platform) => (
            <button
              key={platform}
              type="button"
              className={styles.platformTile}
              data-ui-available-channel={platform}
              data-ui-connect-channel={platform}
              onClick={() => {
                if (platform === "wechat") openWechatConnect();
                else openGuidedConnect(platform);
              }}
            >
              <span className={styles.tileMark}>
                <ChannelMark platform={platform} size={20} />
              </span>
              <strong>{platformLabel(platform)}</strong>
            </button>
          ))}
        </div>
      </div>

      {/* WeChat native QR connect dialog */}
      {wechatDialog !== undefined ? (
        <EditorDialog
          title={t("channelConnectTitle", { name: t("channelPlatformWechat") })}
          closeLabel={t("channelCloseAction")}
          busy={false}
          onClose={closeWechatDialog}
        >
          <div className={styles.dialogBody} data-ui-wechat-qr-dialog>
            <div className={styles.qrCenter}>
              {wechatStatus === "loading" || wechatStatus === "confirmed" || !wechatQr?.qrText ? (
                <div className={styles.qrFrame} data-theme="light">
                  {wechatStatus === "loading" ? (
                    <LoaderCircle size={24} className={styles.spin} aria-hidden="true" />
                  ) : wechatStatus === "confirmed" ? (
                    <CheckCircle2 size={44} aria-hidden="true" />
                  ) : wechatQr?.qrImageUrl ? (
                    <img src={wechatQr.qrImageUrl} alt={t("channelWechatQrAlt")} />
                  ) : null}

                  {wechatStatus === "expired" || wechatStatus === "failed" ? (
                    <div className={styles.qrOverlay}>
                      <button
                        type="button"
                        className={buttons.button}
                        data-variant="primary"
                        data-size="sm"
                        data-ui-wechat-qr-refresh
                        onClick={() => void beginWechatQr(wechatDialog.reauthChannelId)}
                      >
                        <RefreshCw size={14} aria-hidden="true" />
                        {t("channelRefreshQr")}
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className={styles.qrHeroWrap}>
                  <MagicTreeQr
                    text={wechatQr.qrText}
                    label={t("channelWechatQrAlt")}
                    size={244}
                    labels={qrLabels}
                  />
                  {wechatStatus === "expired" || wechatStatus === "failed" ? (
                    <div className={styles.qrOverlay}>
                      <button
                        type="button"
                        className={buttons.button}
                        data-variant="primary"
                        data-size="sm"
                        data-ui-wechat-qr-refresh
                        onClick={() => void beginWechatQr(wechatDialog.reauthChannelId)}
                      >
                        <RefreshCw size={14} aria-hidden="true" />
                        {t("channelRefreshQr")}
                      </button>
                    </div>
                  ) : null}
                </div>
              )}

              <div
                className={styles.qrStatus}
                role="status"
                data-tone={
                  wechatStatus === "confirmed"
                    ? "ok"
                    : wechatStatus === "scanned"
                      ? "accent"
                      : wechatStatus === "failed" || wechatStatus === "expired"
                        ? "bad"
                        : undefined
                }
                data-ui-wechat-qr-status={wechatStatus}
              >
                {wechatStatus === "loading"
                  ? t("channelQrLoading")
                  : wechatStatus === "wait"
                    ? t("channelWechatScanPrompt")
                    : wechatStatus === "scanned"
                      ? t("channelWechatConfirmPhone")
                      : wechatStatus === "confirmed"
                        ? t("channelWechatConnectedReady")
                        : wechatStatus === "expired"
                          ? t("channelQrExpired")
                          : (wechatError ?? t("channelQrFailed"))}
              </div>
            </div>

            <div className={styles.actions}>
              <button
                type="button"
                className={buttons.button}
                data-variant={wechatStatus === "confirmed" ? "primary" : "quiet"}
                onClick={closeWechatDialog}
              >
                {wechatStatus === "confirmed" ? t("channelDoneAction") : controlsT("cancel")}
              </button>
            </div>
          </div>
        </EditorDialog>
      ) : null}

      {/* Guided 2-step connect & owner-pairing dialog for Feishu / WeCom / DingTalk / QQ / Telegram */}
      {guidedDialog !== undefined && guidedPlatformForTitle !== undefined ? (
        <EditorDialog
          title={t("channelConnectTitle", { name: platformLabel(guidedPlatformForTitle) })}
          closeLabel={t("channelCloseAction")}
          busy={guidedSubmitting}
          onClose={() => {
            setZoomQr(undefined);
            setGuidedDialog(undefined);
            setGuidedError(undefined);
          }}
        >
          {guidedDialog.step === "credentials" ? (() => {
            const spec = guidedSpec(guidedDialog.platform);
            const isTelegram = guidedDialog.platform === "telegram";
            const canSubmit = isTelegram
              ? credPrimary.trim().length > 0
              : credPrimary.trim().length > 0 && credSecret.trim().length > 0;
            return (
              <form
                className={styles.dialogBody}
                data-ui-channel-connect-platform={guidedDialog.platform}
                data-ui-telegram-step={isTelegram ? "token" : undefined}
                onSubmit={(event) => void handleGuidedSubmit(event)}
              >
                <div className={styles.guideStrip}>
                  <div className={styles.guideQr} data-ui-guide-qr="">
                    <MagicTreeQr
                      text={spec.portalUrl}
                      label={spec.portalAction}
                      size={136}
                      showControls={false}
                      labels={qrLabels}
                    />
                  </div>
                  <div className={styles.guideCopy}>
                    <strong>{spec.guideTitle}</strong>
                    <small>{spec.guideHint}</small>
                    <div className={styles.guideActions}>
                      <button
                        type="button"
                        className={styles.guidePortalLink}
                        onClick={() => openExternal(spec.portalUrl)}
                      >
                        <ExternalLink size={14} aria-hidden="true" />
                        {spec.portalAction}
                      </button>
                      <button
                        type="button"
                        className={styles.guideZoomLink}
                        data-ui-guide-qr-zoom=""
                        onClick={() => setZoomQr({ title: spec.guideTitle, text: spec.portalUrl })}
                      >
                        <Maximize2 size={13} aria-hidden="true" />
                        {t("channelQrZoomLabel")}
                      </button>
                    </div>
                  </div>
                </div>

                {guidedDialog.platform === "feishu" ? (
                  <Segmented
                    label={t("channelFeishuRegionLabel")}
                    value={feishuDomain}
                    options={[
                      { value: "feishu", label: t("channelPlatformFeishu") },
                      { value: "lark", label: "Lark" },
                    ]}
                    onChange={(value) => {
                      if (value === "feishu" || value === "lark") setFeishuDomain(value);
                    }}
                  />
                ) : null}

                {spec.secretLabel === undefined ? (
                  <label className={styles.field}>
                    <span>{spec.primaryLabel}</span>
                    <input
                      type={spec.primarySecret ? "password" : "text"}
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={spec.primaryPlaceholder}
                      value={credPrimary}
                      disabled={guidedSubmitting}
                      data-ui-channel-primary-input
                      data-ui-telegram-token-input={isTelegram ? "" : undefined}
                      onChange={(event) => {
                        setCredPrimary(event.target.value);
                        setGuidedError(undefined);
                      }}
                    />
                  </label>
                ) : (
                  <div className={styles.fieldPair}>
                    <label className={styles.field}>
                      <span>{spec.primaryLabel}</span>
                      <input
                        type="text"
                        autoComplete="off"
                        spellCheck={false}
                        placeholder={spec.primaryPlaceholder}
                        value={credPrimary}
                        disabled={guidedSubmitting}
                        data-ui-channel-primary-input
                        onChange={(event) => {
                          setCredPrimary(event.target.value);
                          setGuidedError(undefined);
                        }}
                      />
                    </label>
                    <label className={styles.field}>
                      <span>{spec.secretLabel}</span>
                      <input
                        type="password"
                        autoComplete="off"
                        spellCheck={false}
                        placeholder={spec.secretPlaceholder}
                        value={credSecret}
                        disabled={guidedSubmitting}
                        data-ui-channel-secret-input
                        onChange={(event) => {
                          setCredSecret(event.target.value);
                          setGuidedError(undefined);
                        }}
                      />
                    </label>
                  </div>
                )}

                {guidedError ? (
                  <p className={styles.error} role="alert">
                    {guidedError}
                  </p>
                ) : null}

                <div className={styles.actions}>
                  <button
                    type="button"
                    className={buttons.button}
                    data-variant="quiet"
                    disabled={guidedSubmitting}
                    onClick={() => setGuidedDialog(undefined)}
                  >
                    {controlsT("cancel")}
                  </button>
                  <button
                    type="submit"
                    className={buttons.button}
                    data-variant="primary"
                    disabled={guidedSubmitting || !canSubmit}
                    data-ui-channel-connect-submit
                    data-ui-telegram-submit={isTelegram ? "" : undefined}
                  >
                    {guidedSubmitting ? t("connecting") : t("channelContinueAction")}
                  </button>
                </div>
              </form>
            );
          })() : (
            <div
              className={styles.dialogBody}
              data-ui-channel-pair-step={guidedDialog.channel.platform}
              data-ui-telegram-step={
                guidedDialog.channel.platform === "telegram" ? "pair" : undefined
              }
            >
              <div className={styles.qrCenter}>
                {guidedDialog.channel.ownerBound ? (
                  <div className={styles.qrFrame} data-theme="light">
                    <CheckCircle2 size={44} aria-hidden="true" />
                  </div>
                ) : guidedDialog.channel.ownerPairing?.pairUrl ? (
                  <MagicTreeQr
                    text={guidedDialog.channel.ownerPairing.pairUrl}
                    label={t("channelTelegramPairQrAlt")}
                    size={244}
                    labels={qrLabels}
                  />
                ) : guidedDialog.channel.ownerPairing ? (
                  <div className={styles.pairCodeHero}>
                    <code data-ui-channel-pair-code>
                      {formatPairCode(guidedDialog.channel.ownerPairing.pairCode)}
                    </code>
                    <button
                      type="button"
                      className={buttons.button}
                      data-variant="quiet"
                      data-size="sm"
                      onClick={() => copyPairCode(guidedDialog.channel.ownerPairing!.pairCode)}
                    >
                      {copiedCode ? (
                        <Check size={14} aria-hidden="true" />
                      ) : (
                        <Copy size={14} aria-hidden="true" />
                      )}
                      {copiedCode ? t("channelCodeCopied") : t("copyText")}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className={buttons.button}
                    data-variant="primary"
                    data-size="sm"
                    onClick={() => void handleRefreshOwnerPair()}
                  >
                    <RefreshCw size={14} aria-hidden="true" />
                    {t("channelRefreshQr")}
                  </button>
                )}

                <div
                  className={styles.qrStatus}
                  role="status"
                  data-tone={guidedDialog.channel.ownerBound ? "ok" : undefined}
                  data-ui-channel-pair-status={
                    guidedDialog.channel.ownerBound ? "bound" : "waiting"
                  }
                  data-ui-telegram-pair-status={
                    guidedDialog.channel.platform === "telegram"
                      ? guidedDialog.channel.ownerBound
                        ? "bound"
                        : "waiting"
                      : undefined
                  }
                >
                  {guidedDialog.channel.ownerBound
                    ? t("channelTelegramBoundReady", {
                        owner: guidedDialog.channel.ownerLabel ?? "",
                      })
                    : guidedDialog.channel.ownerPairing?.pairUrl
                      ? t("channelTelegramScanBindPrompt")
                      : t("channelCodeBindPrompt", {
                          platform: platformLabel(guidedDialog.channel.platform),
                        })}
                </div>

                {!guidedDialog.channel.ownerBound &&
                guidedDialog.channel.ownerPairing?.pairUrl ? (
                  <>
                    <div className={styles.pairCodeBadge}>
                      <span>{t("channelPairCodeFallback")}</span>
                      <code data-ui-telegram-pair-code>
                        {formatPairCode(guidedDialog.channel.ownerPairing.pairCode)}
                      </code>
                    </div>
                    <button
                      type="button"
                      className={buttons.button}
                      data-variant="quiet"
                      data-size="sm"
                      onClick={() =>
                        openExternal(guidedDialog.channel.ownerPairing!.pairUrl!)
                      }
                    >
                      <ExternalLink size={14} aria-hidden="true" />
                      {t("channelOpenInTelegram")}
                    </button>
                  </>
                ) : null}
              </div>

              {guidedError ? (
                <p className={styles.error} role="alert">
                  {guidedError}
                </p>
              ) : null}

              <div className={styles.actions}>
                {!guidedDialog.channel.ownerBound ? (
                  <div className={styles.actionsLeft}>
                    <button
                      type="button"
                      className={buttons.button}
                      data-variant="quiet"
                      data-size="sm"
                      onClick={() => void handleRefreshOwnerPair()}
                    >
                      <RefreshCw size={14} aria-hidden="true" />
                      {guidedDialog.channel.ownerPairing?.pairUrl
                        ? t("channelRefreshQr")
                        : t("channelRefreshCode")}
                    </button>
                  </div>
                ) : null}
                <button
                  type="button"
                  className={buttons.button}
                  data-variant={guidedDialog.channel.ownerBound ? "primary" : "quiet"}
                  onClick={() => setGuidedDialog(undefined)}
                >
                  {guidedDialog.channel.ownerBound
                    ? t("channelDoneAction")
                    : t("channelCloseAction")}
                </button>
              </div>
            </div>
          )}
        </EditorDialog>
      ) : null}

      {/* Channel settings dialog */}
      {editing !== undefined ? (
        <EditorDialog
          title={t("configureName", { name: editing.label })}
          closeLabel={t("channelCloseAction")}
          busy={editSaving}
          onClose={() => {
            setEditing(undefined);
            setEditError(undefined);
            setTestFeedback(undefined);
          }}
        >
          <form
            className={styles.dialogBody}
            data-ui-channel-edit-form
            onSubmit={(event) => void handleEditSubmit(event)}
          >
            <label className={styles.field}>
              <span>{t("channelNameLabel")}</span>
              <input
                type="text"
                value={editLabel}
                disabled={editSaving}
                onChange={(event) => setEditLabel(event.target.value)}
              />
            </label>

            {assistants.length > 0 || editing.assistantId ? (
              <label className={styles.field}>
                <span>{t("channelDefaultAssistant")}</span>
                <Select
                  name="channel-assistant"
                  label={t("channelDefaultAssistant")}
                  value={editAssistantId}
                  disabled={editSaving}
                  options={assistantOptions}
                  onValueChange={setEditAssistantId}
                />
              </label>
            ) : null}

            <div className={styles.field}>
              <span>{t("channelAccessPolicy")}</span>
              <Segmented
                label={t("channelAccessPolicy")}
                value={editDmPolicy}
                options={[
                  { value: "owner_only", label: t("channelAccessOwnerOnly") },
                  { value: "allowlist", label: t("channelAccessAllowlist") },
                ]}
                onChange={(value) => {
                  if (value === "owner_only" || value === "allowlist") {
                    setEditDmPolicy(value);
                  }
                }}
              />
            </div>

            {editDmPolicy === "allowlist" ? (
              <label className={styles.field}>
                <span>{t("channelAllowedPeersLabel")}</span>
                <textarea
                  value={editAllowedPeers}
                  disabled={editSaving}
                  placeholder={t("channelAllowedPeersPlaceholder")}
                  onChange={(event) => setEditAllowedPeers(event.target.value)}
                />
              </label>
            ) : null}

            {editing.platform !== "wechat" ? (
              <div className={styles.toggleRow}>
                <div className={styles.toggleCopy}>
                  <strong>{t("channelAllowGroups")}</strong>
                  <small>{t("channelAllowGroupsHint")}</small>
                </div>
                <Switch
                  checked={editAllowGroups}
                  disabled={editSaving}
                  aria-label={t("channelAllowGroups")}
                  onChange={(event) => setEditAllowGroups(event.currentTarget.checked)}
                />
              </div>
            ) : null}

            {editError ? (
              <p className={styles.error} role="alert">
                {editError}
              </p>
            ) : null}
            {testFeedback ? (
              <p
                className={testFeedback.delivered ? styles.feedbackOk : styles.feedbackInfo}
                role="status"
              >
                {testFeedback.message}
              </p>
            ) : null}

            <div className={styles.actions}>
              <div className={styles.actionsLeft}>
                <button
                  type="button"
                  className={buttons.button}
                  data-variant="quiet"
                  disabled={testPending || editSaving}
                  data-ui-channel-edit-test
                  onClick={() => void handleSendTest(editing, true)}
                >
                  {testPending ? t("connecting") : t("channelSendTest")}
                </button>
              </div>
              <button
                type="button"
                className={buttons.button}
                data-variant="quiet"
                disabled={editSaving}
                onClick={() => setEditing(undefined)}
              >
                {controlsT("cancel")}
              </button>
              <button
                type="submit"
                className={buttons.button}
                data-variant="primary"
                disabled={editSaving}
                data-ui-channel-edit-save
              >
                {editSaving ? t("voiceSaving") : t("saveModelChanges")}
              </button>
            </div>
          </form>
        </EditorDialog>
      ) : null}

      {zoomQr !== undefined ? (
        <EditorDialog
          title={zoomQr.title}
          closeLabel={t("channelCloseAction")}
          busy={false}
          onClose={() => setZoomQr(undefined)}
        >
          <div className={styles.zoomBody} data-ui-qr-zoom-dialog="">
            <MagicTreeQr
              text={zoomQr.text}
              label={zoomQr.title}
              size={272}
              labels={qrLabels}
            />
            <div className={styles.actions}>
              <button
                type="button"
                className={buttons.button}
                data-variant="quiet"
                onClick={() => setZoomQr(undefined)}
              >
                {t("channelCloseAction")}
              </button>
            </div>
          </div>
        </EditorDialog>
      ) : null}

      {disconnecting ? (
        <SettingsConfirmation
          qa="channel-disconnect"
          title={t("disconnectProviderTitle", { name: disconnecting.label })}
          description={t("channelDisconnectHint")}
          confirmLabel={t("disconnectProvider")}
          cancelLabel={controlsT("cancel")}
          busy={disconnectBusy}
          isBusy={() => disconnectBusyRef.current}
          returnFocus={disconnectReturnFocus}
          fallbackFocus={sectionRef}
          error={disconnectError}
          onConfirm={() => void confirmDisconnect()}
          onCancel={() => {
            if (!disconnectBusyRef.current) setDisconnecting(undefined);
          }}
        />
      ) : null}

      {toast ? <StatusToast message={toast} onDismiss={() => setToast(undefined)} /> : null}
    </section>
  );
}
