import { useEffect, useRef, useState, type ReactNode, type FormEvent } from "react";
import type { ProviderConnectionCommand, ProviderModelConfiguration, ProviderModelOverrides } from "@wanex/assistant/provider-configuration";
import type { Client, DiscoveredLocalProviderServer, Provider, ProviderPresetId } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { EditorDialog } from "../primitives/editor-dialog.js";
import { Select } from "../primitives/select.js";
import { Switch } from "../primitives/switch.js";
import { Disclosure, DisclosureTrigger } from "../primitives/disclosure.js";
import { ChevronRight } from "../icons/index.js";
import { SettingsConfirmation } from "./confirmation.js";
import { ProviderMark } from "./provider-mark.js";
import { modelReasoning, modelFlags, modelName, presetName, providerPresets } from "./model-presentation.js";
import buttons from "../primitives/styles.module.css";
import styles from "./model-settings.module.css";

const LOCAL_OPENAI_PRESETS = [
  { id: "ollama", label: "Ollama", baseUrl: "http://127.0.0.1:11434/v1", placeholderKey: "ollama" },
  { id: "lm-studio", label: "LM Studio", baseUrl: "http://127.0.0.1:1234/v1", placeholderKey: "lm-studio" },
  { id: "vllm", label: "vLLM", baseUrl: "http://127.0.0.1:8000/v1", placeholderKey: "vllm" },
] as const;

const LOCAL_PLACEHOLDER_KEYS = new Set<string>(LOCAL_OPENAI_PRESETS.map(item => item.placeholderKey));

function isLoopbackBaseUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "::1" || url.hostname === "[::1]";
  } catch {
    return false;
  }
}

export type ModelEditorState = { readonly kind: "connect"; readonly preset: ProviderPresetId; readonly connectionId: string }
  | { readonly kind: "credential"; readonly provider: Provider }
  | { readonly kind: "add"; readonly provider: Provider }
  | { readonly kind: "model"; readonly provider: Provider; readonly model: ProviderModelConfiguration };

