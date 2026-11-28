import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type {
  AudioTranscriptionConfigSnapshot,
  AudioTranscriptionMode,
  AudioTranscriptionProtocol,
  Client,
} from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { AudioLines, CheckCircle2, ChevronRight } from "../icons/index.js";
import { Disclosure, DisclosureTrigger } from "../primitives/disclosure.js";
import { EditorDialog } from "../primitives/editor-dialog.js";
import { Segmented } from "../primitives/segmented.js";
import buttons from "../primitives/styles.module.css";
import { StatusToast } from "../primitives/toast.js";
import styles from "./model-settings.module.css";
import {
  detectPresetByOrigin,
  renderVoicePresetMark,
  sameOrigin,
  shortModelLabel,
  VoiceApiKeyField,
  VoicePurposeRow,
} from "./voice-card-shared.js";

type VoicePresetId = "siliconflow" | "groq" | "openai" | "gemini" | "local" | "custom";

interface VoicePreset {
  readonly id: VoicePresetId;
  readonly labelKey:
    | "voicePresetSiliconFlow"
    | "voicePresetGroq"
    | "voicePresetOpenAI"
    | "voicePresetGemini"
    | "voicePresetLocal"
    | "voicePresetCustom";
  readonly subtitleKey?: "voicePresetLocalSub" | "voicePresetCustomSub";
  readonly subtitleLiteral?: string;
  readonly protocol: AudioTranscriptionProtocol;
  readonly baseUrl: string;
  readonly modelId: string;
}

const VOICE_PRESETS: readonly VoicePreset[] = [
  {
    id: "siliconflow",
    labelKey: "voicePresetSiliconFlow",
    subtitleLiteral: "SenseVoice",
    protocol: "openai-compatible",
    baseUrl: "https://api.siliconflow.cn/v1",
    modelId: "FunAudioLLM/SenseVoiceSmall",
  },
  {
    id: "groq",
    labelKey: "voicePresetGroq",
    subtitleLiteral: "Whisper V3 Turbo",
    protocol: "openai-compatible",
    baseUrl: "https://api.groq.com/openai/v1",
    modelId: "whisper-large-v3-turbo",
  },
  {
    id: "openai",
    labelKey: "voicePresetOpenAI",
    subtitleLiteral: "GPT Transcribe",
    protocol: "openai-compatible",
    baseUrl: "https://api.openai.com/v1",
    modelId: "gpt-transcribe",
  },
  {
    id: "gemini",
    labelKey: "voicePresetGemini",
    subtitleLiteral: "Gemini 3.5 Transcribe",
    protocol: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com",
    modelId: "gemini-3.5-transcribe",
  },
  {
    id: "local",
    labelKey: "voicePresetLocal",
    subtitleKey: "voicePresetLocalSub",
    protocol: "openai-compatible",
    baseUrl: "http://127.0.0.1:8000/v1",
    modelId: "whisper-1",
  },
  {
    id: "custom",
    labelKey: "voicePresetCustom",
    subtitleKey: "voicePresetCustomSub",
    protocol: "openai-compatible",
    baseUrl: "",
    modelId: "",
  },
];

function detectPresetId(
  protocol?: AudioTranscriptionProtocol,
  baseUrl?: string,
): VoicePresetId {
  const detected = detectPresetByOrigin(VOICE_PRESETS, baseUrl);
  if (detected !== "custom") return detected;
  if (protocol === "gemini" && (baseUrl?.trim() ?? "").includes("googleapis.com")) return "gemini";
  return "custom";
}

