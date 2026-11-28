import type { ReactNode } from "react";
import { useAppTranslation } from "../../i18n/provider.js";
import { ChevronRight, Laptop, ProviderEndpoint } from "../icons/index.js";
import selectStyles from "../primitives/select.module.css";
import { ProviderMark } from "./provider-mark.js";
import settings from "./styles.module.css";
import styles from "./model-settings.module.css";

export type SharedVoicePresetId =
  | "siliconflow"
  | "groq"
  | "openai"
  | "gemini"
  | "local"
  | "custom";

export function urlOrigin(value?: string): string | undefined {
  if (!value) return undefined;
  try {
    return new URL(value.trim()).origin;
  } catch {
    return undefined;
  }
}

export function sameOrigin(a?: string, b?: string): boolean {
  const originA = urlOrigin(a);
  const originB = urlOrigin(b);
  return originA !== undefined && originA === originB;
}

export function isLoopbackUrl(value?: string): boolean {
  if (!value) return false;
  try {
    const parsed = new URL(value.trim());
    return (
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "localhost" ||
      parsed.hostname === "::1" ||
      parsed.hostname === "[::1]"
    );
  } catch {
    return false;
  }
}

export function shortModelLabel(modelId?: string): string {
  if (!modelId) return "";
  const trimmed = modelId.trim();
  const slash = trimmed.lastIndexOf("/");
  return slash >= 0 && slash < trimmed.length - 1 ? trimmed.slice(slash + 1) : trimmed;
}

export function detectPresetByOrigin<T extends string>(
  presets: readonly { readonly id: T; readonly baseUrl: string }[],
  baseUrl?: string,
): T | "local" | "custom" | "siliconflow" {
  const trimmed = baseUrl?.trim() ?? "";
  if (!trimmed) return "siliconflow";
  if (isLoopbackUrl(trimmed)) return "local";
  const origin = urlOrigin(trimmed);
  for (const preset of presets) {
    if (preset.id === "local" || preset.id === "custom") continue;
    if (origin !== undefined && origin === urlOrigin(preset.baseUrl)) {
      return preset.id;
    }
  }
  return "custom";
}

export function renderVoicePresetMark(id: SharedVoicePresetId): ReactNode {
  switch (id) {
    case "siliconflow":
      return <ProviderMark presetId="siliconcloud" size={17} />;
    case "groq":
      return <ProviderMark presetId="groq" size={17} />;
    case "openai":
      return <ProviderMark presetId="openai" size={17} />;
    case "gemini":
      return <ProviderMark presetId="google" size={17} />;
    case "local":
      return <Laptop size={16} aria-hidden="true" />;
    case "custom":
      return <ProviderEndpoint size={16} aria-hidden="true" />;
  }
}

export function VoiceApiKeyField({
  name,
  clearAttr,
  value,
  baseUrl,
  optionalLocal,
  hasSavedKeyForOrigin,
  saving,
  onChange,
  onClear,
}: {
  readonly name: string;
  readonly clearAttr: "data-ui-voice-clear-key" | "data-ui-voice-output-clear-key";
  readonly value: string;
  readonly baseUrl: string;
  readonly optionalLocal: boolean;
  readonly hasSavedKeyForOrigin: boolean;
  readonly saving: boolean;
  readonly onChange: (value: string) => void;
  readonly onClear: () => void;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  const clearProps =
    clearAttr === "data-ui-voice-clear-key"
      ? { "data-ui-voice-clear-key": "" }
      : { "data-ui-voice-output-clear-key": "" };
  return (
    <label>
      <span className={styles.voiceLabelRow}>
        <span>{t("apiKey")}</span>
        {hasSavedKeyForOrigin ? (
          <>
            <span className={styles.voiceSavedTag}>{t("saved")}</span>
            <button
              type="button"
              className={styles.voiceInlineLink}
              {...clearProps}
              disabled={saving}
              onClick={onClear}
            >
              {t("voiceClearKey")}
            </button>
          </>
        ) : null}
      </span>
      <input
        name={name}
        type="password"
        autoComplete="off"
        spellCheck={false}
        value={value}
        placeholder={
          hasSavedKeyForOrigin
            ? t("voiceApiKeySavedPlaceholder")
            : optionalLocal || isLoopbackUrl(baseUrl)
              ? t("optional")
              : t("voiceApiKeyPlaceholder")
        }
        disabled={saving}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
      <small>{t("secureStorage")}</small>
    </label>
  );
}

export function VoicePurposeRow({
  title,
  hint,
  triggerLabel,
  triggerTitle,
  loading,
  ready,
  selectId,
  rowVariant,
  showPlaceholder,
  onOpen,
}: {
  readonly title: string;
  readonly hint: string;
  readonly triggerLabel: string;
  readonly triggerTitle: string;
  readonly loading: boolean;
  readonly ready: boolean;
  readonly selectId: "voice-input" | "voice-output";
  readonly rowVariant: "input" | "output";
  readonly showPlaceholder?: boolean;
  readonly onOpen: () => void;
}): ReactNode {
  const rowAttrs =
    rowVariant === "input" ? { "data-ui-voice-row": "" } : { "data-ui-voice-output-row": "" };
  const triggerAttrs =
    rowVariant === "input"
      ? {
          "data-ui-voice-trigger": "",
          "data-ui-voice-readiness": ready ? "ready" : "unready",
          ...(showPlaceholder ? { "data-placeholder": "" } : {}),
        }
      : {
          "data-ui-voice-output-trigger": "",
          "data-ui-voice-output-readiness": ready ? "ready" : "unready",
        };
  return (
    <div className={`${settings["settings-row"]} ${styles.purposeRow}`} {...rowAttrs}>
      <span className={settings["settings-row-copy"]}>
        <strong>{title}</strong>
        <small>{hint}</small>
      </span>
      <button
        type="button"
        className={selectStyles.trigger}
        aria-label={title}
        title={triggerTitle}
        data-variant="compact"
        data-ui-select={selectId}
        {...triggerAttrs}
        disabled={loading}
        onClick={onOpen}
      >
        <span className={selectStyles.value}>
          {!loading && ready ? <span className={styles.voiceReadyDot} aria-hidden="true" /> : null}
          <span>{triggerLabel}</span>
        </span>
        <ChevronRight className={selectStyles.icon} size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
