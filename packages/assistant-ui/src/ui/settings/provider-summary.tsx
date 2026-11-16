import { useListLayoutMotion } from "../primitives/use-list-layout-motion.js";
import { RefreshCw, ChevronRight, Pencil, Trash2 } from "../icons/index.js";
import { useId, type ReactNode } from "react";
import type { TFunction } from "i18next";
import type { Provider, ProviderEndpoint, ProviderPresetId } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import styles from "./provider-form.module.css";
import { ProviderMark } from "./provider-mark.js";
import buttons from "../primitives/styles.module.css";
import shared from "../shared/styles.module.css";
import { DisclosureRoot, DisclosurePanel, DisclosureTrigger } from "../primitives/disclosure.js";

export const providerLabels: Readonly<Record<ProviderPresetId, string>> = {
  openai: "OpenAI", anthropic: "Anthropic", deepseek: "DeepSeek", "openai-compatible": "openai-compatible",
};
export function providerName(provider: Provider, t: TFunction<"settings">): string {
  return provider.presetId === undefined ? provider.providerId
    : provider.presetId === "openai-compatible" ? t("customProvider") : providerLabels[provider.presetId];
}
export function conversationEndpoint(provider: Provider | undefined) {
  return provider?.endpoints.find(endpoint => endpoint.model.operations.includes("conversation"));
}
export function imageEndpoint(provider: Provider | undefined) {
  return provider?.endpoints.find(endpoint => endpoint.model.operations.includes("image.generate"));
}
function configuredModels(provider: Provider): ReadonlyMap<string, readonly ProviderEndpoint[]> {
  const models = new Map<string, ProviderEndpoint[]>();
  for (const endpoint of provider.endpoints) {
    const entries = models.get(endpoint.model.id);
    if (entries) entries.push(endpoint);
    else models.set(endpoint.model.id, [endpoint]);
  }
  return models;
}
function ProviderIcon({ provider }: { readonly provider: Provider }) {
  return <ProviderMark {...(provider.presetId ? { presetId: provider.presetId } : {})} />;
}
export function ProviderNavigation({ providers, selectedId, busy, hidden, expanded, onSelect, children }: {
  readonly providers: readonly Provider[];
  readonly selectedId: string | undefined;
  readonly busy: boolean;
  readonly hidden: boolean;
  readonly expanded: boolean;
  readonly onSelect: (provider: Provider) => void;
  readonly children?: ReactNode | ((presented: boolean) => ReactNode);
}): ReactNode {
  const { t } = useAppTranslation("settings");
  const prefix = useId();
  const listMotion = useListLayoutMotion("providers");
  return <nav className={styles.navigation} hidden={hidden} aria-label={t("configuredProviders")}>
    <ul ref={listMotion} data-ui-provider-list>
      {providers.map((provider, index) => <DisclosureRoot render={<li />} key={provider.connectionId} data-ui-list-item={provider.connectionId} data-ui-provider={provider.connectionId}
        open={selectedId === provider.connectionId && expanded} disabled={busy} onOpenChange={() => onSelect(provider)}
        data-ui-provider-base-url={provider.baseUrl ?? ""}
        data-ui-conversation-endpoint-id={conversationEndpoint(provider)?.id ?? ""}
        data-ui-conversation-model-id={conversationEndpoint(provider)?.model.id ?? ""}
        data-ui-image-generation-model-id={imageEndpoint(provider)?.model.id ?? ""}>
        <DisclosureTrigger type="button" data-ui-provider-select={provider.connectionId} disabled={busy}
          aria-current={selectedId === provider.connectionId ? "true" : undefined} aria-controls={`${prefix}-${index}`}>
          <span className={styles.providerIcon}><ProviderIcon provider={provider} /></span>
          <span className={styles.navigationCopy}><strong>{providerName(provider, t)}</strong>
            <small>{t("configuredModelCount", { count: configuredModels(provider).size })} · {t(provider.credentialConfigured ? "credentialSaved" : "credentialMissing")}</small></span>
          {provider.active ? <span className={styles.defaultTag}>{t("default")}</span> : null}
          <ChevronRight size={16} aria-hidden="true" className={styles.navigationChevron}/>
        </DisclosureTrigger>
        <DisclosurePanel id={`${prefix}-${index}`} inert={selectedId !== provider.connectionId || !expanded} data-ui-provider-panel={provider.connectionId}>
          {presented => selectedId === provider.connectionId ? typeof children === "function" ? children(presented) : children : null}
        </DisclosurePanel>
      </DisclosureRoot>)}
    </ul>
  </nav>;
}
export function ProviderSummary({ provider, busy, onEdit, onRemove, onRefreshReasoning }: {
  readonly provider: Provider;
  readonly busy: boolean;
  readonly onRefreshReasoning?: () => void;
  readonly onEdit: () => void;
  readonly onRemove: (trigger: HTMLButtonElement) => void;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  return <div data-ui-provider-details={provider.connectionId} role="region" aria-label={providerName(provider, t)}>
    <header className={styles.detailHeader}>
      <div className={styles.detailActions}>
        {onRefreshReasoning && provider.presetId ? <button type="button" className={buttons.button} data-size="compact" data-ui-refresh-reasoning={provider.connectionId} disabled={busy} onClick={onRefreshReasoning}><RefreshCw size={14} aria-hidden="true" />{t("refreshReasoning")}</button> : null}
        {provider.presetId ? <button type="button" className={buttons.button} data-size="compact" data-ui-provider-edit={provider.connectionId} disabled={busy} onClick={onEdit}>
          <Pencil size={14} aria-hidden="true" />{t("edit")}
        </button> : null}
        <button type="button" className={shared["icon-button"]} data-ui-provider-remove={provider.connectionId} disabled={busy}
          aria-label={t("removeName", { name: providerName(provider, t) })} title={t("removeName", { name: providerName(provider, t) })} onClick={event => onRemove(event.currentTarget)}>
          <Trash2 size={16} aria-hidden="true" />
        </button>
      </div>
    </header>
    {provider.baseUrl ? <p className={styles.connection}><span>{t("baseUrl")}</span><code>{provider.baseUrl}</code></p> : null}
    <div className={styles.modelRows}>
      {[...configuredModels(provider)].map(([id, endpoints]) => <div key={id} className={styles.modelRow} data-ui-provider-model={id}>
        <code title={id}>{id}</code>
        {endpoints.some(endpoint => endpoint.model.inputModalities.includes("image")) ? <span className={styles.modelTag}>{t("modelVision")}</span> : null}
        {endpoints.some(({ model }) => model.reasoning ? model.reasoning.kind !== "disabled" : model.features.includes("reasoning")) ? <span className={styles.modelTag}>{t("modelReasoning")}</span> : null}
        {endpoints.some(endpoint => endpoint.model.features.includes("tool_calling")) ? <span className={styles.modelTag}>{t("modelTools")}</span> : null}
        {endpoints.some(endpoint => endpoint.model.operations.includes("image.generate")) ? <span className={styles.modelTag}>{t("modelImageGeneration")}</span> : null}
        {provider.active && endpoints.some(endpoint => endpoint.active && endpoint.model.operations.includes("conversation")) ? <span className={styles.defaultTag}>{t("modelConversationDefault")}</span> : null}
      </div>)}
    </div>
  </div>;
}
