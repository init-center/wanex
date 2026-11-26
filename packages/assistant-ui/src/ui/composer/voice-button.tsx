import type { ReactNode } from "react";
import { useAppTranslation } from "../../i18n/provider.js";
import { AlertCircle, Check, LoaderCircle, Mic, X } from "../icons/index.js";
import sharedStyles from "../shared/styles.module.css";
import composerStyles from "./styles.module.css";
import {
  formatVoiceDuration,
  type UseVoiceInputResult,
  type VoiceInputError,
} from "./use-voice-input.js";

export function voiceErrorText(
  error: VoiceInputError,
  t: (key: string) => string,
): string {
  switch (error.code) {
    case "permission_denied":
      return t("voicePermissionDenied");
    case "unsupported":
      return t("voiceUnsupported");
    case "no_provider":
      return t("voiceNoProvider");
    case "empty":
      return t("voiceEmpty");
    case "failed":
      return error.detail && error.detail.trim().length > 0 ? error.detail : t("voiceFailed");
  }
}

export function ComposerVoiceNotice({
  voice,
  onConfigure,
}: {
  readonly voice: UseVoiceInputResult;
  readonly onConfigure?: () => void;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  if (voice.error === undefined) return null;
  const isUnconfigured = voice.error.code === "no_provider";
  return (
    <div
      className={composerStyles["voice-notice"]}
      role={isUnconfigured ? "status" : "alert"}
      data-ui-voice-error={voice.error.code}
    >
      {isUnconfigured ? (
        <Mic size={14} aria-hidden="true" />
      ) : (
        <AlertCircle size={14} aria-hidden="true" />
      )}
      <span>{voiceErrorText(voice.error, (key) => t(key as "voiceFailed"))}</span>
      {isUnconfigured && onConfigure !== undefined ? (
        <button
          type="button"
          className={composerStyles["voice-notice-action"]}
          data-ui-action="voice-configure"
          onClick={() => {
            voice.clearError();
            onConfigure();
          }}
        >
          {t("voiceConfigure")}
        </button>
      ) : null}
      <button
        type="button"
        className={composerStyles["voice-notice-dismiss"]}
        aria-label={t("voiceDismissError")}
        onClick={voice.clearError}
      >
        <X size={13} aria-hidden="true" />
      </button>
    </div>
  );
}

export function ComposerVoiceControl({
  voice,
  disabled,
}: {
  readonly voice: UseVoiceInputResult;
  readonly disabled: boolean;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  if (!voice.supported) return null;

  if (voice.state === "recording") {
    const duration = formatVoiceDuration(voice.elapsedSeconds);
    return (
      <div
        className={composerStyles["voice-pill"]}
        data-ui-voice-recording
        role="group"
        aria-label={t("voiceRecording", { duration })}
      >
        <span className={composerStyles["voice-dot"]} aria-hidden="true" />
        <span className={composerStyles["voice-timer"]}>{duration}</span>
        <button
          type="button"
          className={composerStyles["voice-pill-btn"]}
          data-ui-action="voice-cancel"
          aria-label={t("voiceCancel")}
          title={t("voiceCancel")}
          onClick={voice.cancel}
        >
          <X size={14} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={composerStyles["voice-pill-finish"]}
          data-ui-action="voice-finish"
          aria-label={t("voiceFinish")}
          title={t("voiceFinish")}
          onClick={voice.stop}
        >
          <Check size={14} aria-hidden="true" />
        </button>
      </div>
    );
  }

  if (voice.state === "requesting" || voice.state === "transcribing") {
    return (
      <span
        className={composerStyles["voice-pill"]}
        data-ui-voice-transcribing
        role="status"
        aria-live="polite"
      >
        <LoaderCircle size={14} className={composerStyles["voice-spin"]} aria-hidden="true" />
        <span className={composerStyles["voice-timer"]}>{t("voiceTranscribing")}</span>
      </span>
    );
  }

  return (
    <button
      type="button"
      className={sharedStyles["icon-button"]}
      data-ui-icon-button
      data-ui-action="voice-start"
      aria-label={t("voiceInput")}
      title={t("voiceInput")}
      disabled={disabled}
      onClick={() => {
        void voice.start();
      }}
    >
      <Mic size={16} aria-hidden="true" />
    </button>
  );
}
