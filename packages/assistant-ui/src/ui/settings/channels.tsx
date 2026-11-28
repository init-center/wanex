import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { AssistantProfile } from "@wanex/assistant/assistants";
import type { Snapshot } from "../../application/model.js";
import type {
  ChannelAccountView,
  ChannelDmPolicy,
  ChannelQrStartResult,
  ChannelSettingsClient,
  ChannelTestResult,
  FeishuDomain,
} from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { Ellipsis } from "../icons/index.js";
import type { MagicTreeQrLabels } from "../primitives/magic-tree-qr.js";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "../primitives/menu.js";
import { Switch } from "../primitives/switch.js";
import { StatusToast } from "../primitives/toast.js";
import type { DispatchActionResult } from "../shared/action.js";
import { parseAssistantLibraryOutput } from "../shared/assistant-library.js";
import type { SettingsNavigationGuard } from "./assistants.js";
import sharedStyles from "../shared/styles.module.css";
import { ChannelMark } from "./channel-mark.js";
import {
  AVAILABLE_PLATFORMS,
  channelPlatformLabel,
  channelStatusLabel,
  DEFAULT_ASSISTANT_VALUE,
  WECHAT_POLL_INTERVAL_MS,
  type GuidedPlatform,
} from "./channels-config.js";
import {
  ChannelEditDialog,
  ChannelZoomQrDialog,
  GuidedChannelConnectDialog,
  WechatQrConnectDialog,
  type GuidedDialogState,
  type WechatQrStatus,
} from "./channels-dialogs.js";
import { SettingsConfirmation } from "./confirmation.js";
import { SettingsHeading } from "./heading.js";
import styles from "./channels.module.css";
import settings from "./styles.module.css";

