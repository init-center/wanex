import { RefreshCw, Check, Image, KeyRound, MessageSquare, Pencil, Trash2 } from "../icons/index.js";
import type { ReactNode } from "react";
import type { TFunction } from "i18next";
import type { Provider, ProviderPresetId } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import styles from "./provider-form.module.css";
import { ProviderMark } from "./provider-mark.js";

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
function ProviderIcon({ provider }: { readonly provider: Provider }) {
  return <ProviderMark {...(provider.presetId ? { presetId: provider.presetId } : {})} />;
}
export function ProviderNavigation({ providers, selectedId, busy, hidden, onSelect }: {
  readonly providers: readonly Provider[];
  readonly selectedId: string | undefined;
  readonly busy: boolean;
  readonly hidden: boolean;
  readonly onSelect: (provider: Provider) => void;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  return <nav className={styles.navigation} hidden={hidden} aria-label={t("configuredProviders")}>
    <h2>{t("configuredProviders")} <span>{providers.length}</span></h2>
    <ul data-ui-provider-list>
      {providers.map(provider => <li key={provider.connectionId} data-ui-provider={provider.connectionId}
        data-ui-provider-base-url={provider.baseUrl ?? ""}
        data-ui-conversation-endpoint-id={conversationEndpoint(provider)?.id ?? ""}
        data-ui-conversation-model-id={conversationEndpoint(provider)?.model.id ?? ""}
        data-ui-image-generation-model-id={imageEndpoint(provider)?.model.id ?? ""}>
        <button type="button" data-ui-provider-select={provider.connectionId} disabled={busy}
          aria-current={selectedId === provider.connectionId ? "true" : undefined} onClick={() => onSelect(provider)}>
          <span className={styles.providerIcon}><ProviderIcon provider={provider} /></span>
          <span className={styles.navigationCopy}><strong>{providerName(provider, t)}</strong>
            <small>{conversationEndpoint(provider)?.model.id ?? provider.connectionId}</small></span>
          {provider.active ? <span className={styles.defaultCheck} role="img" aria-label={t("default")} title={t("default")}><Check size={14} /></span> : null}
        </button>
      </li>)}
    </ul>
  </nav>;
}
export function ProviderSummary({ provider, busy, confirming, onEdit, onRemove, onConfirm, onKeep, onRefreshReasoning }: {
  readonly provider: Provider;
  readonly busy: boolean;
  readonly confirming: boolean;
  readonly onRefreshReasoning?: () => void;
  readonly onEdit: () => void;
  readonly onRemove: () => void;
  readonly onConfirm: () => void;
  readonly onKeep: () => void;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  return <div data-ui-provider-details={provider.connectionId}>
    <header className={styles.detailHeader}>
      <div className={styles.identity}><span className={styles.providerIcon}><ProviderIcon provider={provider} /></span>
        <h2 tabIndex={-1} data-ui-provider-heading>{providerName(provider, t)}</h2>
        {provider.active ? <span className={styles.badge}>{t("default")}</span> : null}
      </div>
      <div className={styles.detailActions}>
        {onRefreshReasoning && provider.presetId ? <button type="button" className={styles.quietButton} data-ui-refresh-reasoning={provider.connectionId} disabled={busy} onClick={onRefreshReasoning}><RefreshCw size={14} aria-hidden="true" />{t("refreshReasoning")}</button> : null}
        {provider.presetId ? <button type="button" className={styles.quietButton} data-ui-provider-edit={provider.connectionId} disabled={busy} onClick={onEdit}>
          <Pencil size={14} aria-hidden="true" />{t("edit")}
        </button> : null}
        <button type="button" className={styles.iconButton} data-ui-provider-remove={provider.connectionId} disabled={busy}
          aria-label={t("removeName", { name: providerName(provider, t) })} title={t("removeName", { name: providerName(provider, t) })} onClick={onRemove}>
          <Trash2 size={16} aria-hidden="true" />
        </button>
      </div>
    </header>
    {confirming ? <div className={styles.confirmation} role="group" aria-label={t("removeNameQuestion", { name: providerName(provider, t) })}>
      <p>{t("removeProviderNotice")}</p>
      <div className={styles.detailActions}><button type="button" className={styles.quietButton} disabled={busy} onClick={onKeep}>{t("keep")}</button>
        <button type="button" className={styles.dangerButton} data-ui-provider-remove-confirm={provider.connectionId} disabled={busy} onClick={onConfirm}>{t("remove")}</button></div>
    </div> : null}
    <section className={styles.summarySection}>
      <h3>{t("connectionDetails")}</h3>
      <dl className={styles.summaryRows}>
        <div><dt><KeyRound size={15} aria-hidden="true" />{t("apiKey")}</dt><dd>{t(provider.credentialConfigured ? "credentialSaved" : "credentialMissing")}</dd></div>
        {provider.baseUrl ? <div><dt>{t("baseUrl")}</dt><dd className={styles.code}>{provider.baseUrl}</dd></div> : null}
      </dl>
    </section>
    <section className={styles.summarySection}>
      <h3>{t("models")}</h3>
      <dl className={styles.summaryRows}>
        <div><dt><MessageSquare size={15} aria-hidden="true" />{t("conversationModel")}</dt><dd className={styles.code}>{conversationEndpoint(provider)?.model.id ?? t("notConfigured")}</dd></div>
        {imageEndpoint(provider) ? <div><dt><Image size={15} aria-hidden="true" />{t("imageModel")}</dt><dd className={styles.code}>{imageEndpoint(provider)?.model.id}</dd></div> : null}
      </dl>
    </section>
  </div>;
}