export function ModelSettingsDialog({ editor, busy, failed, failureCode, save, close, onTestConnection, onDiscoverLocal }: {
  readonly editor: ModelEditorState; readonly busy: boolean; readonly failed: boolean; readonly failureCode?: string | undefined;
  readonly save: (command: ProviderConnectionCommand, acknowledged: () => void) => Promise<unknown>;
  readonly close: () => void;
  readonly onTestConnection?: Client["discoverProviderModels"];
  readonly onDiscoverLocal?: Client["discoverLocalProviders"];
}): ReactNode {
  const { t } = useAppTranslation("settings");
  const [preset, setPreset] = useState(editor.kind === "connect" ? editor.preset : "openai" as ProviderPresetId);
  const [baseUrl, setBaseUrl] = useState("");
  const [credential, setCredential] = useState("");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<
    | { readonly kind: "ok"; readonly count: number; readonly latencyMs: number }
    | { readonly kind: "error"; readonly reason: string }
    | undefined
  >(undefined);
  const [localServers, setLocalServers] = useState<readonly DiscoveredLocalProviderServer[]>([]);
  const [scanningLocal, setScanningLocal] = useState(false);
  const [localScanExplicit, setLocalScanExplicit] = useState(false);
  const localScanSeq = useRef(0);
  const localScanAbort = useRef<AbortController | undefined>(undefined);
  const testSeq = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      testSeq.current += 1;
      localScanSeq.current += 1;
      localScanAbort.current?.abort();
    };
  }, []);

  async function runLocalScan(explicit: boolean): Promise<void> {
    if (!onDiscoverLocal) return;
    localScanAbort.current?.abort();
    const controller = new AbortController();
    localScanAbort.current = controller;
    const seq = ++localScanSeq.current;
    setScanningLocal(true);
    if (explicit) setLocalScanExplicit(true);
    try {
      const servers = await onDiscoverLocal({ signal: controller.signal });
      if (!mounted.current || localScanSeq.current !== seq || controller.signal.aborted) return;
      setLocalServers(servers);
    } catch {
      if (!mounted.current || localScanSeq.current !== seq || controller.signal.aborted) return;
      setLocalServers([]);
    } finally {
      if (mounted.current && localScanSeq.current === seq) setScanningLocal(false);
    }
  }

  useEffect(() => {
    if (editor.kind !== "connect" || preset !== "openai-compatible" || !onDiscoverLocal) {
      localScanAbort.current?.abort();
      setScanningLocal(false);
      setLocalScanExplicit(false);
      return;
    }
    void runLocalScan(false);
    return () => {
      localScanAbort.current?.abort();
    };
  }, [editor.kind, preset, onDiscoverLocal]);
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false), busyRef = useRef(false);
  busyRef.current = busy;
  const [discard, setDiscard] = useState(false);
  const opener = useRef<HTMLElement | null>(null), fallback = useRef<HTMLButtonElement | null>(null);
  const [localInvalid, setLocalInvalid] = useState(false);
  const model = editor.kind === "model" ? editor.model : undefined;
  const flags = model ? modelFlags(model) : undefined;
  const [advanced, setAdvanced] = useState(false);
  const [operation, setOperation] = useState<"conversation" | "image.generate">("conversation");
  const [imageProtocol, setImageProtocol] = useState<"openai-images" | "openai-responses-image">("openai-images");
  const conversationModel = model?.catalogModel.operations.includes("conversation") ?? true;
  const [reasoning, setReasoning] = useState(flags?.reasoning ?? false);
  const originalReasoning = model === undefined ? undefined : modelReasoning(model);
  const [reasoningKind, setReasoningKind] = useState(originalReasoning?.kind !== "disabled" ? originalReasoning?.kind ?? (model?.protocol.id === "anthropic-messages" ? "anthropic-budget" : "openai-effort") : "openai-effort");
  const form = useRef<HTMLFormElement>(null);
  function markDirty() { dirtyRef.current = true; setDirty(true); }
  function requestClose() {
    if (busyRef.current) return;
    if (!dirtyRef.current) { setCredential(""); close(); return; }
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDiscard(true);
  }
  function acknowledge() { setCredential(""); dirtyRef.current = false; close(); }
  const allowKeylessLoopback =
    editor.kind === "connect" && preset === "openai-compatible" && isLoopbackBaseUrl(baseUrl);
  const resolvedCredential =
    credential.trim().length > 0
      ? credential
      : allowKeylessLoopback
        ? (LOCAL_OPENAI_PRESETS.find((item) => item.baseUrl === baseUrl.trim())?.placeholderKey ?? "local")
        : credential;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busyRef.current) return;
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? "").trim();
    let command: ProviderConnectionCommand;
    if (editor.kind === "connect") command = { action: "connect", connectionId: editor.connectionId, presetId: preset, credential: resolvedCredential,
      ...(preset === "openai-compatible" ? { baseUrl: text("baseUrl") } : {}) };
    else {
      const inventory = editor.provider.inventory;
      if (!inventory) return;
      const common = { connectionId: editor.provider.connectionId, expectedModelsDigest: inventory.modelsDigest };
      if (editor.kind === "credential") command = { ...common, action: "change-credential", credential, expectedConnectionRevision: inventory.connectionRevision };
      else if (editor.kind === "add") command = { ...common, action: "add-model", modelId: text("modelId"), ...(operation === "conversation" ? {} : { operation, ...(["openai", "openai-compatible"].includes(editor.provider.providerId) ? { imageProtocol } : {}) }) };
      else {
        try {
          const overrides = modelOverrides(data, editor.model, reasoning, reasoningKind);
          command = { ...common, action: "configure-model", endpointId: editor.model.endpointId, overrides };
        } catch { setLocalInvalid(true); return; }
      }
    }
    setLocalInvalid(false);
    void save(command, acknowledge);
  }
  const title = editor.kind === "connect" ? t("connectProvider") : editor.kind === "credential" ? t("changeCredential") : editor.kind === "add" ? t("addModel") : modelName(editor.model);
  const kinds = model?.protocol.id === "anthropic-messages" ? ["anthropic-budget", "anthropic-effort"] : model?.protocol.id === "gemini-generate-content" ? ["gemini-level", "gemini-budget"] : model?.protocol.id === "openai-responses" ? ["openai-effort"] : ["openai-effort", "deepseek-effort"];
  const supportsTest = Boolean(onTestConnection) && (editor.kind === "connect" || editor.kind === "credential");
  const canTest =
    supportsTest &&
    !busy &&
    !testing &&
    (credential.trim().length > 0 || allowKeylessLoopback) &&
    (editor.kind !== "connect" || preset !== "openai-compatible" || baseUrl.trim().length > 0);

  async function runConnectionTest(): Promise<void> {
    if (!onTestConnection || !canTest) return;
    const seq = ++testSeq.current;
    setTesting(true);
    setTestResult(undefined);
    const startedAt = performance.now();
    try {
      const targetPreset: ProviderPresetId =
        editor.kind === "connect"
          ? preset
          : editor.provider.presetId ??
            (providerPresets.includes(editor.provider.providerId as ProviderPresetId)
              ? (editor.provider.providerId as ProviderPresetId)
              : "openai-compatible");
      const targetBaseUrl =
        editor.kind === "connect"
          ? preset === "openai-compatible"
            ? baseUrl.trim()
            : undefined
          : editor.provider.baseUrl;
      const result = await onTestConnection({
        presetId: targetPreset,
        ...(editor.kind === "credential" ? { connectionId: editor.provider.connectionId } : {}),
        ...(targetBaseUrl ? { baseUrl: targetBaseUrl } : {}),
        credential: resolvedCredential,
      });
      if (!mounted.current || testSeq.current !== seq) return;
      const latencyMs = Math.max(1, Math.round(performance.now() - startedAt));
      setTestResult({ kind: "ok", count: result.models.length, latencyMs });
    } catch (err) {
      if (!mounted.current || testSeq.current !== seq) return;
      const message = err instanceof Error ? err.message : "";
      const reason = message.includes("authentication") || message.includes("401") || message.includes("403")
        ? "auth"
        : message.includes("timeout") || message.includes("timed out")
          ? "timeout"
          : "failed";
      setTestResult({ kind: "error", reason });
    } finally {
      if (mounted.current && testSeq.current === seq) setTesting(false);
    }
  }
  return <EditorDialog title={title} closeLabel={t("close")} busy={busy} onClose={requestClose}>
    <form ref={form} className={styles.form} data-ui-provider-form={editor.kind} onSubmit={submit} onChange={() => markDirty()}>
      {editor.kind === "connect" ? <>
        <fieldset className={styles.presetField}><legend>{t("provider")}</legend><div className={styles.presets} role="radiogroup" aria-label={t("provider")}>
          {providerPresets.map((id, index) => <button type="button" role="radio" key={id} aria-checked={preset === id} tabIndex={preset === id ? 0 : -1} disabled={busy} data-ui-provider-preset={id}
            onKeyDown={event => {
              const next = event.key === "Home" ? 0 : event.key === "End" ? providerPresets.length - 1 : event.key === "ArrowRight" || event.key === "ArrowDown" ? (index + 1) % providerPresets.length : event.key === "ArrowLeft" || event.key === "ArrowUp" ? (index + providerPresets.length - 1) % providerPresets.length : undefined;
              if (next === undefined || event.nativeEvent.isComposing) return;
              event.preventDefault();
              setPreset(providerPresets[next]!); setBaseUrl(""); setCredential(""); setTestResult(undefined); markDirty();
              event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('button[role="radio"]')[next]?.focus();
            }}
            onClick={() => { if (id === preset) return; setPreset(id); setBaseUrl(""); setCredential(""); setTestResult(undefined); markDirty(); }}><span className={styles.mark}><ProviderMark presetId={id} /></span>{presetName(id, t)}</button>)}
        </div></fieldset>
        {preset === "openai-compatible" ? (
          <label>
            {t("baseUrl")}
            <input
              name="baseUrl"
              type="url"
              autoComplete="off"
              required
              disabled={busy}
              placeholder="https://example.com/v1"
              maxLength={2048}
              value={baseUrl}
              onChange={event => {
                setBaseUrl(event.target.value);
                setCredential("");
                setTestResult(undefined);
                markDirty();
              }}
            />
            <div className={styles.localPresets} role="group" aria-label={t("localPresets")}>
              <span className={styles.localPresetLabel}>{t("localPresets")}</span>
              {LOCAL_OPENAI_PRESETS.map(item => {
                const detected = localServers.find((server) => server.id === item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={styles.localPresetChip}
                    data-ui-local-provider-preset={item.id}
                    data-detected={detected ? "true" : undefined}
                    aria-pressed={baseUrl.trim() === item.baseUrl}
                    disabled={busy}
                    onClick={() => {
                      setBaseUrl(item.baseUrl);
                      setTestResult(undefined);
                      if (!credential.trim() || LOCAL_PLACEHOLDER_KEYS.has(credential.trim())) {
                        setCredential(item.placeholderKey);
                      }
                      markDirty();
                    }}
                  >
                    {detected ? <span className={styles.localDetectedDot} aria-hidden="true" /> : null}
                    {detected && detected.models.length > 0
                      ? t("localServerDetectedBadge", { name: item.label, count: detected.models.length })
                      : item.label}
                  </button>
                );
              })}
              {onDiscoverLocal ? (
                <button
                  type="button"
                  className={styles.localScanButton}
                  data-ui-local-provider-scan
                  disabled={busy || scanningLocal}
                  onClick={() => void runLocalScan(true)}
                >
                  {t(scanningLocal ? "localServerDetecting" : "localServerDetect")}
                </button>
              ) : null}
            </div>
            {localScanExplicit && !scanningLocal && localServers.length === 0 ? (
              <small data-ui-local-provider-empty role="status">{t("localServerNoneFound")}</small>
            ) : null}
          </label>
        ) : null}
      </> : null}
      {editor.kind === "connect" || editor.kind === "credential" ? <label>{t("apiKey")}<input name="credential" type="password" required={!allowKeylessLoopback} autoComplete="off" spellCheck={false} maxLength={16384} value={credential} disabled={busy}
        onChange={event => { setCredential(event.target.value); setTestResult(undefined); }} /><small>{allowKeylessLoopback ? t("localServerKeyHint") : t("secureStorage")}</small></label> : null}
      {editor.kind === "add" ? <>
        <label>{t(operation === "image.generate" && imageProtocol === "openai-responses-image" ? "mainlineModelId" : "modelId")}<input name="modelId" autoComplete="off" required maxLength={256} disabled={busy} /></label>
        {!["anthropic", "deepseek"].includes(editor.provider.providerId) ? <label>{t("modelOperation")}<Select name="modelOperation" label={t("modelOperation")} value={operation} disabled={busy} options={[{ value: "conversation", label: t("conversationOperation") }, { value: "image.generate", label: t("imagesPurpose") }]} onValueChange={value => { setOperation(value as typeof operation); markDirty(); }}/></label> : null}
        {operation === "image.generate" && ["openai", "openai-compatible"].includes(editor.provider.providerId) ? <label>{t("imageMethod")}<Select label={t("imageMethod")} value={imageProtocol} disabled={busy} options={[{ value: "openai-images", label: t("directImageMethod") }, { value: "openai-responses-image", label: t("responsesImageMethod") }]} onValueChange={value => { setImageProtocol(value as typeof imageProtocol); markDirty(); }}/></label> : null}
      </> : null}
      {editor.kind === "model" ? <>
        <div className={styles.formGrid}><label>{t("modelDisplayName")}<input name="displayName" defaultValue={modelName(editor.model)} maxLength={256} disabled={busy} /></label>
          {conversationModel ? <label>{t("modelContext")}<input name="contextWindowTokens" type="number" inputMode="numeric" min={1} max={100_000_000} step={1} disabled={busy} defaultValue={editor.model.overrides?.contextWindowTokens ?? editor.model.catalogModel.limits?.contextWindowTokens ?? ""} /></label> : null}</div>
        <div className={styles.tray}>
          <label className={styles.capabilityRow}><span>{t(conversationModel ? "visionPurpose" : "referenceImages")}</span><Switch name="vision" disabled={busy} defaultChecked={flags!.vision}/></label>
          {conversationModel ? <>
          <label className={styles.capabilityRow}><span>{t("modelTools")}</span><Switch name="toolCalling" disabled={busy} defaultChecked={flags!.tools}/></label>
          <label className={styles.capabilityRow}><span>{t("modelReasoning")}</span><Switch name="reasoning" disabled={busy} checked={reasoning} onChange={event => { setReasoning(event.target.checked); if (event.target.checked && !originalReasoning?.options.length) setAdvanced(true); }} /></label>
          </> : null}
        </div>
        {conversationModel ? <Disclosure className={styles.advanced} disabled={busy} open={advanced} onOpenChange={setAdvanced}>
          <DisclosureTrigger className={styles.advancedTrigger} type="button">{t("advancedOptions")}<ChevronRight size={16}/></DisclosureTrigger>
          <div className={styles.advancedFields}><label>{t("modelOutput")}<input name="maxOutputTokens" type="number" min={1} max={100_000_000} step={1} inputMode="numeric" disabled={busy} defaultValue={editor.model.overrides?.maxOutputTokens ?? editor.model.catalogModel.limits?.maxOutputTokens ?? ""} /></label>
            {reasoning ? <><label>{t("reasoningKind")}<Select label={t("reasoningKind")} value={reasoningKind} disabled={busy} options={kinds.map(value => ({ value, label: value }))} onValueChange={value => { setReasoningKind(value as typeof reasoningKind); markDirty(); }} /></label>
              <label>{t("reasoningValues")}<input name="reasoningValues" disabled={busy} defaultValue={originalReasoning?.options.map(option => option.value).join(", ") ?? ""} maxLength={1024}/><small>{t("reasoningValuesHint")}</small></label></> : null}
          </div>
        </Disclosure> : null}
      </> : null}
      <footer className={styles.actions} data-ui-form-actions>
        {localInvalid || failed ? <p className={styles.error} role="alert">{t(localInvalid ? "modelInvalidCapabilities" : failureCode === "provider_model_discovery_authentication_failed" ? "modelDiscoveryAuthenticationFailed" : "modelConnectionFailed")}</p> : null}
        {testResult ? (
          <p
            className={testResult.kind === "ok" ? styles.testOk : styles.error}
            role={testResult.kind === "ok" ? "status" : "alert"}
            data-ui-provider-test-result={testResult.kind}
          >
            {testResult.kind === "ok"
              ? t("providerTestSucceeded", { count: testResult.count, ms: testResult.latencyMs })
              : t(
                  testResult.reason === "auth"
                    ? "modelDiscoveryAuthenticationFailed"
                    : testResult.reason === "timeout"
                      ? "modelDiscoveryTimeout"
                      : "providerTestFailed",
                )}
          </p>
        ) : null}
        {busy && editor.kind === "connect" ? <p className={styles.hint} role="status">{t("connectingModels")}</p> : null}
        {supportsTest ? (
          <button
            type="button"
            className={`${buttons.button} ${styles.testButton}`}
            data-variant="quiet"
            data-ui-provider-test
            disabled={!canTest}
            onClick={() => void runConnectionTest()}
          >
            {t(testing ? "testingConnection" : "testConnection")}
          </button>
        ) : null}
        {editor.kind === "model" && editor.model.overrides ? <button type="button" className={buttons.button} data-variant="quiet" disabled={busy} onClick={() => {
          const inventory = editor.provider.inventory!;
          void save({ action: "configure-model", connectionId: editor.provider.connectionId, expectedModelsDigest: inventory.modelsDigest, endpointId: editor.model.endpointId, overrides: null }, acknowledge);
        }}>{t("resetCapabilities")}</button> : null}
        <button ref={fallback} type="button" className={buttons.button} data-variant="quiet" disabled={busy} onClick={requestClose}>{t("cancel")}</button>
        <button type="submit" className={buttons.button} data-variant="primary" disabled={busy || !dirty && editor.kind === "model"}>{t(busy ? "saving" : editor.kind === "connect" ? "connect" : "saveModelChanges")}</button>
      </footer>
    </form>
    {discard ? <SettingsConfirmation title={t("unsavedChanges")} description={t("unsavedChangesHint")} confirmLabel={t("discardChanges")} cancelLabel={t("keepEditing")}
      busy={busy} isBusy={() => busyRef.current} returnFocus={opener} fallbackFocus={fallback} qa="provider-draft" onConfirm={() => { setCredential(""); close(); }} onCancel={() => setDiscard(false)} /> : null}
  </EditorDialog>;
}

