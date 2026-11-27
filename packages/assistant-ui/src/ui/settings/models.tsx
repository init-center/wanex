import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { ModelPurpose, ProviderModelConfiguration } from "@wanex/assistant/provider-configuration";
import type { Snapshot } from "../../application/model.js";
import type { Client, Provider } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { ChevronRight, Ellipsis, Plus, RefreshCw } from "../icons/index.js";
import { DisclosurePanel, DisclosureRoot, DisclosureTrigger } from "../primitives/disclosure.js";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../primitives/menu.js";
import { ModelSelect } from "./model-select.js";
import { Switch } from "../primitives/switch.js";
import { StatusToast } from "../primitives/toast.js";
import { useListLayoutMotion } from "../primitives/use-list-layout-motion.js";
import { SettingsConfirmation } from "./confirmation.js";
import { SettingsHeading } from "./heading.js";
import { ModelSettingsDialog, type ModelEditorState } from "./model-dialogs.js";
import { eligiblePurpose, modelFlags, modelName, presetName, providerName, providerPresets } from "./model-presentation.js";
import { ProviderMark } from "./provider-mark.js";
import { useModelSettings } from "./use-model-settings.js";
import { VoiceInputPurposeRow } from "./voice-input-card.js";
import { VoiceOutputPurposeRow } from "./voice-output-card.js";
import buttons from "../primitives/styles.module.css";
import shared from "../shared/styles.module.css";
import settings from "./styles.module.css";
import styles from "./model-settings.module.css";

const purposes = ["default", "vision", "image-generation", "lightweight"] as const;
const purposeTitles = { default: "defaultModel", vision: "visionPurpose", "image-generation": "imagesPurpose", lightweight: "lightweightPurpose" } as const;
const purposeHints = { default: "defaultPurposeHint", vision: "visionPurposeHint", lightweight: "lightweightPurposeHint" } as const;

