import { settingsMessage, settingsError, SettingsDisplayError, renderSettingsMessage, type SettingsFeedback } from "./messages.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { Download, RefreshCw, Settings2, Trash2 } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { Snapshot } from "../../application/model.js";
import type {
  Client,
  Provider,
  ProviderList,
  ProviderPresetId,
  SaveProviderRequest,
  ProviderModelList,
} from "../../client/contracts.js";
import { ProviderModelDiscoveryError } from "../../client/model-discovery.js";
import { classes } from "../classes.js";
import { Select } from "../primitives/select.js";
import type { TFunction } from "i18next";
import { ModelPicker } from "./model-picker.js";
import modelStyles from "./model-picker.module.css";

const providerLabels: Readonly<Record<ProviderPresetId, string>> = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  deepseek: "DeepSeek",
  "openai-compatible": "openai-compatible",
};

/**
 * Providers and their models. During first run the same form is the whole
 * onboarding step, so it keeps one column in the order a person fills it in.
 */
export function ModelsSection({
  client,
  onboarding,
  onSnapshot,
  onError,
}: {
  readonly client: Client;
  readonly onboarding: boolean;
  readonly onSnapshot: (snapshot: Snapshot) => void;
  readonly onError: (message: string | undefined) => void;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  const [providers, setProviders] = useState<ProviderList>();
  const [editing, setEditing] = useState<Provider>();
  const [presetId, setPresetId] = useState<ProviderPresetId>("openai");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SettingsFeedback>();
  const [status, setStatus] = useState<SettingsFeedback>();
  const [catalog, setCatalog] = useState<Readonly<Record<string, readonly string[]>>>({});
  const [catalogLoading, setCatalogLoading] = useState(client.readModelCatalog !== undefined);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const catalogRevision = useRef(0);
  const draftRevision = useRef(0);
  const [draftEpoch, setDraftEpoch] = useState(0);
  const [formGeneration, setFormGeneration] = useState(0);
  const modelFieldGeneration = useRef(0);
  const discoveryRequest = useRef(0);
  const mounted = useRef(false);
  const committedClient = useRef(client);
  const clientGeneration = useRef(0);
  const formRef = useRef<HTMLFormElement>(null);
  const [pendingDiscovery, setPendingDiscovery] = useState<{ client: Client; epoch: number; request: number }>();
  const [discovered, setDiscovered] = useState<{ client: Client; epoch: number; models: ProviderModelList["models"] }>();
  const [discoveryFeedback, setDiscoveryFeedback] = useState<{ client: Client; epoch: number; message: SettingsFeedback }>();
  const [modelReady, setModelReady] = useState(client.readModelCatalog === undefined);

  useLayoutEffect(() => {
    if (committedClient.current === client) return;
    committedClient.current = client;
    clientGeneration.current += 1;
    catalogRevision.current += 1;
    invalidateDiscovery();
    clearDraftCredential();
    resetModelField(client.readModelCatalog === undefined);
    setEditing(undefined);
    setPresetId("openai");
    setProviders(undefined);
    setDiscovered(undefined);
    setPendingDiscovery(undefined);
    setDiscoveryFeedback(undefined);
    setCatalog({});
    setCatalogLoading(client.readModelCatalog !== undefined);
    setCatalogFailed(false);
    setBusy(false);
    setError(undefined);
    setStatus(undefined);
  }, [client]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; discoveryRequest.current += 1; };
  }, []);

  useEffect(() => {
    let active = true;
    const revision = ++catalogRevision.current;
    setCatalog({});
    setCatalogLoading(client.readModelCatalog !== undefined);
    setCatalogFailed(false);
    if (client.readModelCatalog === undefined) return;
    void client.readModelCatalog().then(result => {
      if (active && revision === catalogRevision.current) setCatalog(result.suggestions);
    }, () => {
      if (active && revision === catalogRevision.current) setCatalogFailed(true);
    }).finally(() => {
      if (active && revision === catalogRevision.current) setCatalogLoading(false);
    });
    return () => { active = false; };
  }, [client]);

  function invalidateDiscovery(): void {
    draftRevision.current += 1;
    discoveryRequest.current += 1;
    setDraftEpoch(draftRevision.current);
  }

  function isCurrentClient(generation: number): boolean {
    return mounted.current && committedClient.current === client && clientGeneration.current === generation;
  }

  function clearDraftCredential(): void {
    const input = formRef.current?.elements.namedItem("credential");
    if (input instanceof HTMLInputElement) input.value = "";
  }

  function resetModelField(ready: boolean): void {
    // Ignore callbacks from the old Radix field when native form.reset runs.
    modelFieldGeneration.current += 1;
    setFormGeneration(modelFieldGeneration.current);
    setModelReady(ready);
  }

  async function discoverModels(): Promise<void> {
    const form = formRef.current;
    if (!form || !client.discoverProviderModels || busy) return;
    const epoch = draftRevision.current;
    const request = ++discoveryRequest.current;
    const data = new FormData(form);
    const credential = optionalFormText(data, "credential");
    const baseUrl = optionalFormText(data, "baseUrl");
    setPendingDiscovery({ client, epoch, request });
    setDiscoveryFeedback(undefined);
    const current = () => mounted.current && committedClient.current === client && epoch === draftRevision.current && request === discoveryRequest.current;
    try {
      const result = await client.discoverProviderModels({ presetId,
        ...(editing ? { connectionId: editing.connectionId } : {}),
        ...(baseUrl ? { baseUrl } : {}), ...(credential ? { credential } : {}) });
      if (current()) {
        setDiscovered({ client, epoch, models: result.models });
        setDiscoveryFeedback({ client, epoch, message: settingsMessage(result.models.length ? "providerModelsLoaded" : "providerModelsEmpty", { count: result.models.length }) });
      }
    } catch (reason) {
      if (current()) setDiscoveryFeedback({ client, epoch, message: discoveryError(reason) });
    } finally {
      if (current()) setPendingDiscovery(undefined);
    }
  }

  useEffect(() => {
    if (client.listProviders === undefined) return;
    let active = true;
    const generation = clientGeneration.current;
    setError(undefined);
    void client.listProviders().then((list) => {
      if (active && isCurrentClient(generation)) setProviders(list);
    }).catch((reason: unknown) => {
      if (active && isCurrentClient(generation)) setError(errorMessage(reason));
    });
    return () => {
      active = false;
    };
  }, [client]);

  const providerManagementAvailable =
    client.listProviders !== undefined &&
    client.saveProvider !== undefined &&
    client.removeProvider !== undefined;
  const configured = providers?.providers ?? [];
  // A default only needs choosing once there is something to choose between.
  const offerDefaultChoice = configured.some((provider) => provider.connectionId !== editing?.connectionId);

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (client.saveProvider === undefined || busy) return;
    const generation = clientGeneration.current;
    const form = event.currentTarget;
    setBusy(true);
    setError(undefined);
    setStatus(undefined);
    onError(undefined);
    try {
      const request = providerRequest(new FormData(form), presetId, editing);
      const result = await client.saveProvider(request);
      if (!isCurrentClient(generation)) return;
      setProviders(result.providers);
      onSnapshot(result.snapshot);
      setEditing(undefined);
      setPresetId("openai");
      invalidateDiscovery();
      resetModelField(client.readModelCatalog === undefined);
      form.reset();
      setStatus(settingsMessage("providerSaved"));
    } catch (reason) {
      if (isCurrentClient(generation)) setError(errorMessage(reason));
    } finally {
      if (isCurrentClient(generation)) setBusy(false);
    }
  }

  async function remove(provider: Provider): Promise<void> {
    if (client.removeProvider === undefined || busy) return;
    const generation = clientGeneration.current;
    setBusy(true);
    setError(undefined);
    setStatus(undefined);
    onError(undefined);
    try {
      const result = await client.removeProvider({ connectionId: provider.connectionId });
      if (!isCurrentClient(generation)) return;
      setProviders(result.providers);
      onSnapshot(result.snapshot);
      if (editing?.connectionId === provider.connectionId) {
        setEditing(undefined);
        invalidateDiscovery();
        clearDraftCredential();
        resetModelField(client.readModelCatalog === undefined);
      }
      setStatus(settingsMessage("providerRemoved"));
    } catch (reason) {
      if (isCurrentClient(generation)) setError(errorMessage(reason));
    } finally {
      if (isCurrentClient(generation)) setBusy(false);
    }
  }

  async function refreshCatalog(): Promise<void> {
    if (client.refreshModelCatalog === undefined || busy) return;
    const generation = clientGeneration.current;
    setBusy(true);
    setError(undefined);
    setStatus(undefined);
    onError(undefined);
    const revision = ++catalogRevision.current;
    try {
      const result = await client.refreshModelCatalog();
      if (revision !== catalogRevision.current || !isCurrentClient(generation)) return;
      setCatalog(result.suggestions);
      setCatalogFailed(false);
      setStatus(settingsMessage("modelsUpdated", { count: result.modelCount }));
    } catch (reason) {
      if (revision === catalogRevision.current && isCurrentClient(generation)) setError(errorMessage(reason));
    } finally {
      if (revision === catalogRevision.current && isCurrentClient(generation)) {
        setCatalogLoading(false);
        setBusy(false);
      }
    }
  }

  function beginEdit(provider: Provider): void {
    if (provider.presetId === undefined) return;
    setEditing(provider);
    setPresetId(provider.presetId);
    setStatus(undefined);
    invalidateDiscovery();
    clearDraftCredential();
    resetModelField(Boolean(conversationEndpoint(provider)?.model.id) || client.readModelCatalog === undefined);
  }

  const hasDiscoveredModels = discovered?.client === client && discovered.epoch === draftEpoch && discovered.models.length > 0;
  const providerModels = hasDiscoveredModels
    ? discovered.models : (catalog[presetId] ?? []).map(id => ({ id }));
  const discovering = pendingDiscovery?.client === client && pendingDiscovery.epoch === draftEpoch && pendingDiscovery.request === discoveryRequest.current;

  return (
    <section
      className={classes("settings-section models-section")}
      data-ui-provider-settings
      data-ui-provider-count={providers === undefined ? undefined : configured.length}
    >
      {onboarding ? null : (
        <div className={classes("settings-heading")}>
          <div><Settings2 size={15} /><strong>{t("models")}</strong></div>
          {client.refreshModelCatalog === undefined ? null : (
            <button
              type="button"
              className={classes("settings-quiet-action")}
              disabled={busy}
              onClick={() => void refreshCatalog()}
              title={t("updateModelsHint")}
            >
              <RefreshCw size={14} aria-hidden="true" /> {t("updateModels")}
            </button>
          )}
        </div>
      )}
      {!providerManagementAvailable ? (
        <p className={classes("muted")}>{t("managedProviders")}</p>
      ) : (
        <>
          {providers === undefined && error === undefined ? (
            <p className={classes("settings-loading")} role="status" data-ui-provider-loading>
              {t("loadingProviders")}
            </p>
          ) : configured.length === 0 ? null : (
            <ProviderList providers={configured} busy={busy} beginEdit={beginEdit} remove={remove} />
          )}
          {onboarding ? null : (
            <h3 className={classes("settings-subheading")}>
              {editing === undefined
                ? configured.length === 0 ? t("addAProvider") : t("addAnotherProvider")
                : t("editName", { name: providerName(editing, t) })}
            </h3>
          )}
          <form key={formGeneration} ref={formRef} className={classes("settings-form")} data-ui-provider-form data-ui-provider-saving={busy ? "true" : "false"}
            onChange={event => {
              const target = event.target;
              if (target instanceof HTMLInputElement && (target.name === "baseUrl" || target.name === "credential")) {
                invalidateDiscovery();
                if (target.name === "baseUrl") clearDraftCredential();
              }
            }} onSubmit={(event) => void save(event)} autoComplete="off">
            <label>
              <span>{t("provider")}</span>
              <Select
                name="presetId"
                label={t("provider")}
                value={presetId}
                disabled={busy || editing !== undefined}
                onValueChange={(value) => {
                  invalidateDiscovery();
                  clearDraftCredential();
                  setPresetId(value as ProviderPresetId);
                  resetModelField(client.readModelCatalog === undefined);
                }}
                options={Object.entries(providerLabels).map(([value, label]) => ({ value, label: value === "openai-compatible" ? t("customProvider") : label }))}
              />
            </label>
            {presetId === "openai-compatible" ? (
              <label>
                <span>{t("baseUrl")}</span>
                <input name="baseUrl" type="url" required maxLength={2048} defaultValue={editing?.baseUrl ?? ""} />
              </label>
            ) : null}
            <label>
              <span>{editing === undefined ? t("apiKey") : t("newApiKey")}</span>
              <input
                name="credential"
                type="password"
                data-ui-initial-focus={onboarding ? "true" : undefined}
                required={editing === undefined}
                maxLength={16384}
                autoComplete="new-password"
              />
              <small className={classes("field-hint")}>{t("secureStorage")}</small>
            </label>
            <ModelPicker key={`${presetId}:${editing?.connectionId ?? "new"}:${formGeneration}`}
              models={providerModels} initialValue={conversationEndpoint(editing)?.model.id ?? ""}
              disabled={busy} manualFallback={client.readModelCatalog === undefined}
              onReady={ready => {
                if (formGeneration === modelFieldGeneration.current) setModelReady(ready);
              }} />
            <div className={modelStyles.discovery}>
              {client.discoverProviderModels === undefined ? null : (
                <button type="button" className={classes("settings-quiet-action")} data-ui-action="discover-models" disabled={busy || discovering}
                  onClick={() => void discoverModels()}>
                  {discovering ? <RefreshCw size={14} aria-hidden="true" /> : <Download size={14} aria-hidden="true" />}
                  {t(discovering ? "loadingProviderModels" : "loadProviderModels")}
                </button>
              )}
              {catalogLoading ? <small role="status">{t("loadingModelCatalog")}</small> :
                catalogFailed ? <small>{t("modelCatalogUnavailable")}</small> :
                <small>{t(hasDiscoveredModels ? "providerModelSource" : "catalogModelSource")}</small>}
              {discoveryFeedback?.client === client && discoveryFeedback.epoch === draftEpoch ? <small role="status" data-ui-discovery-status>{renderSettingsMessage(t, discoveryFeedback.message)}</small> : null}
            </div>
            {presetId === "openai" || presetId === "openai-compatible" ? (
              <details className={classes("settings-advanced")} data-ui-provider-advanced>
                <summary>{t("advanced")}</summary>
                <div className={classes("advanced-fields")}>
                  {presetId === "openai-compatible" ? (
                    <>
                      <label className={classes("checkbox")}><input name="conversationInputImage" type="checkbox" defaultChecked={conversationEndpoint(editing)?.model.inputModalities.includes("image")} /> {t("acceptsImages")}</label>
                      <label className={classes("checkbox")}><input name="conversationToolCalling" type="checkbox" defaultChecked={conversationEndpoint(editing)?.model.features.includes("tool_calling")} /> {t("toolCalling")}</label>
                    </>
                  ) : null}
                  <label>
                    <span>{t("imageModel")}</span>
                    <input name="imageGenerationModelId" maxLength={256} defaultValue={imageEndpoint(editing)?.model.id ?? ""} />
                  </label>
                  {presetId === "openai-compatible" ? (
                    <label className={classes("checkbox")}><input name="imageGenerationAcceptsImages" type="checkbox" defaultChecked={imageEndpoint(editing)?.model.inputModalities.includes("image")} /> {t("referenceImages")}</label>
                  ) : null}
                </div>
              </details>
            ) : null}
            {offerDefaultChoice ? (
              <label className={classes("checkbox")}><input name="makeConversationActive" type="checkbox" defaultChecked={editing === undefined || editing.active} /> {t("useForMessages")}</label>
            ) : (
              <input name="makeConversationActive" type="hidden" value="on" />
            )}
            <div className={classes("inline-actions")}>
              <button type="submit" disabled={busy || !modelReady}>{editing === undefined ? (onboarding ? t("connect") : t("addProvider")) : t("saveChanges")}</button>
              {editing === undefined ? null : (
                <button type="button" disabled={busy} onClick={() => {
                  setEditing(undefined);
                  setPresetId("openai");
                  invalidateDiscovery();
                  clearDraftCredential();
                  resetModelField(client.readModelCatalog === undefined);
                }}>{t("cancel")}</button>
              )}
            </div>
          </form>
        </>
      )}
      {error === undefined ? null : <p className={classes("settings-error")} role="alert">{renderSettingsMessage(t, error)}</p>}
      {status === undefined ? null : <p className={classes("success")} role="status" data-ui-provider-status>{renderSettingsMessage(t, status)}</p>}
    </section>
  );
}

