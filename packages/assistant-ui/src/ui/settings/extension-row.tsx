import settingsStyles from "./styles.module.css";
import sharedStyles from "../shared/styles.module.css";
import { useAppTranslation } from "../../i18n/provider.js";
import { Ellipsis, Info, Package, RefreshCw, Trash2 } from "../icons/index.js";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../primitives/menu.js";
import { useId, useRef, useState, type ReactNode } from "react";
import type { PluginInstalledVersionSummary } from "@wanex/assistant/plugin-management";
import { Switch } from "../primitives/switch.js";
import { DisclosureRoot, DisclosurePanel } from "../primitives/disclosure.js";
import styles from "./extensions.module.css";
import {
  capabilitySummary,
  runtimeLabel,
  signatureLabel,
} from "./extension-format.js";

export function ExtensionRow({
  install,
  busy,
  setState,
  retry,
  beginRemove,
}: {
  readonly install: PluginInstalledVersionSummary;
  readonly busy: boolean;
  readonly setState: (
    install: PluginInstalledVersionSummary,
    state: "installed" | "disabled" | "removed",
  ) => Promise<void>;
  readonly retry: () => Promise<void>;
  readonly beginRemove: (
    install: PluginInstalledVersionSummary,
    trigger: HTMLButtonElement,
  ) => void;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const active = install.state === "installed";
  const removed = install.state === "removed";
  return (
    <DisclosureRoot render={<li />} open={expanded}
      className={styles.row}
      data-ui-list-item={`${install.pluginId}@${install.version}`}
      data-ui-extension={`${install.pluginId}@${install.version}`}
      data-ui-extension-state={install.state}
    >
      <span className={settingsStyles["settings-mark"]}><Package size={18} /></span>
      <div className={styles.summary}>
        <strong>{install.displayName}</strong>
        <p>{t("extensionVersion", { version: install.version })}{t("commandsCount", { count: install.commandCount })}</p>
      </div>
      <div className={styles.controls}>
        {removed ? <span className={styles.state}>{t("removed")}</span> : (
          <Switch
            checked={active}
            disabled={busy}
            onChange={() => void setState(
              install,
              active ? "disabled" : "installed",
            )}
            aria-label={t(active ? "disableName" : "enableName", { name: install.displayName })}
            data-ui-extension-toggle
          />
        )}
        {removed ? null : <Menu>
          <MenuTrigger disabled={busy}><button
            ref={menuTrigger}
            type="button"
            className={sharedStyles["icon-button"]} data-ui-icon-button
            aria-label={t("extensionActions", { name: install.displayName })}
            data-ui-extension-menu
          >
            <Ellipsis size={16} />
          </button></MenuTrigger>
          <MenuContent label={t("extensionActions", { name: install.displayName })} side="bottom" align="end">
            <MenuItem title={t(expanded ? "hideExtensionDetails" : "extensionDetails")} icon={<Info size={16} />}
              aria-controls={detailsId} data-ui-extension-details-action onSelect={() => setExpanded(!expanded)} />
            <MenuItem title={t("removeName", { name: install.displayName })} icon={<Trash2 size={16} />} tone="danger" data-ui-extension-remove
              onSelect={() => {
                if (menuTrigger.current) beginRemove(install, menuTrigger.current);
              }} />
          </MenuContent>
        </Menu>}
      </div>
      <DisclosurePanel id={detailsId} className={styles.details} inert={!expanded}>
        <div className={styles.detailBody} role="region" aria-label={t("extensionDetailsName", { name: install.displayName })} data-ui-extension-details>
          <p>{capabilitySummary(install.capabilities, t)}</p>
          <p>{install.signatureStatus === "unsigned" ? t("unsignedCode") : signatureLabel(install.signatureStatus, t)} · {runtimeLabel(install, t)}</p>
        </div>
      </DisclosurePanel>
      {install.diagnostic === undefined && install.runtimeState !== "attention_required" ? null : (
        <div className={styles.diagnostic} role="status" data-ui-extension-diagnostic>
          <span>{install.diagnostic?.message ?? runtimeLabel(install, t)}</span>
          {install.runtimeState === "attention_required" ? <button
            type="button"
            className={sharedStyles["icon-button"]} data-ui-icon-button
            disabled={busy}
            onClick={() => void retry()}
            aria-label={t("retryLoadingName", { name: install.displayName })}
            title={t("retryLoading")}
            data-ui-extension-retry
          ><RefreshCw size={14} /></button> : null}
        </div>
      )}
    </DisclosureRoot>
  );
}