export function ChannelsSection({
  channels: channelClient,
  snapshot,
  dispatch,
  openExternalUrl,
  navigationGuard,
}: {
  readonly channels?: ChannelSettingsClient;
  readonly snapshot: Snapshot;
  readonly dispatch?: DispatchActionResult;
  readonly openExternalUrl?: (url: string) => Promise<void>;
  readonly navigationGuard?: SettingsNavigationGuard;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  const tRef = useRef(t);
  tRef.current = t;
  const { t: controlsT } = useAppTranslation("controls");
  const [items, setItems] = useState<readonly ChannelAccountView[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string>();
  const [toast, setToast] = useState<string>();
  const [busyId, setBusyId] = useState<string>();

  // WeChat native QR onboarding dialog state.
  const [wechatDialog, setWechatDialog] = useState<{ readonly reauthChannelId?: string }>();
  const [wechatQr, setWechatQr] = useState<ChannelQrStartResult>();
  const [wechatStatus, setWechatStatus] = useState<WechatQrStatus>("loading");
  const [wechatError, setWechatError] = useState<string>();
  const wechatOnboardingRef = useRef<string | undefined>(undefined);

  // Unified guided 2-step dialog for Telegram / Feishu / WeCom / DingTalk / QQ.
  const [guidedDialog, setGuidedDialog] = useState<GuidedDialogState>();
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

  const mountedRef = useRef(true);
  const reloadEpochRef = useRef(0);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      reloadEpochRef.current += 1;
      const activeId = wechatOnboardingRef.current;
      wechatOnboardingRef.current = undefined;
      if (activeId && channelClient) {
        void channelClient.cancelQrOnboarding({ onboardingId: activeId }).catch(() => {});
      }
    };
  }, [channelClient]);

  const busyGuardRef = useRef({
    busy: false,
    hasOpenForm: false,
  });
  busyGuardRef.current = {
    busy:
      busyId !== undefined ||
      guidedSubmitting ||
      editSaving ||
      disconnectBusy,
    hasOpenForm:
      guidedDialog !== undefined ||
      editing !== undefined ||
      wechatDialog !== undefined ||
      disconnecting !== undefined,
  };

  useEffect(() => {
    if (!navigationGuard) return;
    const guard = (next: () => void) => {
      if (busyGuardRef.current.busy) return;
      if (busyGuardRef.current.hasOpenForm) return;
      next();
    };
    navigationGuard.current = guard;
    return () => {
      if (navigationGuard.current === guard) navigationGuard.current = undefined;
    };
  }, [navigationGuard]);

  const assistantsAvailable = snapshot.team?.availability?.state === "ready";
  useEffect(() => {
    if (!assistantsAvailable || assistantsLoaded.current || !dispatchRef.current) return;
    let active = true;
    void Promise.resolve(dispatchRef.current({ type: "list-assistants" }))
      .then((result) => {
        if (!active) return;
        const list = parseAssistantLibraryOutput(result);
        if (list !== undefined) {
          assistantsLoaded.current = true;
          setAssistants(list);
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
    const epoch = ++reloadEpochRef.current;
    try {
      const next = await channelClient.listChannels();
      if (!mountedRef.current || reloadEpochRef.current !== epoch) return;
      setItems(next);
      setLoadError(undefined);
    } catch (error) {
      if (!mountedRef.current || reloadEpochRef.current !== epoch) return;
      setLoadError(error instanceof Error ? error.message : tRef.current("channelsLoadFailed"));
    } finally {
      if (mountedRef.current && reloadEpochRef.current === epoch) {
        setLoading(false);
      }
    }
  }, [channelClient]);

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

  const tKey = useCallback((key: string) => t(key as never), [t]);
  const platformLabel = (platform: ChannelAccountView["platform"]): string =>
    channelPlatformLabel(platform, tKey);
  const statusLabel = (channel: ChannelAccountView): string => channelStatusLabel(channel, tKey);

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

      {wechatDialog !== undefined ? (
        <WechatQrConnectDialog
          {...(wechatDialog.reauthChannelId === undefined
            ? {}
            : { reauthChannelId: wechatDialog.reauthChannelId })}
          {...(wechatQr === undefined ? {} : { qr: wechatQr })}
          status={wechatStatus}
          {...(wechatError === undefined ? {} : { error: wechatError })}
          qrLabels={qrLabels}
          onRefresh={(reauthChannelId) => void beginWechatQr(reauthChannelId)}
          onClose={closeWechatDialog}
        />
      ) : null}

      {guidedDialog !== undefined ? (
        <GuidedChannelConnectDialog
          dialog={guidedDialog}
          feishuDomain={feishuDomain}
          credPrimary={credPrimary}
          credSecret={credSecret}
          submitting={guidedSubmitting}
          {...(guidedError === undefined ? {} : { error: guidedError })}
          copiedCode={copiedCode}
          qrLabels={qrLabels}
          onFeishuDomainChange={setFeishuDomain}
          onCredPrimaryChange={(value) => {
            setCredPrimary(value);
            setGuidedError(undefined);
          }}
          onCredSecretChange={(value) => {
            setCredSecret(value);
            setGuidedError(undefined);
          }}
          onSubmit={(event) => void handleGuidedSubmit(event)}
          onRefreshOwnerPair={() => void handleRefreshOwnerPair()}
          onCopyPairCode={copyPairCode}
          onOpenExternal={openExternal}
          onZoomQr={setZoomQr}
          onClose={() => {
            setZoomQr(undefined);
            setGuidedDialog(undefined);
            setGuidedError(undefined);
          }}
        />
      ) : null}

      {editing !== undefined ? (
        <ChannelEditDialog
          editing={editing}
          assistants={assistants}
          assistantOptions={assistantOptions}
          label={editLabel}
          assistantId={editAssistantId}
          dmPolicy={editDmPolicy}
          allowedPeers={editAllowedPeers}
          allowGroups={editAllowGroups}
          saving={editSaving}
          {...(editError === undefined ? {} : { error: editError })}
          testPending={testPending}
          {...(testFeedback === undefined ? {} : { testFeedback })}
          onLabelChange={setEditLabel}
          onAssistantIdChange={setEditAssistantId}
          onDmPolicyChange={setEditDmPolicy}
          onAllowedPeersChange={setEditAllowedPeers}
          onAllowGroupsChange={setEditAllowGroups}
          onSendTest={() => void handleSendTest(editing, true)}
          onSubmit={(event) => void handleEditSubmit(event)}
          onClose={() => {
            setEditing(undefined);
            setEditError(undefined);
            setTestFeedback(undefined);
          }}
        />
      ) : null}

      {zoomQr !== undefined ? (
        <ChannelZoomQrDialog
          title={zoomQr.title}
          text={zoomQr.text}
          qrLabels={qrLabels}
          onClose={() => setZoomQr(undefined)}
        />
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