function discoveryError(reason: unknown): SettingsFeedback {
  const code = reason instanceof ProviderModelDiscoveryError ? reason.code.replace(/^provider_model_discovery_/, "") : "failed";
  if (code === "credential_required") return settingsMessage("modelDiscoveryCredentialRequired");
  if (code === "credential_unavailable") return settingsMessage("modelDiscoveryCredentialUnavailable");
  if (code === "connection_changed" || code === "connection_mismatch") return settingsMessage("modelDiscoveryConnectionChanged");
  if (code === "timeout") return settingsMessage("modelDiscoveryTimeout");
  if (code === "authentication_failed") return settingsMessage("modelDiscoveryAuthenticationFailed");
  if (code === "unsupported" || code === "unavailable") return settingsMessage("modelDiscoveryUnsupported");
  return settingsMessage("modelDiscoveryFailed");
}


function ProviderList({
  providers,
  busy,
  beginEdit,
  remove,
}: {
  readonly providers: readonly Provider[];
  readonly busy: boolean;
  readonly beginEdit: (provider: Provider) => void;
  readonly remove: (provider: Provider) => Promise<void>;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  const [confirming, setConfirming] = useState<string>();
  return (
    <ul className={classes("provider-list")} aria-label={t("configuredProviders")} data-ui-provider-list>
      {providers.map((provider) => (
        <li
          key={provider.connectionId}
          data-ui-provider={provider.connectionId}
          data-ui-provider-base-url={provider.baseUrl ?? ""}
          data-ui-conversation-endpoint-id={conversationEndpoint(provider)?.id ?? ""}
          data-ui-conversation-model-id={conversationEndpoint(provider)?.model.id ?? ""}
          data-ui-image-generation-model-id={imageEndpoint(provider)?.model.id ?? ""}
        >
          <span className={classes("provider-copy")}>
            <strong>{providerName(provider, t)}</strong>
            <small>{conversationEndpoint(provider)?.model.id ?? provider.connectionId}</small>
          </span>
          {provider.active ? <em>{t("default")}</em> : null}
          {confirming === provider.connectionId ? (
            <div className={classes("provider-confirm")} role="group" aria-label={t("removeNameQuestion", { name: provider.providerId })}>
              <span>{t("removeQuestion")}</span>
              <button type="button" disabled={busy} onClick={() => setConfirming(undefined)}>
                {t("keep")}
              </button>
              <button
                type="button"
                className={classes("danger-action")}
                disabled={busy}
                data-ui-provider-remove-confirm={provider.connectionId}
                onClick={() => {
                  setConfirming(undefined);
                  void remove(provider);
                }}
              >
                {t("remove")}
              </button>
            </div>
          ) : (
            <div>
              {provider.presetId === undefined ? null : (
                <button
                  type="button"
                  disabled={busy}
                  data-ui-provider-edit={provider.connectionId}
                  onClick={() => beginEdit(provider)}
                >
                  {t("edit")}
                </button>
              )}
              <button
                type="button"
                className={classes("provider-remove")}
                disabled={busy}
                data-ui-provider-remove={provider.connectionId}
                onClick={() => setConfirming(provider.connectionId)}
                aria-label={t("removeName", { name: provider.providerId })}
                title={t("removeName", { name: provider.providerId })}
              >
                <Trash2 size={14} />
              </button>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

function providerRequest(
  data: FormData,
  presetId: ProviderPresetId,
  editing: Provider | undefined,
): SaveProviderRequest {
  const credential = optionalFormText(data, "credential");
  const imageGenerationModelId = optionalFormText(data, "imageGenerationModelId");
  const baseUrl = optionalFormText(data, "baseUrl");
  return {
    ...(editing === undefined ? {} : { connectionId: editing.connectionId }),
    presetId,
    conversationModelId: requiredFormText(data, "conversationModelId"),
    ...(presetId === "openai-compatible" ? {
      conversationInputModalities: data.get("conversationInputImage") === null
        ? ["text"] as const
        : ["text", "image"] as const,
      conversationFeatures: data.get("conversationToolCalling") === null
        ? []
        : ["tool_calling"] as const,
    } : {}),
    ...(imageGenerationModelId === undefined ? {} : { imageGenerationModelId }),
    ...(presetId === "openai-compatible" && imageGenerationModelId !== undefined
      ? { imageGenerationAcceptsImages: data.get("imageGenerationAcceptsImages") !== null }
      : {}),
    ...(baseUrl === undefined ? {} : { baseUrl }),
    ...(credential === undefined ? {} : { credential }),
    makeConversationActive: data.get("makeConversationActive") !== null,
  };
}

function providerName(provider: Provider, t: TFunction<"settings">): string {
  return provider.presetId === undefined
    ? provider.providerId
    : provider.presetId === "openai-compatible" ? t("customProvider") : providerLabels[provider.presetId];
}

function conversationEndpoint(provider: Provider | undefined) {
  return provider?.endpoints.find((endpoint) => endpoint.model.operations.includes("conversation"));
}

function imageEndpoint(provider: Provider | undefined) {
  return provider?.endpoints.find((endpoint) => endpoint.model.operations.includes("image.generate"));
}

function requiredFormText(data: FormData, field: string): string {
  const value = optionalFormText(data, field);
  if (value === undefined) throw new SettingsDisplayError({ key: "requiredField", values: { field } });
  return value;
}

function optionalFormText(data: FormData, field: string): string | undefined {
  const value = data.get(field);
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  return normalized.length === 0 ? undefined : normalized;
}

function errorMessage(reason: unknown): SettingsFeedback {
  return settingsError(reason, "providerFailed");
}
