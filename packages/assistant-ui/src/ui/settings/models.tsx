import { EditorDialog } from "../primitives/editor-dialog.js";
import buttons from "../primitives/styles.module.css";
import shared from "../shared/styles.module.css";
import { SettingsHeading } from "./heading.js";
import settingsStyles from "./styles.module.css";
import { settingsMessage, SettingsDisplayError, renderSettingsMessage, type SettingsFeedback } from "./messages.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { LoaderCircle, Plus, RefreshCw } from "../icons/index.js";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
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
import styles from "./provider-form.module.css";
import { ProviderEditor } from "./provider-editor.js";
import { SettingsConfirmation } from "./confirmation.js";
import { ProviderNavigation, ProviderSummary, providerName, conversationEndpoint } from "./provider-summary.js";

type Navigation = { readonly kind: "new" | "list" | "close" } | { readonly kind: "detail"; readonly id: string };

/**
 * Providers and their models, using the same form for initial setup and later edits.
 */
export function ModelsSection({
  client,
  onSnapshot,
  onError,
}: {
  readonly client: Client;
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
  const [editorOpen, setEditorOpen] = useState(false);
  const editorReturn = useRef<HTMLElement | null>(null);
  const returnToSaved = useRef(false);
  const [dirty, setDirty] = useState(false);
  const dirtyRef = useRef(false);
  const initialized = useRef(false);
  const [pendingNavigation, setPendingNavigation] = useState<Navigation>();
  const [confirmingRemoval, setConfirmingRemoval] = useState(false);
  const mutationPending = useRef(false);
  const confirmationReturn = useRef<HTMLElement | null>(null);
  const confirmationFallback = useRef<HTMLButtonElement | null>(null);
  const removalRetry = useRef<HTMLButtonElement | null>(null);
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
    setEditorOpen(false);
    editorReturn.current = null;
    returnToSaved.current = false;
    setDirty(false);
    dirtyRef.current = false;
    initialized.current = false;
    setPendingNavigation(undefined);
    setConfirmingRemoval(false);
    confirmationReturn.current = null;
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
    mutationPending.current = false;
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
        if (sectionRef.current?.querySelector("[data-ui-provider-detail-pane]")?.contains(document.activeElement)) setShowDetail(true);
        else if (sectionRef.current?.querySelector("[data-ui-provider-list]")?.contains(document.activeElement)) setShowDetail(false);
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

  const canDiscover = useCallback((form: HTMLFormElement | null): boolean => {
    if (!form) return false;
    const data = new FormData(form);
    if (presetId === "openai-compatible") {
      const input = form.elements.namedItem("baseUrl");
      return input instanceof HTMLInputElement && input.value.trim().length > 0 && input.validity.valid;
    }
    return Boolean(optionalFormText(data, "credential") || editing?.credentialConfigured);
  }, [presetId, editing?.credentialConfigured]);
  const updateDiscoveryReady = useCallback(() => setDiscoveryReady(canDiscover(formRef.current)), [canDiscover]);

  useLayoutEffect(updateDiscoveryReady, [updateDiscoveryReady, formGeneration, mode]);

  useLayoutEffect(() => {
    if (!focusRequested.current || pendingNavigation || confirmingRemoval) return;
    focusRequested.current = false;
    const target = !showDetail && configured.length > 0
      ? sectionRef.current?.querySelector<HTMLElement>('[data-ui-provider-select][aria-current]')
        ?? sectionRef.current?.querySelector<HTMLElement>('[data-ui-provider-select]')
      : mode === "detail" ? sectionRef.current?.querySelector<HTMLElement>('[data-ui-provider-select][aria-current]')
      : formRef.current?.querySelector<HTMLElement>('button:not(:disabled), input:not(:disabled):not([type="hidden"])');
    target?.focus();
    if (!editorOpen && target) editorReturn.current = target;
  }, [mode, selectedId, formGeneration, pendingNavigation, confirmingRemoval, narrow, showDetail, editorOpen]);

  useEffect(() => {
    if (editorOpen || !returnToSaved.current) return;
    // A newly created row does not exist during the dialog's unmount cleanup.
    // Resolve it after commit; the dialog deliberately yields return ownership.
    returnToSaved.current = false;
    const row = sectionRef.current?.querySelector<HTMLElement>('[data-ui-provider-select][aria-current]');
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest" });
  }, [editorOpen]);

  function markDirty(): void { dirtyRef.current = true; setDirty(true); }

  function keepDraft(): void {
    setPendingNavigation(undefined);
  }

  function navigate(target: Navigation): void {
    if (mutationPending.current) return;
    if (target.kind === "new" && !editorOpen)
      editorReturn.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (target.kind === "new") returnToSaved.current = false;
    if (dirtyRef.current && mode !== "detail") {
      confirmationReturn.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setPendingNavigation(target); return;
    }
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
    setMode(target.kind === "new" ? "new" : "detail");
    setEditorOpen(target.kind === "new");
    if (target.kind === "detail" || target.kind === "list") setShowDetail(target.kind === "detail");
    focusRequested.current = target.kind === "detail" || target.kind === "list";
  }

  function resetModelField(ready: boolean): void {
    // Ignore callbacks from the previous field when native form.reset runs.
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
    if (client.saveProvider === undefined || mutationPending.current || providers === undefined) return;
    mutationPending.current = true;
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
      setEditorOpen(!saved);
      setShowDetail(true);
      setPendingNavigation(undefined);
      setDirty(false);
      dirtyRef.current = false;
      // The dialog resolves this after the saved row has mounted and its modal
      // focus boundary has been released. Focusing during commit is too early.
      returnToSaved.current = Boolean(saved);
      focusRequested.current = false;
      setEditing(undefined);
      setPresetId("openai");
      invalidateDiscovery();
      resetModelField(client.readModelCatalog === undefined);
      form.reset();
      setStatus(settingsMessage("providerSaved"));
    } catch (reason) {
      if (isCurrentClient(generation)) setError(errorMessage(reason));
    } finally {
      if (isCurrentClient(generation)) { mutationPending.current = false; setBusy(false); }
    }
  }

  async function refreshReasoning(provider: Provider): Promise<void> {
    if (mutationPending.current || client.refreshProviderReasoning === undefined) return;
    mutationPending.current = true;
    const generation = clientGeneration.current;
    setBusy(true); setError(undefined); setStatus(undefined);
    try {
      const result = await client.refreshProviderReasoning({ connectionId: provider.connectionId });
      if (!isCurrentClient(generation)) return;
      setProviders(result.providers); onSnapshot(result.snapshot); setStatus(settingsMessage("reasoningRefreshed"));
    } catch { if (isCurrentClient(generation)) setError(settingsMessage("reasoningRefreshFailed")); }
    finally { if (isCurrentClient(generation)) { mutationPending.current = false; setBusy(false); } }
  }

  async function remove(provider: Provider): Promise<void> {
    if (client.removeProvider === undefined || mutationPending.current) return;
    mutationPending.current = true;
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
      confirmationReturn.current = null;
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
    } catch {
      if (isCurrentClient(generation)) setError(settingsMessage("providerRemoveFailed"));
    } finally {
      if (isCurrentClient(generation)) { mutationPending.current = false; setBusy(false); }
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
    editorReturn.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    returnToSaved.current = false;
    setEditorOpen(true);
    setSelectedId(provider.connectionId);
    setMode("edit");
    setShowDetail(true);
    setDirty(false);
    dirtyRef.current = false;
    setConfirmingRemoval(false);
    setError(undefined);
    focusRequested.current = false;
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

  const editingForm = editorOpen;
  const detail = (presented: boolean, editor = false) => (
    <div className={styles.detail} data-ui-provider-detail-pane hidden={!presented}>
            {editor && pendingNavigation ? <SettingsConfirmation qa="provider-discard" title={t("unsavedProviderChanges")} description={t("discardProviderChangesHint")}
              confirmLabel={t("discardChanges")} cancelLabel={t("keepEditing")} busy={false} isBusy={() => mutationPending.current}
              returnFocus={confirmationReturn} fallbackFocus={confirmationFallback}
              cancelData={{ "data-ui-action": "keep-provider-draft" }} confirmData={{ "data-ui-action": "discard-provider-draft" }}
              onCancel={keepDraft} onConfirm={() => {
                // Both nested layers close together. Their return targets must
                // agree; the confirmation must not restore an unrelated Add.
                confirmationReturn.current = pendingNavigation.kind === "close" ? editorReturn.current : null;
                applyNavigation(pendingNavigation);
              }} /> : null}
            {editor ? <>
              <ProviderEditor key={formGeneration} formRef={formRef} generation={formGeneration}
                presetId={presetId} editing={editing} busy={busy} blocked={pendingNavigation !== undefined}
                providersReady={providers !== undefined} dirty={dirty} modelReady={modelReady}
                feedback={error === undefined ? null : renderSettingsMessage(t, error)}
                reasoningTemplates={reasoningTemplates} models={providerModels} imageModels={imageCatalog[presetId] ?? []}
                catalogAvailable={client.readModelCatalog !== undefined} catalogLoading={catalogLoading}
                catalogFailed={catalogFailed}
                supportsDiscovery={client.discoverProviderModels !== undefined}
                canDiscover={discoveryReady}
                discovering={discovering} offerDefaultChoice={offerDefaultChoice}
                discoveryFeedback={discoveryFeedback?.client === client && discoveryFeedback.epoch === draftEpoch
                  ? <small role="status" data-ui-discovery-status>{renderSettingsMessage(t, discoveryFeedback.message)}</small> : null}
                onFormReady={updateDiscoveryReady}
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
                onCancel={() => navigate({ kind: "close" })} />
            </> : selected ? <ProviderSummary key={selected.connectionId} provider={selected} busy={busy}
              {...(client.refreshProviderReasoning === undefined ? {} : { onRefreshReasoning: () => void refreshReasoning(selected) })}
              onEdit={() => beginEdit(selected)} onRemove={trigger => { confirmationReturn.current = trigger; setError(undefined); setConfirmingRemoval(true); }} /> : null}
            {error === undefined || confirmingRemoval || editingForm || editor ? null : <p className={settingsStyles["settings-error"]} role="alert">{renderSettingsMessage(t, error)}</p>}
            {status === undefined ? null : <p className={settingsStyles["success"]} role="status" data-ui-provider-status>{renderSettingsMessage(t, status)}</p>}
          </div>
  );
  return (
    <section ref={sectionRef} className={styles.root} data-ui-provider-settings
      data-ui-provider-count={providers === undefined ? undefined : configured.length}
      data-ui-provider-mobile-detail={showDetail && !editingForm ? "true" : "false"}
      data-ui-provider-view={editingForm ? mode === "edit" ? "edit" : "new" : "detail"}
      onKeyDown={event => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        if (pendingNavigation) { event.stopPropagation(); keepDraft(); }
        else if (dirty && editingForm) {
          event.stopPropagation();
          navigate({ kind: "close" });
        }
      }}>
      <SettingsHeading className={styles.header} title={t("models")} description={t("modelsHint")}>
          <div className={styles.toolbar}>
          {client.refreshModelCatalog ? <button type="button" className={shared["icon-button"]} disabled={catalogRefreshing}
            aria-busy={catalogRefreshing} data-ui-action="refresh-model-catalog"
            aria-label={t(catalogRefreshing ? "updatingModels" : "updateModels")}
            onClick={() => void refreshCatalog()} title={t("updateModelsHint")}>
            {catalogRefreshing ? <LoaderCircle className={styles.spinning} size={17} aria-hidden="true" /> : <RefreshCw size={17} aria-hidden="true" />}
          </button> : null}
          {providerManagementAvailable ? <button ref={confirmationFallback} type="button" className={buttons.button} data-variant="primary"
            data-ui-action="add-provider" disabled={busy} onClick={() => navigate({ kind: "new" })}>
            <Plus size={16} aria-hidden="true" />{t("addProvider")}
          </button> : null}
          </div>
        {client.refreshModelCatalog ? <div className={styles.catalogRow} data-idle={!catalogRefreshing && !catalogFeedback || undefined}>
          <span className={styles.catalogFeedback} role={catalogRefreshing || catalogFeedback ? "status" : undefined}
            aria-live="polite" data-ui-catalog-feedback data-failed={catalogFeedback?.failed || undefined}>
            {catalogRefreshing ? t("updatingModels") : catalogFeedback ? renderSettingsMessage(t, catalogFeedback.message) : null}
          </span>
        </div> : null}
      </SettingsHeading>
      {!providerManagementAvailable ? <p className={styles.hint}>{t("managedProviders")}</p> : <>
        {providers === undefined && !providersLoadFailed ? <p className={styles.hint} role="status" data-ui-provider-loading>{t("loadingProviders")}</p> : null}
        {providers === undefined && providersLoadFailed ? <div className={styles.loadError} data-ui-provider-load-error>
          <p className={settingsStyles["settings-error"]} role="alert">{t("providersLoadFailed")}</p>
          <button type="button" className={buttons.button} data-ui-action="retry-load-providers"
            disabled={providersLoading} aria-busy={providersLoading} onClick={() => void loadProviders()}>
            {providersLoading ? <LoaderCircle className={styles.spinning} size={14} aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />}
            {t(providersLoading ? "loadingProviders" : "retryLoadingProviders")}
          </button>
        </div> : null}
        <div className={styles.workspace} data-has-providers={configured.length > 0 || undefined}>
          {configured.length > 0 ? <ProviderNavigation providers={configured} selectedId={selected?.connectionId}
            hidden={false} expanded={showDetail} busy={busy} onSelect={provider => navigate(showDetail && selected?.connectionId === provider.connectionId ? { kind: "list" } : { kind: "detail", id: provider.connectionId })}>{detail}</ProviderNavigation> : null}
          {editingForm ? <EditorDialog title={editing ? t("editName", { name: providerName(editing, t) }) : t("addAProvider")} closeLabel={t("cancel")} busy={busy}
            returnFocus={() => returnToSaved.current ? false : editorReturn.current}
            onClose={() => { if (pendingNavigation) keepDraft(); else navigate({ kind: "close" }); }}>{detail(true, true)}</EditorDialog> : null}
        </div>
      </>}
      {confirmingRemoval && selected ? <SettingsConfirmation qa="provider-remove" title={t("removeNameQuestion", { name: providerName(selected, t) })}
        description={t("removeProviderNotice")} confirmLabel={t("remove")} cancelLabel={t("keep")}
        busy={busy} isBusy={() => mutationPending.current} returnFocus={confirmationReturn} fallbackFocus={confirmationFallback}
        confirmRef={removalRetry} settledFocus={removalRetry} confirmData={{ "data-ui-provider-remove-confirm": selected.connectionId }}
        {...(error === undefined ? {} : { error: renderSettingsMessage(t, error) })}
        onConfirm={() => void remove(selected)} onCancel={() => { if (!mutationPending.current) { setConfirmingRemoval(false); setError(undefined); } }} /> : null}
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
  return reason instanceof SettingsDisplayError ? reason.display : settingsMessage("providerFailed");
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