export function ModelsSection({ client, onSnapshot, navigationGuard, openVoiceRequestId }: {
  readonly client: Client; readonly onSnapshot: (snapshot: Snapshot) => void;
  readonly onError: (message: string | undefined) => void;
  readonly navigationGuard?: import("./assistants.js").SettingsNavigationGuard;
  readonly openVoiceRequestId?: number;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  const managedByHost = !client.listProviders;
  const state = useModelSettings(client, onSnapshot);
  const [editor, setEditor] = useState<ModelEditorState>();
  const [voiceEditorOpen, setVoiceEditorOpen] = useState(false);
  const [voiceOutputEditorOpen, setVoiceOutputEditorOpen] = useState(false);
  const [removing, setRemoving] = useState<Provider>();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [discoveryFailed, setDiscoveryFailed] = useState(false);
  const [statusToast, setStatusToast] = useState<"saved" | "removed">();
  const section = useRef<HTMLElement>(null), addButton = useRef<HTMLButtonElement>(null), confirmationReturn = useRef<HTMLElement | null>(null);
  const listMotion = useListLayoutMotion("provider-connections");
  const configured = state.providers?.providers ?? [];
  const mutable = Boolean(client.configureProviderConnection) && !state.busy;
  useLayoutEffect(() => { setEditor(undefined); setVoiceEditorOpen(false); setVoiceOutputEditorOpen(false); setRemoving(undefined); setExpanded(new Set()); setDiscoveryFailed(false); setStatusToast(undefined); }, [client]);
  useLayoutEffect(() => {
    if (!navigationGuard) return;
    const guard = (next: () => void) => {
      if (state.isBusy()) return;
      if (editor !== undefined || voiceEditorOpen || voiceOutputEditorOpen) return;
      next();
    };
    navigationGuard.current = guard;
    return () => { if (navigationGuard.current === guard) navigationGuard.current = undefined; };
  }, [navigationGuard, editor, voiceEditorOpen, voiceOutputEditorOpen, state]);
  if (managedByHost) {
    return <section ref={section} className={settings["preference-section"]} data-ui-provider-settings data-ui-provider-count={0}>
      <SettingsHeading title={t("models")} description={t("modelsHint")} />
      <p className={styles.empty} data-ui-provider-managed>{t("managedProviders")}</p>
    </section>;
  }
  function connect(preset: typeof providerPresets[number]) {
    if (!mutable) return;
    setDiscoveryFailed(false);
    setEditor({ kind: "connect", preset, connectionId: `connection_${crypto.randomUUID()}` });
  }
  async function save(command: Parameters<typeof state.configure>[0], acknowledge: () => void) {
    const result = await state.configure(command, acknowledge);
    if (result?.discoveryFailure) setDiscoveryFailed(true);
    if (result) setStatusToast("saved");
    if (result && command.action === "connect") setExpanded(current => new Set([...current, command.connectionId]));
  }
  const modelOptions = (purpose: ModelPurpose) => configured.flatMap(provider => (provider.inventory?.models ?? []).filter(model => eligiblePurpose(model, purpose)).map(model => ({ value: model.endpointId, label: `${modelName(model)} · ${providerName(provider, t)}` })));
  return <section ref={section} className={settings["preference-section"]} data-ui-provider-settings data-ui-provider-count={configured.length} aria-busy={state.loading || state.busy}>
    <SettingsHeading title={t("models")} description={t("modelsHint")}>
      <button ref={addButton} type="button" className={buttons.button} data-variant="primary" data-ui-action="add-provider" disabled={!mutable} onClick={() => connect("openai")}><Plus size={16}/>{t("connectProvider")}</button>
    </SettingsHeading>
    {state.loadFailed ? <div className={styles.feedback} role="alert" data-ui-provider-load-error>{t("providersLoadFailed")}<button className={buttons.button} type="button" disabled={state.busy || state.loading} data-ui-action="retry-load-providers" onClick={() => void state.load()}>{t("retry")}</button></div> : null}
    {state.failed && !editor && !removing ? <div className={styles.feedback} role="alert">{t("modelConnectionFailed")}<button className={buttons.button} type="button" disabled={state.busy || state.loading} onClick={() => void state.load()}>{t("refreshConnections")}</button></div> : null}
    {discoveryFailed ? <p className={styles.hint} role="status">{t("providerDiscoveryIncomplete")}</p> : null}
    <section className={settings["preference-group"]} aria-label={t("modelPurposes")}>
      <h3 className={settings["settings-subheading"]}>{t("modelPurposes")}</h3>
      <div className={settings["settings-group"]}>{purposes.map(purpose => {
        const current = state.providers?.purposes?.[purpose] ?? "";
        const options = modelOptions(purpose);
        if (current && !options.some(option => option.value === current)) options.push({ value: current, label: t("modelUnavailable") });
        return <div key={purpose} className={`${settings["settings-row"]} ${styles.purposeRow}`}>
          <span className={settings["settings-row-copy"]}><strong>{t(purposeTitles[purpose])}</strong>{purpose !== "image-generation" ? <small>{t(purposeHints[purpose])}</small> : null}</span>
          <ModelSelect name={`model-purpose-${purpose}`} placeholder={t("notConfigured")} searchLabel={t("searchModels")} emptyLabel={t("noMatchingModels")} label={t(purposeTitles[purpose])} variant="compact" value={current} options={[{ value: "", label: t("notConfigured") }, ...options]}
            disabled={!mutable || state.providers === undefined} onValueChange={value => {
              if (value === current) return;
              void state.configure({ action: "select-purpose", purpose, endpointId: value || null, expectedEndpointId: current || null });
            }} />
        </div>;
      })}<VoiceInputPurposeRow client={client} onOpenChange={setVoiceEditorOpen} {...(openVoiceRequestId !== undefined ? { openVoiceRequestId } : {})} /><VoiceOutputPurposeRow client={client} onOpenChange={setVoiceOutputEditorOpen} /></div>
    </section>
    <section className={settings["preference-group"]} aria-label={t("connectedProviders")}>
      <h3 className={settings["settings-subheading"]}>{t("connectedProviders")}</h3>
      <div className={styles.tray} ref={listMotion} data-ui-provider-list>
        {!state.providers ? (state.loadFailed ? null : <p className={styles.empty} role="status" data-ui-provider-loading>{t("modelsLoading")}</p>) : !configured.length ? <p className={styles.empty}>{t("noConnectedProviders")}</p> : null}
        {configured.map(provider => <DisclosureRoot className={styles.provider} key={provider.connectionId} data-ui-list-item={provider.connectionId} data-ui-provider={provider.connectionId}
          open={expanded.has(provider.connectionId)} onOpenChange={open => setExpanded(current => { const next = new Set(current); if (open) next.add(provider.connectionId); else next.delete(provider.connectionId); return next; })}>
          <div className={styles.providerHead}><DisclosureTrigger type="button" className={styles.providerTrigger} data-ui-provider-select={provider.connectionId}>
            <span className={styles.mark}><ProviderMark {...(provider.presetId ? { presetId: provider.presetId } : {})}/></span>
            <span className={styles.providerCopy}><strong>{providerName(provider, t)}</strong><small>{t("enabledModelCount", { enabled: provider.inventory?.models.filter(model => model.enabled).length ?? provider.endpoints.length, total: provider.inventory?.models.length ?? provider.endpoints.length })} · {t(provider.credentialConfigured ? "credentialSaved" : "credentialMissing")}</small></span>
            <ChevronRight size={16} className={styles.chevron}/>
          </DisclosureTrigger>
            <Menu><MenuTrigger><button type="button" className={shared["icon-button"]} aria-disabled={state.busy || undefined}
              onClickCapture={event => { if (state.isBusy()) { event.preventDefault(); event.stopPropagation(); } }}
              onKeyDownCapture={event => { if (state.isBusy() && ["Enter", " ", "ArrowDown", "ArrowUp"].includes(event.key)) { event.preventDefault(); event.stopPropagation(); } }}
              aria-label={t("providerMore", { name: providerName(provider, t) })} data-ui-provider-menu={provider.connectionId}><Ellipsis size={16}/></button></MenuTrigger>
              <MenuContent label={providerName(provider, t)} side="bottom" align="end">
                <MenuItem title={t("changeCredential")} disabled={!mutable || !provider.inventory} onSelect={() => setEditor({ kind: "credential", provider })}/>
                <MenuItem title={t("refreshProviderModels")} icon={<RefreshCw size={16}/>} disabled={!mutable || !provider.inventory} onSelect={() => { void state.configure({ action: "refresh-models", connectionId: provider.connectionId, expectedModelsDigest: provider.inventory!.modelsDigest }); }}/>
                <MenuItem title={t("disconnectProvider")} tone="danger" data-ui-provider-remove={provider.connectionId} disabled={state.busy || !client.removeProvider} onSelect={() => { confirmationReturn.current = section.current?.querySelector(`[data-ui-provider-menu="${CSS.escape(provider.connectionId)}"]`) ?? null; setRemoving(provider); }}/>
              </MenuContent>
            </Menu>
          </div>
          <DisclosurePanel aria-label={providerName(provider, t)} inert={!expanded.has(provider.connectionId)} data-ui-provider-details={provider.connectionId}>
            <div className={styles.models}>
              {provider.inventory?.models.map(model => <ModelRow key={model.endpointId} model={model} disabled={!mutable || !expanded.has(provider.connectionId)}
                onEdit={() => setEditor({ kind: "model", provider, model })} onToggle={enabled => { void state.configure({ action: "configure-model", connectionId: provider.connectionId, expectedModelsDigest: provider.inventory!.modelsDigest, endpointId: model.endpointId, enabled }); }}/>) }
              {!provider.inventory?.models.length ? <p className={styles.hint}>{t("noProviderModels")}</p> : null}
              <button type="button" className={styles.link} data-ui-add-model={provider.connectionId} disabled={!mutable || !provider.inventory || !expanded.has(provider.connectionId)} onClick={() => setEditor({ kind: "add", provider })}>{t("addModel")}</button>
            </div>
          </DisclosurePanel>
        </DisclosureRoot>)}
      </div>
    </section>
    <section className={settings["preference-group"]} aria-label={t("availableProviders")}>
      <h3 className={settings["settings-subheading"]}>{t("availableProviders")}</h3>
      <div className={styles.tray}>{providerPresets.filter(preset => preset === "openai-compatible" || !configured.some(provider => provider.presetId === preset)).map(preset => <div className={styles.available} key={preset}>
        <span className={styles.mark}><ProviderMark presetId={preset}/></span><strong>{presetName(preset, t)}</strong>
        <button type="button" className={buttons.button} data-size="compact" disabled={!mutable} onClick={() => connect(preset)}>{t("connect")}</button>
      </div>)}</div>
    </section>
    {editor ? <ModelSettingsDialog editor={editor} busy={state.busy} failed={state.failed} failureCode={state.failureCode} save={save} close={() => setEditor(undefined)} {...(client.discoverProviderModels ? { onTestConnection: client.discoverProviderModels } : {})} {...(client.discoverLocalProviders ? { onDiscoverLocal: client.discoverLocalProviders } : {})}/>: null}
    {removing ? <SettingsConfirmation title={t("disconnectProviderTitle", { name: providerName(removing, t) })} description={t("disconnectProviderHint")} confirmLabel={t("disconnectProvider")} cancelLabel={t("cancel")}
      busy={state.busy} isBusy={state.isBusy} returnFocus={confirmationReturn} fallbackFocus={addButton} qa="provider-remove" error={state.failed ? t("modelConnectionFailed") : undefined}
      onConfirm={() => void state.remove(removing.connectionId, () => { setRemoving(undefined); setStatusToast("removed"); })} onCancel={() => { if (!state.isBusy()) setRemoving(undefined); }}/> : null}
    {statusToast ? <StatusToast message={t(statusToast === "removed" ? "providerRemoved" : "providerSaved")} onDismiss={() => setStatusToast(undefined)} dataAttr="data-ui-provider-status" /> : null}
  </section>;
}

function ModelRow({ model, disabled, onEdit, onToggle }: { readonly model: ProviderModelConfiguration; readonly disabled: boolean; readonly onEdit: () => void; readonly onToggle: (enabled: boolean) => void }) {
  const { t } = useAppTranslation("settings");
  const flags = modelFlags(model), name = modelName(model);
  return <div className={styles.modelRow} data-ui-provider-model={model.catalogModel.id} data-ui-endpoint-id={model.endpointId}>
    <button type="button" className={styles.modelName} title={name} aria-label={t("configureName", { name })} onClick={onEdit} disabled={disabled}>{name}</button>
    {model.catalogModel.catalog.source === "custom" ? <button type="button" className={styles.link} onClick={onEdit} disabled={disabled}>{t("configureModel")}</button> : null}
    <span className={styles.tags}>{flags.vision ? <span className={styles.tag}>{t("modelVision")}</span> : null}{flags.reasoning ? <span className={styles.tag}>{t("modelReasoning")}</span> : null}{flags.tools ? <span className={styles.tag}>{t("modelTools")}</span> : null}{flags.images ? <span className={styles.tag}>{t("modelImageGeneration")}</span> : null}</span>
    <Switch aria-label={t("enableModel", { name })} checked={model.enabled} disabled={disabled} onChange={event => onToggle(event.target.checked)}/>
  </div>;
}
