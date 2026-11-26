import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import type {
  AudioSpeechConfigSnapshot,
  AudioSpeechMode,
  Client,
} from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import {
  CheckCircle2,
  ChevronRight,
  Laptop,
  ProviderEndpoint,
  Volume2,
} from "../icons/index.js";
import { SPEECH_SPEED_STEPS, useSpeechPlayback } from "../conversation/speech-playback.js";
import { Disclosure, DisclosureTrigger } from "../primitives/disclosure.js";
import { EditorDialog } from "../primitives/editor-dialog.js";
import { Segmented } from "../primitives/segmented.js";
import selectStyles from "../primitives/select.module.css";
import buttons from "../primitives/styles.module.css";
import { Switch } from "../primitives/switch.js";
import { StatusToast } from "../primitives/toast.js";
import { ProviderMark } from "./provider-mark.js";
import settings from "./styles.module.css";
import styles from "./model-settings.module.css";

type SpeechPresetId = "siliconflow" | "openai" | "local" | "custom";

interface SpeechPreset {
  readonly id: SpeechPresetId;
  readonly labelKey:
    | "voicePresetSiliconFlow"
    | "voicePresetOpenAI"
    | "voicePresetLocal"
    | "voicePresetCustom";
  readonly subtitleKey?: "voicePresetLocalSub" | "voicePresetCustomSub";
  readonly subtitleLiteral?: string;
  readonly baseUrl: string;
  readonly modelId: string;
  readonly voice: string;
}

const SPEECH_PRESETS: readonly SpeechPreset[] = [
  {
    id: "siliconflow",
    labelKey: "voicePresetSiliconFlow",
    subtitleLiteral: "CosyVoice2",
    baseUrl: "https://api.siliconflow.cn/v1",
    modelId: "FunAudioLLM/CosyVoice2-0.5B",
    voice: "FunAudioLLM/CosyVoice2-0.5B:alex",
  },
  {
    id: "openai",
    labelKey: "voicePresetOpenAI",
    subtitleLiteral: "GPT-4o Mini TTS",
    baseUrl: "https://api.openai.com/v1",
    modelId: "gpt-4o-mini-tts",
    voice: "alloy",
  },
  {
    id: "local",
    labelKey: "voicePresetLocal",
    subtitleKey: "voicePresetLocalSub",
    baseUrl: "http://127.0.0.1:8880/v1",
    modelId: "kokoro",
    voice: "af_bella",
  },
  {
    id: "custom",
    labelKey: "voicePresetCustom",
    subtitleKey: "voicePresetCustomSub",
    baseUrl: "",
    modelId: "",
    voice: "alloy",
  },
];

function urlOrigin(value?: string): string | undefined {
  if (!value) return undefined;
  try {
    return new URL(value.trim()).origin;
  } catch {
    return undefined;
  }
}

function sameOrigin(a?: string, b?: string): boolean {
  const originA = urlOrigin(a);
  const originB = urlOrigin(b);
  return originA !== undefined && originA === originB;
}

