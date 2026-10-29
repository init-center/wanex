import settingsStyles from "./styles.module.css";
import sharedStyles from "../shared/styles.module.css";
import { useAppTranslation } from "../../i18n/provider.js";
import { RefreshCw, Trash2 } from "../icons/index.js";
import type { ReactNode } from "react";
import type { PluginInstalledVersionSummary } from "@wanex/assistant/plugin-management";
import { cx } from "../cx.js";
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
  const active = install.state === "installed";
  const removed = install.state === "removed";
  return (
    <li
      className={settingsStyles["extension-row"]}
      data-ui-extension={`${install.pluginId}@${install.version}`}
      data-ui-extension-state={install.state}
    >
      <div className={settingsStyles["extension-summary"]}>
        <div>
          <strong>{install.displayName}</strong>
          <span>{install.version}</span>
          <em data-state={install.runtimeState}>{runtimeLabel(install, t)}</em>
        </div>
        <p>{capabilitySummary(install.capabilities, t)}</p>
        <small>
          {install.signatureStatus === "unsigned"
            ? t("unsignedCode")
            : signatureLabel(install.signatureStatus, t)}
          {install.commandCount > 0
            ? t("commandsCount", { count: install.commandCount })
            : ""}
        </small>
      </div>
      <div className={settingsStyles["extension-controls"]}>
        {removed ? <span className={settingsStyles["extension-removed"]}>{t("removed")}</span> : (
          <label className={settingsStyles["extension-toggle"]}>
            <input
              type="checkbox"
              checked={active}
              disabled={busy}
              onChange={() => void setState(
                install,
                active ? "disabled" : "installed",
              )}
              aria-label={t(active ? "disableName" : "enableName", { name: install.displayName })}
              data-ui-extension-toggle
            />
            <span aria-hidden="true" />
          </label>
        )}
        {install.runtimeState === "attention_required" ? (
          <button
            type="button"
            className={sharedStyles["icon-button"]} data-ui-icon-button
            disabled={busy}
            onClick={() => void retry()}
            aria-label={t("retryLoadingName", { name: install.displayName })}
            title={t("retryLoading")}
            data-ui-extension-retry
          >
            <RefreshCw size={14} />
          </button>
        ) : null}
        {removed ? null : (
          <button
            type="button"
            className={cx(sharedStyles["icon-button"], settingsStyles["danger-icon"])} data-ui-icon-button
            disabled={busy}
            onClick={(event) => beginRemove(install, event.currentTarget)}
            aria-label={t("removeName", { name: install.displayName })}
            title={t("removeExtension")}
            data-ui-extension-remove
          >
            <Trash2 size={14} />
          </button>
        )}
      </div>
      {install.diagnostic === undefined ? null : (
        <p className={settingsStyles["extension-diagnostic"]} role="status">
          {install.diagnostic.message}
        </p>
      )}
    </li>
  );
}
