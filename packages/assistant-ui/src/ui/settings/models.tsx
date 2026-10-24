import { settingsMessage, settingsError, SettingsDisplayError, renderSettingsMessage, type SettingsFeedback } from "./messages.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { ArrowLeft, LoaderCircle, Plus, RefreshCw } from "lucide-react";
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
import styles from "./provider-form.module.css";
import { ProviderEditor } from "./provider-editor.js";
import { ProviderNavigation, ProviderSummary, providerName, conversationEndpoint } from "./provider-summary.js";

type Navigation = { readonly kind: "new" | "list" } | { readonly kind: "detail"; readonly id: string };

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
  const [providersLoading, setProvidersLoading] = useState(false);
  const [providersLoadFailed, setProvidersLoadFailed] = useState(false);
  const providerLoadRequest = useRef<object | undefined>(undefined);
  const [editing, setEditing] = useState<Provider>();
  const [mode, setMode] = useState<"new" | "detail" | "edit">("new");
  const [selectedId, setSelectedId] = useState<string>();
  const [showDetail, setShowDetail] = useState(false);
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  const initialized = useRef(false);
  const [pendingNavigation, setPendingNavigation] = useState<Navigation>();
  const [confirmingRemoval, setConfirmingRemoval] = useState(false);
  const sectionRef = useRef<HTMLElement>(null);
  const focusRequested = useRef(false);
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(max-width: 760px)").matches);
  const [presetId, setPresetId] = useState<ProviderPresetId>("openai");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SettingsFeedback>();
  const [status, setStatus] = useState<SettingsFeedback>();
  const [reasoningTemplates, setReasoningTemplates] = useState<readonly import("../../client/contracts.js").ReasoningTemplate[]>([]);
  const [catalog, setCatalog] = useState<Readonly<Record<string, readonly string[]>>>({});
  const [imageCatalog, setImageCatalog] = useState<Readonly<Record<string, readonly string[]>>>({});
  const [catalogRefreshing, setCatalogRefreshing] = useState(false);
  const [catalogFeedback, setCatalogFeedback] = useState<{ message: SettingsFeedback; failed: boolean }>();
  const refreshPending = useRef(false);
  const [discoveryReady, setDiscoveryReady] = useState(false);
  const [catalogLoading, setCatalogLoading] = useState(client.readModelCatalog !== undefined);
  const [catalogFailed, setCatalogFailed] = useState(false);
  const catalogRevision = useRef(0);
  const draftRevision = useRef(0);
  const [draftEpoch, setDraftEpoch] = useState(0);
  const [formGeneration, setFormGeneration] = useState(0);
  const modelFieldGeneration = useRef(0);
  const discoveryRequest = useRef(0);
  const discoveryInFlight = useRef<{ client: Client; epoch: number; request: number } | undefined>(undefined);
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
    setMode("new");
    setSelectedId(undefined);
    setShowDetail(false);
    setDirty(false);
    dirtyRef.current = false;
    initialized.current = false;
    setPendingNavigation(undefined);
    setConfirmingRemoval(false);
    focusRequested.current = false;
    setPresetId("openai");
    setProviders(undefined);
    setProvidersLoading(false);
    setProvidersLoadFailed(false);
    providerLoadRequest.current = undefined;
    setDiscovered(undefined);
    setPendingDiscovery(undefined);
    setDiscoveryFeedback(undefined);
    setCatalog({});
    setImageCatalog({});
    setReasoningTemplates([]);
    setCatalogRefreshing(false);
    setCatalogFeedback(undefined);
    refreshPending.current = false;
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
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(max-width: 760px)");
    const update = () => {
      if (media.matches) {
        if (sectionRef.current?.querySelector("[data-ui-provider-list]")?.contains(document.activeElement)) setShowDetail(false);
        else if (sectionRef.current?.querySelector("[data-ui-provider-detail-pane]")?.contains(document.activeElement)) setShowDetail(true);
      }
      setNarrow(media.matches);
    };
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    let active = true;
    const revision = ++catalogRevision.current;
    setCatalog({});
    setImageCatalog({});
    setReasoningTemplates([]);
    setCatalogLoading(client.readModelCatalog !== undefined);
    setCatalogFailed(false);
    if (client.readModelCatalog === undefined) return;
    void client.readModelCatalog().then(result => {
      if (active && revision === catalogRevision.current) {
        setReasoningTemplates(result.reasoningTemplates ?? []);
        setCatalog(result.suggestions);
        setImageCatalog(result.imageGenerationSuggestions ?? {});
      }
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
    discoveryInFlight.current = undefined;
    setDraftEpoch(draftRevision.current);
  }

  function isCurrentClient(generation: number): boolean {
    return mounted.current && committedClient.current === client && clientGeneration.current === generation;
  }

  function clearDraftCredential(): void {
    const input = formRef.current?.elements.namedItem("credential");
    if (input instanceof HTMLInputElement) input.value = "";
    setDiscoveryReady(false);
  }

  function canDiscover(form: HTMLFormElement | null): boolean {
    if (!form) return false;
    const data = new FormData(form);
    if (presetId === "openai-compatible") {
      const input = form.elements.namedItem("baseUrl");
      return input instanceof HTMLInputElement && input.value.trim().length > 0 && input.validity.valid;
    }
    return Boolean(optionalFormText(data, "credential") || editing?.credentialConfigured);
  }

  useLayoutEffect(() => { setDiscoveryReady(canDiscover(formRef.current)); }, [formGeneration, presetId, editing, mode]);

  useLayoutEffect(() => {
    if (!focusRequested.current) return;
    focusRequested.current = false;
    const target = narrow && !showDetail && configured.length > 0
      ? sectionRef.current?.querySelector<HTMLElement>('[data-ui-provider-select][aria-current]')
        ?? sectionRef.current?.querySelector<HTMLElement>('[data-ui-provider-select]')
      : mode === "detail" ? sectionRef.current?.querySelector<HTMLElement>("[data-ui-provider-heading]")
      : formRef.current?.querySelector<HTMLElement>('button:not(:disabled), input:not(:disabled):not([type="hidden"])');
    target?.focus();
  }, [mode, selectedId, formGeneration, pendingNavigation, narrow, showDetail]);

  function markDirty(): void { dirtyRef.current = true; setDirty(true); }

  function keepDraft(): void {
    focusRequested.current = true;
    setPendingNavigation(undefined);
  }

  function navigate(target: Navigation): void {
    if (busy) return;
    if (dirtyRef.current && mode !== "detail") { setPendingNavigation(target); return; }
    applyNavigation(target);
  }

  function applyNavigation(target: Navigation): void {
    clearDraftCredential();
    invalidateDiscovery();
    setDirty(false);
    dirtyRef.current = false;
    setEditing(undefined);
    setPendingNavigation(undefined);
    setConfirmingRemoval(false);
    setError(undefined);
    setStatus(undefined);
    setPresetId("openai");
    resetModelField(client.readModelCatalog === undefined);
    if (target.kind === "detail") setSelectedId(target.id);
    setMode(target.kind === "new" || configured.length === 0 ? "new" : "detail");
    setShowDetail(target.kind !== "list");
    focusRequested.current = true;
  }

  function resetModelField(ready: boolean): void {
    // Ignore callbacks from the old Radix field when native form.reset runs.
    modelFieldGeneration.current += 1;
    setFormGeneration(modelFieldGeneration.current);
    setModelReady(ready);
  }

  async function discoverModels(): Promise<void> {
    const form = formRef.current;
    if (!form || !client.discoverProviderModels || busy || !canDiscover(form) || discoveryInFlight.current) return;
    const epoch = draftRevision.current;
    const request = ++discoveryRequest.current;
    const data = new FormData(form);
    const credential = optionalFormText(data, "credential");
    const baseUrl = optionalFormText(data, "baseUrl");
    discoveryInFlight.current = { client, epoch, request };
    setPendingDiscovery(discoveryInFlight.current);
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
      if (current()) {
        discoveryInFlight.current = undefined;
        setPendingDiscovery(undefined);
      }
    }
  }

  async function loadProviders(): Promise<void> {
    if (client.listProviders === undefined || providerLoadRequest.current) return;
    const generation = clientGeneration.current;
    const request = {};
    providerLoadRequest.current = request;
    setProvidersLoading(true);
    const current = () => isCurrentClient(generation) && providerLoadRequest.current === request;
    try {
      const list = await client.listProviders();
      if (current()) {
        setProviders(list);
        setProvidersLoadFailed(false);
        if (!initialized.current) {
          initialized.current = true;
          if (list.providers.length > 0 && !dirtyRef.current) {
            setSelectedId((list.providers.find(provider => provider.active) ?? list.providers[0])?.connectionId);
            setMode("detail");
          }
        }
      }
    } catch {
      if (current()) setProvidersLoadFailed(true);
    } finally {
      if (current()) {
        providerLoadRequest.current = undefined;
        setProvidersLoading(false);
      }
    }
  }

  useEffect(() => {
    const generation = clientGeneration.current;
    void loadProviders();
    return () => {
      if (clientGeneration.current === generation) providerLoadRequest.current = undefined;
    };
  }, [client]);

  const providerManagementAvailable =
    client.listProviders !== undefined &&
    client.saveProvider !== undefined &&
    client.removeProvider !== undefined;
  const configured = providers?.providers ?? [];
  const selected = configured.find(provider => provider.connectionId === selectedId)
    ?? configured.find(provider => provider.active) ?? configured[0];
  // A default only needs choosing once there is something to choose between.
  const offerDefaultChoice = !editing?.active && configured.some((provider) => provider.active && provider.connectionId !== editing?.connectionId);

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (client.saveProvider === undefined || busy || providers === undefined) return;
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
      const saved = result.providers.providers.find(provider => request.connectionId === provider.connectionId)
        ?? result.providers.providers.find(provider => !configured.some(previous => previous.connectionId === provider.connectionId))
        ?? result.providers.providers.find(provider => provider.presetId === request.presetId && conversationEndpoint(provider)?.model.id === request.conversationModelId)
        ?? result.providers.providers[0];
      setSelectedId(saved?.connectionId);
      setMode(saved ? "detail" : "new");
      setShowDetail(true);
      setPendingNavigation(undefined);
      setDirty(false);
      dirtyRef.current = false;
      focusRequested.current = true;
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

  async function refreshReasoning(provider: Provider): Promise<void> {
    if (busy || client.refreshProviderReasoning === undefined) return;
    const generation = clientGeneration.current;
    setBusy(true); setError(undefined); setStatus(undefined);
    try {
      const result = await client.refreshProviderReasoning({ connectionId: provider.connectionId });
      if (!isCurrentClient(generation)) return;
      setProviders(result.providers); onSnapshot(result.snapshot); setStatus(settingsMessage("reasoningRefreshed"));
    } catch { if (isCurrentClient(generation)) setError(settingsMessage("reasoningRefreshFailed")); }
    finally { if (isCurrentClient(generation)) setBusy(false); }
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
      setConfirmingRemoval(false);
      if (selected?.connectionId === provider.connectionId) {
        const next = result.providers.providers.find(candidate => candidate.active) ?? result.providers.providers[0];
        setSelectedId(next?.connectionId);
        setMode(next ? "detail" : "new");
        setShowDetail(false);
        setDirty(false);
        dirtyRef.current = false;
        focusRequested.current = true;
        setEditing(undefined);
        setPresetId("openai");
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
    if (client.refreshModelCatalog === undefined || refreshPending.current) return;
    const generation = clientGeneration.current;
    refreshPending.current = true;
    setCatalogRefreshing(true);
    setCatalogFeedback(undefined);
    const revision = ++catalogRevision.current;
    try {
      const result = await client.refreshModelCatalog();
      if (revision !== catalogRevision.current || !isCurrentClient(generation)) return;
      setReasoningTemplates(result.reasoningTemplates ?? []);
      setCatalog(result.suggestions);
      setImageCatalog(result.imageGenerationSuggestions ?? {});
      setCatalogFailed(false);
      if (result.snapshot !== undefined) onSnapshot(result.snapshot);
      setCatalogFeedback({ message: settingsMessage("modelsUpdated", { count: result.modelCount }), failed: false });
    } catch (reason) {
      if (revision === catalogRevision.current && isCurrentClient(generation)) {
        setCatalogFeedback({ message: settingsMessage("modelCatalogRefreshFailed"), failed: true });
      }
    } finally {
      if (revision === catalogRevision.current && isCurrentClient(generation)) {
        setCatalogLoading(false);
        refreshPending.current = false;
        setCatalogRefreshing(false);
      }
    }
  }

  function beginEdit(provider: Provider): void {
    if (provider.presetId === undefined || busy) return;
    setEditing(provider);
    setSelectedId(provider.connectionId);
    setMode("edit");
    setShowDetail(true);
    setDirty(false);
    dirtyRef.current = false;
    setConfirmingRemoval(false);
    setError(undefined);
    focusRequested.current = true;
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

  const editingForm = mode !== "detail" || configured.length === 0;
  return (
    <section ref={sectionRef} className={styles.root} data-ui-provider-settings
      data-ui-provider-count={providers === undefined ? undefined : configured.length}
      data-ui-provider-mobile-detail={showDetail || configured.length === 0 ? "true" : "false"}
      data-ui-provider-view={editingForm ? mode === "edit" ? "edit" : "new" : "detail"}
      onKeyDown={event => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        if (pendingNavigation) { event.stopPropagation(); keepDraft(); }
        else if (dirty && editingForm) {
          event.stopPropagation();
          navigate(selected ? { kind: "detail", id: selected.connectionId } : { kind: "new" });
        }
      }}>
      {onboarding ? null : <header className={styles.header}>
        <div className={styles.titleRow}><h1>{t("modelsAndProviders")}</h1>
          <div className={styles.toolbar}>
          {client.refreshModelCatalog ? <button type="button" className={styles.refreshButton} disabled={catalogRefreshing}
            aria-busy={catalogRefreshing} data-ui-action="refresh-model-catalog"
            aria-label={t(catalogRefreshing ? "updatingModels" : "updateModels")}
            onClick={() => void refreshCatalog()} title={t("updateModelsHint")}>
            {catalogRefreshing ? <LoaderCircle className={styles.spinning} size={17} aria-hidden="true" /> : <RefreshCw size={17} aria-hidden="true" />}
          </button> : null}
          {providerManagementAvailable ? <button type="button" className={styles.primaryButton}
            data-ui-action="add-provider" disabled={busy} onClick={() => navigate({ kind: "new" })}>
            <Plus size={16} aria-hidden="true" />{t("addProvider")}
          </button> : null}
          </div>
        </div>
        {client.refreshModelCatalog ? <div className={styles.catalogRow}>
          <span className={styles.catalogFeedback} role={catalogRefreshing || catalogFeedback ? "status" : undefined}
            aria-live="polite" data-ui-catalog-feedback data-failed={catalogFeedback?.failed || undefined}>
            {catalogRefreshing ? t("updatingModels") : catalogFeedback ? renderSettingsMessage(t, catalogFeedback.message) : null}
          </span>
        </div> : null}
      </header>}
      {!providerManagementAvailable ? <p className={styles.hint}>{t("managedProviders")}</p> : <>
        {providers === undefined && !providersLoadFailed ? <p className={styles.hint} role="status" data-ui-provider-loading>{t("loadingProviders")}</p> : null}
        {providers === undefined && providersLoadFailed ? <div className={styles.loadError} data-ui-provider-load-error>
          <p className={classes("settings-error")} role="alert">{t("providersLoadFailed")}</p>
          <button type="button" className={styles.quietButton} data-ui-action="retry-load-providers"
            disabled={providersLoading} aria-busy={providersLoading} onClick={() => void loadProviders()}>
            {providersLoading ? <LoaderCircle className={styles.spinning} size={14} aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />}
            {t(providersLoading ? "loadingProviders" : "retryLoadingProviders")}
          </button>
        </div> : null}
        <div className={styles.workspace} data-has-providers={configured.length > 0 || undefined}>
          {configured.length > 0 ? <ProviderNavigation providers={configured} selectedId={mode === "new" ? undefined : selected?.connectionId}
            hidden={narrow && showDetail} busy={busy} onSelect={provider => navigate({ kind: "detail", id: provider.connectionId })} /> : null}
          <div className={styles.detail} data-ui-provider-detail-pane hidden={narrow && !showDetail && configured.length > 0}>
            {configured.length > 0 ? <button type="button" className={styles.backButton} data-ui-action="back-to-providers" disabled={busy}
              onClick={() => navigate({ kind: "list" })}><ArrowLeft size={15} aria-hidden="true" />{t("allProviders")}</button> : null}
            {pendingNavigation ? <div className={styles.confirmation} role="alertdialog" aria-modal="false" aria-label={t("unsavedProviderChanges")}>
              <div className={styles.confirmationCopy}><strong>{t("unsavedProviderChanges")}</strong><p>{t("discardProviderChangesHint")}</p></div>
              <div className={styles.detailActions}>
                <button type="button" className={styles.quietButton} data-ui-action="keep-provider-draft" autoFocus
                  onClick={keepDraft}>{t("keepEditing")}</button>
                <button type="button" className={styles.dangerButton} data-ui-action="discard-provider-draft"
                  onClick={() => applyNavigation(pendingNavigation)}>{t("discardChanges")}</button>
              </div>
            </div> : null}
            {editingForm ? <>
              {onboarding ? null : <header className={styles.editorHeader}>
                <h2 tabIndex={-1}>{editing ? t("editName", { name: providerName(editing, t) }) : t("addAProvider")}</h2>
              </header>}
              <ProviderEditor key={formGeneration} formRef={formRef} generation={formGeneration}
                presetId={presetId} editing={editing} busy={busy} blocked={pendingNavigation !== undefined} onboarding={onboarding}
                providersReady={providers !== undefined} dirty={dirty} modelReady={modelReady}
                reasoningTemplates={reasoningTemplates} models={providerModels} imageModels={imageCatalog[presetId] ?? []}
                catalogAvailable={client.readModelCatalog !== undefined} catalogLoading={catalogLoading}
                catalogFailed={catalogFailed} hasDiscoveredModels={hasDiscoveredModels}
                canDiscover={client.discoverProviderModels !== undefined && discoveryReady}
                discovering={discovering} offerDefaultChoice={offerDefaultChoice}
                discoveryFeedback={discoveryFeedback?.client === client && discoveryFeedback.epoch === draftEpoch
                  ? <small role="status" data-ui-discovery-status>{renderSettingsMessage(t, discoveryFeedback.message)}</small> : null}
                onDirty={markDirty} onModelReady={ready => {
                  if (formGeneration === modelFieldGeneration.current) { setModelReady(ready); markDirty(); }
                }}
                onPreset={value => {
                  invalidateDiscovery(); clearDraftCredential(); setPresetId(value);
                  resetModelField(client.readModelCatalog === undefined); markDirty();
                }}
                onChange={event => {
                  markDirty();
                  const target = event.target;
                  if (target instanceof HTMLInputElement && (target.name === "baseUrl" || target.name === "credential")) {
                    invalidateDiscovery();
                    if (target.name === "baseUrl") clearDraftCredential();
                    setDiscoveryReady(canDiscover(event.currentTarget));
                  }
                }} onSubmit={event => void save(event)} onDiscover={() => void discoverModels()}
                onCancel={configured.length > 0 ? () => navigate(selected ? { kind: "detail", id: selected.connectionId } : { kind: "list" }) : undefined} />
            </> : selected ? <ProviderSummary key={selected.connectionId} provider={selected} busy={busy} confirming={confirmingRemoval}
              {...(client.refreshProviderReasoning === undefined ? {} : { onRefreshReasoning: () => void refreshReasoning(selected) })}
              onEdit={() => beginEdit(selected)} onRemove={() => setConfirmingRemoval(true)}
              onConfirm={() => void remove(selected)} onKeep={() => setConfirmingRemoval(false)} /> : null}
            {error === undefined ? null : <p className={classes("settings-error")} role="alert">{renderSettingsMessage(t, error)}</p>}
            {status === undefined ? null : <p className={classes("success")} role="status" data-ui-provider-status>{renderSettingsMessage(t, status)}</p>}
          </div>
        </div>
      </>}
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
      ...customReasoningRequest(data),
      ...customReasoningTemplate(data),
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

function customReasoningRequest(data: FormData): Pick<SaveProviderRequest, "conversationReasoning"> {
  const kind = data.get("conversationReasoningKind");
  if (kind === "none") return { conversationReasoning: null };
  if (kind !== "openai-effort" && kind !== "deepseek-effort") return kind === "automatic" ? { conversationReasoning: "automatic" } : {};
  const values = requiredFormText(data, "conversationReasoningValues").split(/[,，]/).map(value => value.trim());
  if (values.length < 1 || values.length > 16 || new Set(values).size !== values.length || values.some(value => !/^[a-z][a-z0-9_-]{0,63}$/.test(value) || value === "default")) throw new SettingsDisplayError({ key: "invalidReasoningValues" });
  return { conversationReasoning: { kind, options: values.map(value => ({ id: value, value })) } };
}

function customReasoningTemplate(data: FormData): Pick<SaveProviderRequest, "conversationReasoningTemplate"> {
  const value = data.get("conversationReasoningTemplate");
  if (typeof value !== "string") return {};
  if (value === "none") return { conversationReasoningTemplate: null };
  const delimiter = value.indexOf(":");
  const providerId = value.slice(0, delimiter), modelId = value.slice(delimiter + 1);
  if ((providerId !== "openai" && providerId !== "deepseek") || !modelId || modelId.length > 256) throw new SettingsDisplayError({ key: "invalidReasoningTemplate" });
  return { conversationReasoningTemplate: { providerId, modelId } };
}