function isLoopbackUrl(value?: string): boolean {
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

function detectPresetId(baseUrl?: string): SpeechPresetId {
  const trimmed = baseUrl?.trim() ?? "";
  if (!trimmed) return "siliconflow";
  if (isLoopbackUrl(trimmed)) return "local";
  const origin = urlOrigin(trimmed);
  for (const preset of SPEECH_PRESETS) {
    if (preset.id === "local" || preset.id === "custom") continue;
    if (origin !== undefined && origin === urlOrigin(preset.baseUrl)) {
      return preset.id;
    }
  }
  return "custom";
}

function shortModelLabel(modelId?: string): string {
  if (!modelId) return "";
  const trimmed = modelId.trim();
  const slash = trimmed.lastIndexOf("/");
  return slash >= 0 && slash < trimmed.length - 1 ? trimmed.slice(slash + 1) : trimmed;
}

function renderPresetMark(id: SpeechPresetId): ReactNode {
  switch (id) {
    case "siliconflow":
      return <ProviderMark presetId="siliconcloud" size={17} />;
    case "openai":
      return <ProviderMark presetId="openai" size={17} />;
    case "local":
      return <Laptop size={16} aria-hidden="true" />;
    case "custom":
      return <ProviderEndpoint size={16} aria-hidden="true" />;
  }
}

export function VoiceOutputPurposeRow({
  client,
  onOpenChange,
}: {
  readonly client: Client;
  readonly onOpenChange?: (open: boolean) => void;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  const speech = useSpeechPlayback();
  const [snapshot, setSnapshot] = useState<AudioSpeechConfigSnapshot>();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<AudioSpeechMode>("browser");
  const [selectedPreset, setSelectedPreset] = useState<SpeechPresetId>("siliconflow");
  const [baseUrl, setBaseUrl] = useState("");
  const [modelId, setModelId] = useState("");
  const [voice, setVoice] = useState("");
  const [speed, setSpeed] = useState<number>(1);
  const [autoSpeak, setAutoSpeak] = useState(false);
  const [credential, setCredential] = useState("");
  const [clearCredential, setClearCredential] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [savedToast, setSavedToast] = useState(false);

  const applyPresetValues = useCallback((presetId: SpeechPresetId) => {
    setSelectedPreset(presetId);
    const preset = SPEECH_PRESETS.find((item) => item.id === presetId);
    if (!preset) return;
    if (preset.id === "custom") {
      setBaseUrl("");
      setModelId("");
      setVoice("alloy");
    } else {
      setBaseUrl(preset.baseUrl);
      setModelId(preset.modelId);
      setVoice(preset.voice);
    }
    setCredential("");
    setClearCredential(false);
    setAdvancedOpen(false);
    setError(undefined);
  }, []);

  const hydrateDraft = useCallback((next?: AudioSpeechConfigSnapshot) => {
    const savedMode = next?.config.mode ?? "browser";
    setMode(savedMode);
    const nextBaseUrl = next?.config.baseUrl ?? "";
    const nextModelId = next?.config.modelId ?? "";
    const nextVoice = next?.config.voice ?? "";
    const detected = detectPresetId(nextBaseUrl);
    setSelectedPreset(detected);
    if (savedMode === "custom" && nextBaseUrl.length > 0) {
      setBaseUrl(nextBaseUrl);
      setModelId(nextModelId);
      setVoice(nextVoice);
    } else {
      const preset = SPEECH_PRESETS.find((item) => item.id === detected) ?? SPEECH_PRESETS[0]!;
      setBaseUrl(preset.baseUrl);
      setModelId(preset.modelId);
      setVoice(nextVoice || preset.voice);
    }
    setSpeed(next?.config.speed ?? 1);
    setAutoSpeak(next?.config.autoSpeakAfterVoiceInput === true);
    setCredential("");
    setClearCredential(false);
    setAdvancedOpen(false);
    setError(undefined);
  }, []);

  useEffect(() => {
    if (!client.readAudioSpeechConfig) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setOpen(false);
    onOpenChange?.(false);
    void client
      .readAudioSpeechConfig()
      .then((next) => {
        if (!active) return;
        setSnapshot(next);
        hydrateDraft(next);
        speech?.syncConfig(next);
      })
      .catch(() => {
        if (active) setError(t("voiceOutputLoadFailed"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [client, hydrateDraft, onOpenChange, t]);

  if (!client.readAudioSpeechConfig || !client.saveAudioSpeechConfig) {
    return null;
  }

  const readiness = snapshot?.readiness;
  const friendlyProvider = (() => {
    if (!readiness?.ready) return "";
    if (readiness.source === "browser") return t("voiceOutputModeBrowser");
    if (readiness.source === "custom") {
      const detected = detectPresetId(snapshot?.config.baseUrl);
      if (detected !== "custom") {
        const preset = SPEECH_PRESETS.find((item) => item.id === detected);
        if (preset) return t(preset.labelKey);
      }
    }
    return readiness.providerLabel ?? "";
  })();

  const readyTargetShort =
    readiness?.source === "browser"
      ? t("voiceOutputModeBrowser")
      : [shortModelLabel(readiness?.modelId), friendlyProvider].filter(Boolean).join(" · ");

  const triggerLabel = loading
    ? t("modelsLoading")
    : readiness?.ready
      ? readyTargetShort || t("voiceOutputModeBrowser")
      : t("notConfigured");

  const autoReady = readiness?.ready === true && readiness.engine === "host" && readiness.source !== "custom";
  const hasSavedKeyForOrigin =
    Boolean(snapshot?.config.credentialConfigured) &&
    !clearCredential &&
    sameOrigin(snapshot?.config.baseUrl, baseUrl);
  const isCloudPreset = selectedPreset === "siliconflow" || selectedPreset === "openai";
  const isLocalPreset = selectedPreset === "local";

  function openDialog(): void {
    hydrateDraft(snapshot);
    setOpen(true);
    onOpenChange?.(true);
  }

  function closeDialog(): void {
    if (saving) return;
    speech?.stop();
    setOpen(false);
    onOpenChange?.(false);
  }

  async function handleSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!client.saveAudioSpeechConfig || saving) return;
    setSaving(true);
    setError(undefined);
    try {
      const next = await client.saveAudioSpeechConfig(
        mode === "custom"
          ? {
              mode: "custom",
              baseUrl: baseUrl.trim(),
              modelId: modelId.trim(),
              ...(voice.trim().length > 0 ? { voice: voice.trim() } : {}),
              speed,
              autoSpeakAfterVoiceInput: autoSpeak,
              ...(credential.trim().length > 0 ? { credential: credential.trim() } : {}),
              ...(clearCredential ? { clearCredential: true } : {}),
            }
          : {
              mode,
              ...(mode === "auto" && voice.trim().length > 0 ? { voice: voice.trim() } : {}),
              speed,
              autoSpeakAfterVoiceInput: autoSpeak,
            },
      );
      setSnapshot(next);
      hydrateDraft(next);
      speech?.syncConfig(next);
      setOpen(false);
      onOpenChange?.(false);
      setSavedToast(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("voiceOutputSaveFailed"));
    } finally {
      setSaving(false);
    }
  }

  const speedOptions = SPEECH_SPEED_STEPS.map((step) => ({
    value: String(step),
    label: `${step}×`,
  }));

  const apiKeyField = (optionalLocal: boolean) => (
    <label>
      <span className={styles.voiceLabelRow}>
        <span>{t("apiKey")}</span>
        {hasSavedKeyForOrigin ? (
          <>
            <span className={styles.voiceSavedTag}>{t("saved")}</span>
            <button
              type="button"
              className={styles.voiceInlineLink}
              data-ui-voice-output-clear-key
              disabled={saving}
              onClick={() => {
                setCredential("");
                setClearCredential(true);
              }}
            >
              {t("voiceClearKey")}
            </button>
          </>
        ) : null}
      </span>
      <input
        name="voice-output-api-key"
        type="password"
        autoComplete="off"
        spellCheck={false}
        value={credential}
        placeholder={
          hasSavedKeyForOrigin
            ? t("voiceApiKeySavedPlaceholder")
            : optionalLocal || isLoopbackUrl(baseUrl)
              ? t("optional")
              : t("voiceApiKeyPlaceholder")
        }
        disabled={saving}
        onChange={(event) => {
          setCredential(event.currentTarget.value);
          if (event.currentTarget.value.length > 0) setClearCredential(false);
        }}
      />
      <small>{t("secureStorage")}</small>
    </label>
  );

  return (
    <>
      <div className={`${settings["settings-row"]} ${styles.purposeRow}`} data-ui-voice-output-row>
        <span className={settings["settings-row-copy"]}>
          <strong>{t("voiceOutputTitle")}</strong>
          <small>{t("voiceOutputPurposeHint")}</small>
        </span>
        <button
          type="button"
          className={selectStyles.trigger}
          aria-label={t("voiceOutputTitle")}
          title={triggerLabel}
          data-variant="compact"
          data-ui-select="voice-output"
          data-ui-voice-output-trigger
          data-ui-voice-output-readiness={readiness?.ready ? "ready" : "unready"}
          disabled={loading}
          onClick={openDialog}
        >
          <span className={selectStyles.value}>
            {!loading && readiness?.ready ? (
              <span className={styles.voiceReadyDot} aria-hidden="true" />
            ) : null}
            <span>{triggerLabel}</span>
          </span>
          <ChevronRight className={selectStyles.icon} size={14} aria-hidden="true" />
        </button>
      </div>

      {open ? (
        <EditorDialog
          title={t("voiceOutputTitle")}
          closeLabel={t("close")}
          busy={saving}
          onClose={closeDialog}
        >
          <form
            className={styles.form}
            data-ui-voice-output-settings
            onSubmit={(event) => void handleSubmit(event)}
          >
            <Segmented<AudioSpeechMode>
              block
              label={t("voiceOutputTitle")}
              value={mode}
              disabled={saving}
              preference="voice-output-mode"
              options={[
                { value: "browser", label: t("voiceOutputModeBrowser") },
                { value: "auto", label: t("voiceOutputModeAuto") },
                { value: "custom", label: t("voiceOutputModeCustom") },
              ]}
              onChange={(next) => {
                setMode(next);
                if (next === "custom" && baseUrl.trim().length === 0) {
                  applyPresetValues("siliconflow");
                }
                setError(undefined);
              }}
            />

            {mode === "browser" ? (
              <div className={styles.voiceAutoCard} data-ready="true" data-ui-voice-output-browser>
                <span className={styles.voiceAutoMark} aria-hidden="true">
                  <Volume2 size={18} />
                </span>
                <span className={styles.voiceAutoCopy}>
                  <strong>{t("voiceOutputBrowserTitle")}</strong>
                  <small>{t("voiceOutputBrowserDetail")}</small>
                </span>
              </div>
            ) : mode === "auto" ? (
              <>
                <div
                  className={styles.voiceAutoCard}
                  data-ready={autoReady ? "true" : "false"}
                  data-ui-voice-output-auto-status={autoReady ? "ready" : "unready"}
                >
                  <span className={styles.voiceAutoMark} aria-hidden="true">
                    {autoReady ? <CheckCircle2 size={18} /> : <Volume2 size={18} />}
                  </span>
                  <span className={styles.voiceAutoCopy}>
                    <strong>{autoReady ? t("voiceAutoReadyTitle") : t("voiceAutoEmptyTitle")}</strong>
                    <small>
                      {autoReady
                        ? t("voiceOutputAutoReadyDetail", { target: readyTargetShort })
                        : t("voiceOutputAutoEmptyDetail")}
                    </small>
                  </span>
                </div>
                <label>
                  <span>{t("voiceOutputVoiceLabel")}</span>
                  <input
                    name="voice-output-voice"
                    type="text"
                    autoComplete="off"
                    value={voice}
                    placeholder={t("voiceOutputVoicePlaceholder")}
                    disabled={saving}
                    onChange={(event) => setVoice(event.currentTarget.value)}
                  />
                </label>
              </>
            ) : (
              <>
                <fieldset className={styles.presetField}>
                  <legend>{t("voiceServiceLabel")}</legend>
                  <div
                    className={styles.voicePresetGrid}
                    role="radiogroup"
                    aria-label={t("voiceServiceLabel")}
                  >
                    {SPEECH_PRESETS.map((preset) => {
                      const active = selectedPreset === preset.id;
                      const subtitle = preset.subtitleKey ? t(preset.subtitleKey) : preset.subtitleLiteral;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          className={styles.voicePresetCard}
                          data-ui-voice-output-preset={preset.id}
                          disabled={saving}
                          onClick={() => applyPresetValues(preset.id)}
                        >
                          <span className={styles.voicePresetMark}>
                            {renderPresetMark(preset.id)}
                          </span>
                          <strong>{t(preset.labelKey)}</strong>
                          {subtitle ? <small>{subtitle}</small> : null}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>

                <div className={styles.voiceFieldsPanel}>
                  {isCloudPreset ? (
                    <>
                      {apiKeyField(false)}
                      <label>
                        <span>{t("voiceOutputVoiceLabel")}</span>
                        <input
                          name="voice-output-voice"
                          type="text"
                          autoComplete="off"
                          value={voice}
                          placeholder={t("voiceOutputVoicePlaceholder")}
                          disabled={saving}
                          onChange={(event) => setVoice(event.currentTarget.value)}
                        />
                      </label>
                      <Disclosure
                        className={`${styles.advanced} ${styles.voiceAdvanced}`}
                        disabled={saving}
                        open={advancedOpen}
                        onOpenChange={setAdvancedOpen}
                      >
                        <DisclosureTrigger className={styles.advancedTrigger} type="button">
                          <span>{t("advancedOptions")}</span>
                          <span className={styles.voiceAdvancedMeta}>
                            <span>{shortModelLabel(modelId)}</span>
                            <ChevronRight size={16} />
                          </span>
                        </DisclosureTrigger>
                        <div className={styles.advancedFields}>
                          <div className={styles.voiceFieldPair}>
                            <label>
                              <span>{t("baseUrl")}</span>
                              <input
                                name="voice-output-base-url"
                                type="url"
                                autoComplete="off"
                                value={baseUrl}
                                placeholder="https://api.example.com/v1"
                                disabled={saving}
                                onChange={(event) => setBaseUrl(event.currentTarget.value)}
                              />
                            </label>
                            <label>
                              <span>{t("modelId")}</span>
                              <input
                                name="voice-output-model-id"
                                type="text"
                                autoComplete="off"
                                value={modelId}
                                placeholder="FunAudioLLM/CosyVoice2-0.5B"
                                disabled={saving}
                                onChange={(event) => setModelId(event.currentTarget.value)}
                              />
                            </label>
                          </div>
                        </div>
                      </Disclosure>
                    </>
                  ) : (
                    <>
                      <div className={styles.voiceFieldPair}>
                        <label>
                          <span>{t("baseUrl")}</span>
                          <input
                            name="voice-output-base-url"
                            type="url"
                            autoComplete="off"
                            value={baseUrl}
                            placeholder={isLocalPreset ? "http://127.0.0.1:8880/v1" : "https://api.example.com/v1"}
                            disabled={saving}
                            onChange={(event) => setBaseUrl(event.currentTarget.value)}
                          />
                        </label>
                        <label>
                          <span>{t("modelId")}</span>
                          <input
                            name="voice-output-model-id"
                            type="text"
                            autoComplete="off"
                            value={modelId}
                            placeholder={isLocalPreset ? "kokoro" : "tts-1"}
                            disabled={saving}
                            onChange={(event) => setModelId(event.currentTarget.value)}
                          />
                        </label>
                      </div>
                      <label>
                        <span>{t("voiceOutputVoiceLabel")}</span>
                        <input
                          name="voice-output-voice"
                          type="text"
                          autoComplete="off"
                          value={voice}
                          placeholder={t("voiceOutputVoicePlaceholder")}
                          disabled={saving}
                          onChange={(event) => setVoice(event.currentTarget.value)}
                        />
                      </label>
                      {apiKeyField(isLocalPreset)}
                    </>
                  )}
                </div>
              </>
            )}

            <div className={styles.voiceField}>
              <span>{t("voiceOutputSpeedLabel")}</span>
              <Segmented
                block
                label={t("voiceOutputSpeedLabel")}
                value={String(speed)}
                disabled={saving}
                preference="voice-output-speed"
                options={speedOptions}
                onChange={(next) => setSpeed(Number(next))}
              />
            </div>

            <label className={styles.capabilityRow}>
              <span className={settings["settings-row-copy"]}>
                <strong>{t("voiceOutputAutoSpeak")}</strong>
                <small>{t("voiceOutputAutoSpeakHint")}</small>
              </span>
              <Switch
                name="voice-output-auto-speak"
                checked={autoSpeak}
                disabled={saving}
                onChange={(event) => setAutoSpeak(event.currentTarget.checked)}
              />
            </label>

            <footer className={styles.actions} data-ui-form-actions>
              {error ? (
                <p className={styles.error} role="alert" data-ui-voice-output-settings-error>
                  {error}
                </p>
              ) : null}
              {speech?.supported ? (
                <button
                  type="button"
                  className={`${buttons.button} ${styles.testButton}`}
                  data-variant="quiet"
                  data-ui-action="preview-voice-output"
                  disabled={saving}
                  onClick={() => speech.speak("__voice_output_preview__", t("voiceOutputPreviewSample"))}
                >
                  <Volume2 size={14} aria-hidden="true" />
                  <span>{t("voiceOutputPreview")}</span>
                </button>
              ) : null}
              <button
                type="button"
                className={buttons.button}
                data-variant="quiet"
                disabled={saving}
                onClick={closeDialog}
              >
                {t("cancel")}
              </button>
              <button
                type="submit"
                className={buttons.button}
                data-variant="primary"
                data-ui-action="save-voice-output-settings"
                disabled={saving}
              >
                {saving ? t("voiceSaving") : t("saveModelChanges")}
              </button>
            </footer>
          </form>
        </EditorDialog>
      ) : null}

      {savedToast ? (
        <StatusToast
          message={t("voiceOutputSaved")}
          onDismiss={() => setSavedToast(false)}
          dataAttr="data-ui-voice-output-status"
        />
      ) : null}
    </>
  );
}
