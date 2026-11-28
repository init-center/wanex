import type { FormEvent, ReactNode } from "react";
import type { AssistantProfile } from "@wanex/assistant/assistants";
import type {
  ChannelAccountView,
  ChannelDmPolicy,
  ChannelQrStartResult,
  ChannelTestResult,
  FeishuDomain,
} from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  LoaderCircle,
  Maximize2,
  RefreshCw,
} from "../icons/index.js";
import { EditorDialog } from "../primitives/editor-dialog.js";
import { MagicTreeQr, type MagicTreeQrLabels } from "../primitives/magic-tree-qr.js";
import { Segmented } from "../primitives/segmented.js";
import { Select } from "../primitives/select.js";
import buttons from "../primitives/styles.module.css";
import { Switch } from "../primitives/switch.js";
import {
  channelPlatformLabel,
  formatPairCode,
  guidedPlatformSpec,
  type GuidedPlatform,
} from "./channels-config.js";
import styles from "./channels.module.css";

export type WechatQrStatus = "loading" | "wait" | "scanned" | "confirmed" | "expired" | "failed";

export type GuidedDialogState =
  | { readonly step: "credentials"; readonly platform: GuidedPlatform }
  | { readonly step: "pair"; readonly channel: ChannelAccountView };

export function WechatQrConnectDialog({
  reauthChannelId,
  qr,
  status,
  error,
  qrLabels,
  onRefresh,
  onClose,
}: {
  readonly reauthChannelId?: string;
  readonly qr?: ChannelQrStartResult;
  readonly status: WechatQrStatus;
  readonly error?: string;
  readonly qrLabels: MagicTreeQrLabels;
  readonly onRefresh: (reauthChannelId?: string) => void;
  readonly onClose: () => void;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  const { t: controlsT } = useAppTranslation("controls");
  const refreshOverlay =
    status === "expired" || status === "failed" ? (
      <div className={styles.qrOverlay}>
        <button
          type="button"
          className={buttons.button}
          data-variant="primary"
          data-size="sm"
          data-ui-wechat-qr-refresh
          onClick={() => onRefresh(reauthChannelId)}
        >
          <RefreshCw size={14} aria-hidden="true" />
          {t("channelRefreshQr")}
        </button>
      </div>
    ) : null;

  return (
    <EditorDialog
      title={t("channelConnectTitle", { name: t("channelPlatformWechat") })}
      closeLabel={t("channelCloseAction")}
      busy={false}
      onClose={onClose}
    >
      <div className={styles.dialogBody} data-ui-wechat-qr-dialog>
        <div className={styles.qrCenter}>
          {status === "loading" || status === "confirmed" || !qr?.qrText ? (
            <div className={styles.qrFrame} data-theme="light">
              {status === "loading" ? (
                <LoaderCircle size={24} className={styles.spin} aria-hidden="true" />
              ) : status === "confirmed" ? (
                <CheckCircle2 size={44} aria-hidden="true" />
              ) : qr?.qrImageUrl ? (
                <img src={qr.qrImageUrl} alt={t("channelWechatQrAlt")} />
              ) : null}
              {refreshOverlay}
            </div>
          ) : (
            <div className={styles.qrHeroWrap}>
              <MagicTreeQr
                text={qr.qrText}
                label={t("channelWechatQrAlt")}
                size={244}
                labels={qrLabels}
              />
              {refreshOverlay}
            </div>
          )}

          <div
            className={styles.qrStatus}
            role="status"
            data-tone={
              status === "confirmed"
                ? "ok"
                : status === "scanned"
                  ? "accent"
                  : status === "failed" || status === "expired"
                    ? "bad"
                    : undefined
            }
            data-ui-wechat-qr-status={status}
          >
            {status === "loading"
              ? t("channelQrLoading")
              : status === "wait"
                ? t("channelWechatScanPrompt")
                : status === "scanned"
                  ? t("channelWechatConfirmPhone")
                  : status === "confirmed"
                    ? t("channelWechatConnectedReady")
                    : status === "expired"
                      ? t("channelQrExpired")
                      : (error ?? t("channelQrFailed"))}
          </div>
        </div>

        <div className={styles.actions}>
          <button
            type="button"
            className={buttons.button}
            data-variant={status === "confirmed" ? "primary" : "quiet"}
            onClick={onClose}
          >
            {status === "confirmed" ? t("channelDoneAction") : controlsT("cancel")}
          </button>
        </div>
      </div>
    </EditorDialog>
  );
}

export function GuidedChannelConnectDialog({
  dialog,
  feishuDomain,
  credPrimary,
  credSecret,
  submitting,
  error,
  copiedCode,
  qrLabels,
  onFeishuDomainChange,
  onCredPrimaryChange,
  onCredSecretChange,
  onSubmit,
  onRefreshOwnerPair,
  onCopyPairCode,
  onOpenExternal,
  onZoomQr,
  onClose,
}: {
  readonly dialog: GuidedDialogState;
  readonly feishuDomain: FeishuDomain;
  readonly credPrimary: string;
  readonly credSecret: string;
  readonly submitting: boolean;
  readonly error?: string;
  readonly copiedCode: boolean;
  readonly qrLabels: MagicTreeQrLabels;
  readonly onFeishuDomainChange: (domain: FeishuDomain) => void;
  readonly onCredPrimaryChange: (value: string) => void;
  readonly onCredSecretChange: (value: string) => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  readonly onRefreshOwnerPair: () => void;
  readonly onCopyPairCode: (code: string) => void;
  readonly onOpenExternal: (url: string) => void;
  readonly onZoomQr: (zoom: { readonly title: string; readonly text: string }) => void;
  readonly onClose: () => void;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  const { t: controlsT } = useAppTranslation("controls");
  const tKey = (key: string) => t(key as never);
  const platform = dialog.step === "credentials" ? dialog.platform : dialog.channel.platform;

  return (
    <EditorDialog
      title={t("channelConnectTitle", { name: channelPlatformLabel(platform, tKey) })}
      closeLabel={t("channelCloseAction")}
      busy={submitting}
      onClose={onClose}
    >
      {dialog.step === "credentials" ? (
        (() => {
          const spec = guidedPlatformSpec(dialog.platform, feishuDomain, tKey);
          const isTelegram = dialog.platform === "telegram";
          const canSubmit = isTelegram
            ? credPrimary.trim().length > 0
            : credPrimary.trim().length > 0 && credSecret.trim().length > 0;
          return (
            <form
              className={styles.dialogBody}
              data-ui-channel-connect-platform={dialog.platform}
              data-ui-telegram-step={isTelegram ? "token" : undefined}
              onSubmit={onSubmit}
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
                      onClick={() => onOpenExternal(spec.portalUrl)}
                    >
                      <ExternalLink size={14} aria-hidden="true" />
                      {spec.portalAction}
                    </button>
                    <button
                      type="button"
                      className={styles.guideZoomLink}
                      data-ui-guide-qr-zoom=""
                      onClick={() => onZoomQr({ title: spec.guideTitle, text: spec.portalUrl })}
                    >
                      <Maximize2 size={13} aria-hidden="true" />
                      {t("channelQrZoomLabel")}
                    </button>
                  </div>
                </div>
              </div>

              {dialog.platform === "feishu" ? (
                <Segmented
                  label={t("channelFeishuRegionLabel")}
                  value={feishuDomain}
                  options={[
                    { value: "feishu", label: t("channelPlatformFeishu") },
                    { value: "lark", label: "Lark" },
                  ]}
                  onChange={(value) => {
                    if (value === "feishu" || value === "lark") onFeishuDomainChange(value);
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
                    disabled={submitting}
                    data-ui-channel-primary-input
                    data-ui-telegram-token-input={isTelegram ? "" : undefined}
                    onChange={(event) => onCredPrimaryChange(event.target.value)}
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
                      disabled={submitting}
                      data-ui-channel-primary-input
                      onChange={(event) => onCredPrimaryChange(event.target.value)}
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
                      disabled={submitting}
                      data-ui-channel-secret-input
                      onChange={(event) => onCredSecretChange(event.target.value)}
                    />
                  </label>
                </div>
              )}

              {error ? (
                <p className={styles.error} role="alert">
                  {error}
                </p>
              ) : null}

              <div className={styles.actions}>
                <button
                  type="button"
                  className={buttons.button}
                  data-variant="quiet"
                  disabled={submitting}
                  onClick={onClose}
                >
                  {controlsT("cancel")}
                </button>
                <button
                  type="submit"
                  className={buttons.button}
                  data-variant="primary"
                  disabled={submitting || !canSubmit}
                  data-ui-channel-connect-submit
                  data-ui-telegram-submit={isTelegram ? "" : undefined}
                >
                  {submitting ? t("connecting") : t("channelContinueAction")}
                </button>
              </div>
            </form>
          );
        })()
      ) : (
        <div
          className={styles.dialogBody}
          data-ui-channel-pair-step={dialog.channel.platform}
          data-ui-telegram-step={dialog.channel.platform === "telegram" ? "pair" : undefined}
        >
          <div className={styles.qrCenter}>
            {dialog.channel.ownerBound ? (
              <div className={styles.qrFrame} data-theme="light">
                <CheckCircle2 size={44} aria-hidden="true" />
              </div>
            ) : dialog.channel.ownerPairing?.pairUrl ? (
              <MagicTreeQr
                text={dialog.channel.ownerPairing.pairUrl}
                label={t("channelTelegramPairQrAlt")}
                size={244}
                labels={qrLabels}
              />
            ) : dialog.channel.ownerPairing ? (
              <div className={styles.pairCodeHero}>
                <code data-ui-channel-pair-code>
                  {formatPairCode(dialog.channel.ownerPairing.pairCode)}
                </code>
                <button
                  type="button"
                  className={buttons.button}
                  data-variant="quiet"
                  data-size="sm"
                  onClick={() => onCopyPairCode(dialog.channel.ownerPairing!.pairCode)}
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
                onClick={onRefreshOwnerPair}
              >
                <RefreshCw size={14} aria-hidden="true" />
                {t("channelRefreshQr")}
              </button>
            )}

            <div
              className={styles.qrStatus}
              role="status"
              data-tone={dialog.channel.ownerBound ? "ok" : undefined}
              data-ui-channel-pair-status={dialog.channel.ownerBound ? "bound" : "waiting"}
              data-ui-telegram-pair-status={
                dialog.channel.platform === "telegram"
                  ? dialog.channel.ownerBound
                    ? "bound"
                    : "waiting"
                  : undefined
              }
            >
              {dialog.channel.ownerBound
                ? t("channelTelegramBoundReady", { owner: dialog.channel.ownerLabel ?? "" })
                : dialog.channel.ownerPairing?.pairUrl
                  ? t("channelTelegramScanBindPrompt")
                  : t("channelCodeBindPrompt", {
                      platform: channelPlatformLabel(dialog.channel.platform, tKey),
                    })}
            </div>

            {!dialog.channel.ownerBound && dialog.channel.ownerPairing?.pairUrl ? (
              <>
                <div className={styles.pairCodeBadge}>
                  <span>{t("channelPairCodeFallback")}</span>
                  <code data-ui-telegram-pair-code>
                    {formatPairCode(dialog.channel.ownerPairing.pairCode)}
                  </code>
                </div>
                <button
                  type="button"
                  className={buttons.button}
                  data-variant="quiet"
                  data-size="sm"
                  onClick={() => onOpenExternal(dialog.channel.ownerPairing!.pairUrl!)}
                >
                  <ExternalLink size={14} aria-hidden="true" />
                  {t("channelOpenInTelegram")}
                </button>
              </>
            ) : null}
          </div>

          {error ? (
            <p className={styles.error} role="alert">
              {error}
            </p>
          ) : null}

          <div className={styles.actions}>
            {!dialog.channel.ownerBound ? (
              <div className={styles.actionsLeft}>
                <button
                  type="button"
                  className={buttons.button}
                  data-variant="quiet"
                  data-size="sm"
                  onClick={onRefreshOwnerPair}
                >
                  <RefreshCw size={14} aria-hidden="true" />
                  {dialog.channel.ownerPairing?.pairUrl
                    ? t("channelRefreshQr")
                    : t("channelRefreshCode")}
                </button>
              </div>
            ) : null}
            <button
              type="button"
              className={buttons.button}
              data-variant={dialog.channel.ownerBound ? "primary" : "quiet"}
              onClick={onClose}
            >
              {dialog.channel.ownerBound ? t("channelDoneAction") : t("channelCloseAction")}
            </button>
          </div>
        </div>
      )}
    </EditorDialog>
  );
}

export function ChannelEditDialog({
  editing,
  assistants,
  assistantOptions,
  label,
  assistantId,
  dmPolicy,
  allowedPeers,
  allowGroups,
  saving,
  error,
  testPending,
  testFeedback,
  onLabelChange,
  onAssistantIdChange,
  onDmPolicyChange,
  onAllowedPeersChange,
  onAllowGroupsChange,
  onSendTest,
  onSubmit,
  onClose,
}: {
  readonly editing: ChannelAccountView;
  readonly assistants: readonly AssistantProfile[];
  readonly assistantOptions: readonly { readonly value: string; readonly label: string }[];
  readonly label: string;
  readonly assistantId: string;
  readonly dmPolicy: ChannelDmPolicy;
  readonly allowedPeers: string;
  readonly allowGroups: boolean;
  readonly saving: boolean;
  readonly error?: string;
  readonly testPending: boolean;
  readonly testFeedback?: ChannelTestResult;
  readonly onLabelChange: (value: string) => void;
  readonly onAssistantIdChange: (value: string) => void;
  readonly onDmPolicyChange: (value: ChannelDmPolicy) => void;
  readonly onAllowedPeersChange: (value: string) => void;
  readonly onAllowGroupsChange: (value: boolean) => void;
  readonly onSendTest: () => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  readonly onClose: () => void;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  const { t: controlsT } = useAppTranslation("controls");
  return (
    <EditorDialog
      title={t("configureName", { name: editing.label })}
      closeLabel={t("channelCloseAction")}
      busy={saving}
      onClose={onClose}
    >
      <form className={styles.dialogBody} data-ui-channel-edit-form onSubmit={onSubmit}>
        <label className={styles.field}>
          <span>{t("channelNameLabel")}</span>
          <input
            type="text"
            value={label}
            disabled={saving}
            onChange={(event) => onLabelChange(event.target.value)}
          />
        </label>

        {assistants.length > 0 || editing.assistantId ? (
          <label className={styles.field}>
            <span>{t("channelDefaultAssistant")}</span>
            <Select
              name="channel-assistant"
              label={t("channelDefaultAssistant")}
              value={assistantId}
              disabled={saving}
              options={assistantOptions}
              onValueChange={onAssistantIdChange}
            />
          </label>
        ) : null}

        <div className={styles.field}>
          <span>{t("channelAccessPolicy")}</span>
          <Segmented
            label={t("channelAccessPolicy")}
            value={dmPolicy}
            options={[
              { value: "owner_only", label: t("channelAccessOwnerOnly") },
              { value: "allowlist", label: t("channelAccessAllowlist") },
            ]}
            onChange={(value) => {
              if (value === "owner_only" || value === "allowlist") {
                onDmPolicyChange(value);
              }
            }}
          />
        </div>

        {dmPolicy === "allowlist" ? (
          <label className={styles.field}>
            <span>{t("channelAllowedPeersLabel")}</span>
            <textarea
              value={allowedPeers}
              disabled={saving}
              placeholder={t("channelAllowedPeersPlaceholder")}
              onChange={(event) => onAllowedPeersChange(event.target.value)}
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
              checked={allowGroups}
              disabled={saving}
              aria-label={t("channelAllowGroups")}
              onChange={(event) => onAllowGroupsChange(event.currentTarget.checked)}
            />
          </div>
        ) : null}

        {error ? (
          <p className={styles.error} role="alert">
            {error}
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
              disabled={testPending || saving}
              data-ui-channel-edit-test
              onClick={onSendTest}
            >
              {testPending ? t("connecting") : t("channelSendTest")}
            </button>
          </div>
          <button
            type="button"
            className={buttons.button}
            data-variant="quiet"
            disabled={saving}
            onClick={onClose}
          >
            {controlsT("cancel")}
          </button>
          <button
            type="submit"
            className={buttons.button}
            data-variant="primary"
            disabled={saving}
            data-ui-channel-edit-save
          >
            {saving ? t("voiceSaving") : t("saveModelChanges")}
          </button>
        </div>
      </form>
    </EditorDialog>
  );
}

export function ChannelZoomQrDialog({
  title,
  text,
  qrLabels,
  onClose,
}: {
  readonly title: string;
  readonly text: string;
  readonly qrLabels: MagicTreeQrLabels;
  readonly onClose: () => void;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  return (
    <EditorDialog title={title} closeLabel={t("channelCloseAction")} busy={false} onClose={onClose}>
      <div className={styles.zoomBody} data-ui-qr-zoom-dialog="">
        <MagicTreeQr text={text} label={title} size={272} labels={qrLabels} />
        <div className={styles.actions}>
          <button type="button" className={buttons.button} data-variant="quiet" onClick={onClose}>
            {t("channelCloseAction")}
          </button>
        </div>
      </div>
    </EditorDialog>
  );
}