function modelOverrides(data: FormData, model: ProviderModelConfiguration, reasoning: boolean, kind: string): ProviderModelOverrides {
  const overrides: { -readonly [K in keyof ProviderModelOverrides]: ProviderModelOverrides[K] } = { ...model.overrides };
  const flags = modelFlags(model);
  const conversation = model.catalogModel.operations.includes("conversation");
  // Untouched directory facts remain directory-owned, including feature-only
  // reasoning without user-selectable levels. Refresh may update them later.
  if (data.has("vision") !== flags.vision) overrides.vision = data.has("vision");
  if (conversation && data.has("toolCalling") !== flags.tools) overrides.toolCalling = data.has("toolCalling");
  const name = String(data.get("displayName") ?? "").trim();
  if (name && name !== model.catalogModel.id) overrides.displayName = name;
  else delete overrides.displayName;
  for (const field of conversation ? ["contextWindowTokens", "maxOutputTokens"] as const : []) {
    const value = String(data.get(field) ?? "").trim();
    if (!value) { delete overrides[field]; continue; }
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < 1 || number > 100_000_000) throw new Error("invalid limit");
    if (number !== (model.overrides?.[field] ?? model.catalogModel.limits?.[field])) overrides[field] = number;
  }
  if (!conversation) return overrides;
  if (!reasoning) { if (flags.reasoning) overrides.reasoning = null; }
  else {
    const prior = modelReasoning(model);
    const values = String(data.get("reasoningValues") ?? "").trim();
    if (prior?.kind === kind && values === prior.options.map(option => option.value).join(", ") || flags.reasoning && prior === undefined && !values) { /* retain the original source */ }
    else {
      const entries = values.split(/[,，]/).map(value => value.trim());
      if (!values || entries.length > 16 || new Set(entries).size !== entries.length) throw new Error("invalid thinking options");
      overrides.reasoning = { kind: kind as NonNullable<ProviderModelOverrides["reasoning"]>["kind"], source: "custom", options: entries.map((value, index) => {
        if (kind.endsWith("budget")) {
          const number = Number(value);
          if (!Number.isSafeInteger(number) || number < (kind === "anthropic-budget" ? 1024 : 0) || number > 1048576) throw new Error("invalid budget");
          return { id: `level-${index + 1}`, value: number };
        }
        if (!/^[a-z][a-z0-9_-]{0,63}$/.test(value) || value === "default") throw new Error("invalid effort");
        return { id: value, value };
      }) };
    }
  }
  return overrides;
}