export function VoiceInputPurposeRow({
  client,
  onOpenChange,
  openRequestId,
}: {
  readonly client: Client;
  readonly onOpenChange?: (open: boolean) => void;
  readonly openRequestId?: number;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  const [snapshot, setSnapshot] = useState<AudioTranscriptionConfigSnapshot>();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<AudioTranscriptionMode>("auto");
  const [selectedPreset, setSelectedPreset] = useState<VoicePresetId>("siliconflow");
  const [protocol, setProtocol] = useState<AudioTranscriptionProtocol>("openai-compatible");
  const [baseUrl, setBaseUrl] = useState("");
  const [modelId, setModelId] = useState("");
  const [credential, setCredential] = useState("");
  const [clearCredential, setClearCredential] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [savedToast, setSavedToast] = useState(false);
  const handledRequestId = useRef<number | undefined>(undefined);

  const applyPresetValues = useCallback((presetId: VoicePresetId) => {
    setSelectedPreset(presetId);
    const preset = VOICE_PRESETS.find((item) => item.id === presetId);
    if (!preset) return;
    if (preset.id === "custom") {
      setProtocol("openai-compatible");
      setBaseUrl("");
      setModelId("");
    } else {
      setProtocol(preset.protocol);
      setBaseUrl(preset.baseUrl);
      setModelId(preset.modelId);
    }
    setCredential("");
    setClearCredential(false);
    setAdvancedOpen(false);
    setError(undefined);
  }, []);

  const hydrateDraft = useCallback(
    (next?: AudioTranscriptionConfigSnapshot, preferCustomWhenUnready = false) => {
      const savedMode = next?.config.mode ?? "auto";
      const ready = next?.readiness.ready === true;
      if (preferCustomWhenUnready && savedMode === "auto" && !ready) {
        setMode("custom");
        applyPresetValues("siliconflow");
        return;
      }
      setMode(savedMode);
      const nextProtocol = next?.config.protocol ?? "openai-compatible";
      const nextBaseUrl = next?.config.baseUrl ?? "";
      const nextModelId = next?.config.modelId ?? "";
      const detected = detectPresetId(nextProtocol, nextBaseUrl);
      setSelectedPreset(detected);
      if (savedMode === "custom" && nextBaseUrl.length > 0) {
        setProtocol(nextProtocol);
        setBaseUrl(nextBaseUrl);
        setModelId(nextModelId);
      } else {
        const preset = VOICE_PRESETS.find((item) => item.id === detected) ?? VOICE_PRESETS[0]!;
        setProtocol(preset.protocol);
        setBaseUrl(preset.baseUrl);
        setModelId(preset.modelId);
      }
      setCredential("");
      setClearCredential(false);
      setAdvancedOpen(false);
      setError(undefined);
    },
    [applyPresetValues],
  );

  useEffect(() => {
    if (!client.readAudioTranscriptionConfig) {
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setOpen(false);
    onOpenChange?.(false);
    void client
      .readAudioTranscriptionConfig()
      .then((next) => {
        if (!active) return;
        setSnapshot(next);
        hydrateDraft(next);
      })
      .catch(() => {
        if (active) setError(t("voiceLoadFailed"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [client, hydrateDraft, onOpenChange, t]);

  useEffect(() => {
    if (openRequestId === undefined || loading || handledRequestId.current === openRequestId) {
      return;
    }
    handledRequestId.current = openRequestId;
    hydrateDraft(snapshot, true);
    setOpen(true);
    onOpenChange?.(true);
  }, [openRequestId, loading, snapshot, hydrateDraft, onOpenChange]);

  if (!client.readAudioTranscriptionConfig || !client.saveAudioTranscriptionConfig) {
    return null;
  }

  const readiness = snapshot?.readiness;
  const friendlyProvider = (() => {
    if (!readiness?.ready) return "";
    if (readiness.source === "custom") {
      const detected = detectPresetId(snapshot?.config.protocol, snapshot?.config.baseUrl);
      if (detected !== "custom") {
        const preset = VOICE_PRESETS.find((item) => item.id === detected);
        if (preset) return t(preset.labelKey);
      }
    }
    return readiness.providerLabel ?? "";
  })();

  const readyTargetShort = [shortModelLabel(readiness?.modelId), friendlyProvider]
    .filter(Boolean)
    .join(" · ");
  const readyTargetFull = [readiness?.modelId, friendlyProvider].filter(Boolean).join(" · ");

  const triggerLabel = loading
    ? t("modelsLoading")
    : readiness?.ready
      ? readyTargetShort || t("voiceModeAuto")
      : t("notConfigured");

  const autoReady = readiness?.ready === true && readiness.source !== "custom";
  const hasSavedKeyForOrigin =
    Boolean(snapshot?.config.credentialConfigured) &&
    !clearCredential &&
    sameOrigin(snapshot?.config.baseUrl, baseUrl);

  const isCloudPreset =
    selectedPreset === "siliconflow" ||
    selectedPreset === "groq" ||
    selectedPreset === "openai" ||
    selectedPreset === "gemini";
  const isLocalPreset = selectedPreset === "local";
  const isCustomPreset = selectedPreset === "custom";

  function openDialog(): void {
    hydrateDraft(snapshot);
    setOpen(true);
    onOpenChange?.(true);
  }

  function closeDialog(): void {
    if (saving) return;
    setOpen(false);
    onOpenChange?.(false);
  }

  function switchToCustomSetup(): void {
    setMode("custom");
    if (baseUrl.trim().length === 0) {
      applyPresetValues("siliconflow");
    }
    setError(undefined);
  }

  async function handleSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!client.saveAudioTranscriptionConfig || saving) return;
    setSaving(true);
    setError(undefined);
    try {
      const next = await client.saveAudioTranscriptionConfig(
        mode === "auto"
          ? { mode: "auto" }
          : {
              mode: "custom",
              protocol,
              baseUrl: baseUrl.trim(),
              modelId: modelId.trim(),
              ...(credential.trim().length > 0 ? { credential: credential.trim() } : {}),
              ...(clearCredential ? { clearCredential: true } : {}),
            },
      );
      setSnapshot(next);
      hydrateDraft(next);
      setOpen(false);
      onOpenChange?.(false);
      setSavedToast(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("voiceSaveFailed"));
    } finally {
      setSaving(false);
    }
  }

  const apiKeyField = (optionalLocal: boolean) => (
    <VoiceApiKeyField
      name="voice-api-key"
      clearAttr="data-ui-voice-clear-key"
      value={credential}
      baseUrl={baseUrl}
      optionalLocal={optionalLocal}
      hasSavedKeyForOrigin={hasSavedKeyForOrigin}
      saving={saving}
      onChange={(nextValue) => {
        setCredential(nextValue);
        if (nextValue.length > 0) setClearCredential(false);
      }}
      onClear={() => {
        setCredential("");
        setClearCredential(true);
      }}
    />
  );

  const protocolField = (
    <div className={styles.voiceField}>
      <span>{t("voiceProtocolLabel")}</span>
      <Segmented<AudioTranscriptionProtocol>
        block
        label={t("voiceProtocolLabel")}
        value={protocol}
        disabled={saving}
        preference="voice-protocol"
        options={[
          { value: "openai-compatible", label: t("voiceProtocolOpenAI") },
          { value: "gemini", label: t("voiceProtocolGemini") },
        ]}
        onChange={(next) => {
          setProtocol(next);
          if (next === "gemini" && baseUrl.trim().length === 0) {
            setBaseUrl("https://generativelanguage.googleapis.com");
            if (modelId.trim().length === 0) setModelId("gemini-3.5-transcribe");
          }
        }}
      />
    </div>
  );

  const baseUrlField = (
    <label>
      <span>{t("baseUrl")}</span>
      <input
        name="voice-base-url"
        type="url"
        autoComplete="off"
        value={baseUrl}
        placeholder={isLocalPreset ? "http://127.0.0.1:8000/v1" : "https://api.example.com/v1"}
        disabled={saving}
        onChange={(event) => setBaseUrl(event.currentTarget.value)}
      />
    </label>
  );

  const modelIdField = (
    <label>
      <span>{t("modelId")}</span>
      <input
        name="voice-model-id"
        type="text"
        autoComplete="off"
        value={modelId}
        placeholder={isLocalPreset ? "whisper-1" : "FunAudioLLM/SenseVoiceSmall"}
        disabled={saving}
        onChange={(event) => setModelId(event.currentTarget.value)}
      />
    </label>
  );

  const fieldGroupKey = isCloudPreset ? "cloud" : isLocalPreset ? "local" : "custom";

  return (
    <>
      <VoicePurposeRow
        title={t("voiceInputTitle")}
        hint={t("voiceInputPurposeHint")}
        triggerLabel={triggerLabel}
        triggerTitle={readyTargetFull || triggerLabel}
        loading={loading}
        ready={readiness?.ready === true}
        selectId="voice-input"
        rowVariant="input"
        showPlaceholder={!loading && !readiness?.ready}
        onOpen={openDialog}
      />

      {open ? (
        <EditorDialog
          title={t("voiceInputTitle")}
          closeLabel={t("close")}
          busy={saving}
          onClose={closeDialog}
        >
          <form
            className={styles.form}
            data-ui-voice-settings
            onSubmit={(event) => void handleSubmit(event)}
          >
            <Segmented<AudioTranscriptionMode>
              block
              label={t("voiceInputTitle")}
              value={mode}
              disabled={saving}
              preference="voice-mode"
              options={[
                { value: "auto", label: t("voiceModeAuto") },
                { value: "custom", label: t("voiceModeCustom") },
              ]}
              onChange={(next) => {
                if (next === "custom") {
                  switchToCustomSetup();
                } else {
                  setMode("auto");
                  setError(undefined);
                }
              }}
            />

            {mode === "auto" ? (
              <div
                className={styles.voiceAutoCard}
                data-ready={autoReady ? "true" : "false"}
                data-ui-voice-auto-status={autoReady ? "ready" : "unready"}
              >
                <span className={styles.voiceAutoMark} aria-hidden="true">
                  {autoReady ? <CheckCircle2 size={18} /> : <AudioLines size={18} />}
                </span>
                <span className={styles.voiceAutoCopy}>
                  <strong>
                    {autoReady ? t("voiceAutoReadyTitle") : t("voiceAutoEmptyTitle")}
                  </strong>
                  <small>
                    {autoReady
                      ? t("voiceAutoReadyDetail", { target: readyTargetShort })
                      : t("voiceAutoEmptyDetail")}
                  </small>
                </span>
                {!autoReady ? (
                  <button
                    type="button"
                    className={`${buttons.button} ${styles.voiceAutoAction}`}
                    data-size="compact"
                    data-ui-action="voice-switch-custom"
                    disabled={saving}
                    onClick={switchToCustomSetup}
                  >
                    {t("voiceSetupCustomAction")}
                  </button>
                ) : null}
              </div>
            ) : (
              <>
                <fieldset className={styles.presetField}>
                  <legend>{t("voiceServiceLabel")}</legend>
                  <div
                    className={styles.voicePresetGrid}
                    role="radiogroup"
                    aria-label={t("voiceServiceLabel")}
                  >
                    {VOICE_PRESETS.map((preset, index) => {
                      const active = selectedPreset === preset.id;
                      const subtitle = preset.subtitleKey
                        ? t(preset.subtitleKey)
                        : preset.subtitleLiteral;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          tabIndex={active ? 0 : -1}
                          className={styles.voicePresetCard}
                          data-ui-voice-preset={preset.id}
                          disabled={saving}
                          onKeyDown={(event) => {
                            const nextIndex =
                              event.key === "Home"
                                ? 0
                                : event.key === "End"
                                  ? VOICE_PRESETS.length - 1
                                  : event.key === "ArrowRight" || event.key === "ArrowDown"
                                    ? (index + 1) % VOICE_PRESETS.length
                                    : event.key === "ArrowLeft" || event.key === "ArrowUp"
                                      ? (index + VOICE_PRESETS.length - 1) % VOICE_PRESETS.length
                                      : undefined;
                            if (nextIndex === undefined || event.nativeEvent.isComposing) return;
                            event.preventDefault();
                            applyPresetValues(VOICE_PRESETS[nextIndex]!.id);
                            event.currentTarget.parentElement
                              ?.querySelectorAll<HTMLButtonElement>('button[role="radio"]')
                              [nextIndex]?.focus();
                          }}
                          onClick={() => applyPresetValues(preset.id)}
                        >
                          <span className={styles.voicePresetMark}>
                            {renderVoicePresetMark(preset.id)}
                          </span>
                          <strong>{t(preset.labelKey)}</strong>
                          {subtitle ? <small>{subtitle}</small> : null}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>

                <div key={fieldGroupKey} className={styles.voiceFieldsPanel}>
                  {isCloudPreset ? (
                    <>
                      {apiKeyField(false)}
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
                            {baseUrlField}
                            {modelIdField}
                          </div>
                        </div>
                      </Disclosure>
                    </>
                  ) : isLocalPreset ? (
                    <>
                      <div className={styles.voiceFieldPair}>
                        {baseUrlField}
                        {modelIdField}
                      </div>
                      <Disclosure
                        className={`${styles.advanced} ${styles.voiceAdvanced}`}
                        disabled={saving}
                        open={advancedOpen}
                        onOpenChange={setAdvancedOpen}
                      >
                        <DisclosureTrigger className={styles.advancedTrigger} type="button">
                          <span>{t("advancedOptions")}</span>
                          <ChevronRight size={16} />
                        </DisclosureTrigger>
                        <div className={styles.advancedFields}>{apiKeyField(true)}</div>
                      </Disclosure>
                    </>
                  ) : isCustomPreset ? (
                    <>
                      {protocolField}
                      <div className={styles.voiceFieldPair}>
                        {baseUrlField}
                        {modelIdField}
                      </div>
                      {apiKeyField(false)}
                    </>
                  ) : null}
                </div>
              </>
            )}

            <footer className={styles.actions} data-ui-form-actions>
              {error ? (
                <p className={styles.error} role="alert" data-ui-voice-settings-error>
                  {error}
                </p>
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
                data-ui-action="save-voice-settings"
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
          message={t("voiceSaved")}
          onDismiss={() => setSavedToast(false)}
          dataAttr="data-ui-voice-status"
        />
      ) : null}
    </>
  );
}
