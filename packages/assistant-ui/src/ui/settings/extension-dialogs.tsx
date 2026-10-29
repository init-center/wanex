import settingsStyles from "./styles.module.css";
import interactionsStyles from "../conversation/interactions.module.css";
import sharedStyles from "../shared/styles.module.css";
import workflowsStyles from "../workflows/styles.module.css";
import { renderSettingsMessage, type SettingsFeedback } from "./messages.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { ShieldAlert, X } from "../icons/index.js";
import type {
  ReactNode,
  RefObject,
} from "react";
import type {
  LocalPluginReview,
  PluginInstalledVersionSummary,
} from "@wanex/assistant/plugin-management";
import { SettingsSubdialog, Title, Description } from "./subdialog.js";
import {
  capabilityLabel,
  formatBytes,
  formatExpiry,
  shortDigest,
} from "./extension-format.js";

export function ReviewDialog({
  review,
  busy,
  isBusy,
  error,
  initialFocus,
  returnFocus,
  approve,
  cancel,
}: {
  readonly review: LocalPluginReview;
  readonly busy: boolean;
  readonly isBusy: () => boolean;
  readonly error: SettingsFeedback | undefined;
  readonly initialFocus: RefObject<HTMLButtonElement | null>;
  readonly returnFocus: RefObject<HTMLButtonElement | null>;
  readonly approve: () => Promise<void>;
  readonly cancel: () => Promise<void>;
}): ReactNode {
  const { t, i18n } = useAppTranslation("settings");
  return (
    <SettingsSubdialog busy={busy} isBusy={isBusy} initialFocus={initialFocus} returnFocus={returnFocus} cancel={cancel}>
      <section
        className={settingsStyles["extension-review"]}
        data-ui-extension-review
      >
        <header>
          <div>
            <span className={interactionsStyles["eyebrow"]}>{t("reviewLocalCode")}</span>
            <Title asChild><h3>{review.displayName}</h3></Title>
            <Description asChild><p>{review.pluginId} · {review.version}</p></Description>
          </div>
          <button
            type="button"
            className={sharedStyles["icon-button"]} data-ui-icon-button
            disabled={busy}
            onClick={() => void cancel()}
            aria-label={t("cancelExtensionReview")}
          >
            <X size={16} />
          </button>
        </header>
        <div className={settingsStyles["extension-warning"]}>
          <ShieldAlert size={17} />
          <div>
            <strong>{t("unsignedCode")}</strong>
            <p>{t("extensionWarning")}</p>
          </div>
        </div>
        <dl className={settingsStyles["extension-evidence"]}>
          <div>
            <dt>{t("digest")}</dt>
            <dd title={review.artifactSha256}>{shortDigest(review.artifactSha256)}</dd>
          </div>
          <div><dt>{t("package")}</dt><dd>{t("packageFiles", { size: formatBytes(review.totalBytes, i18n.language), count: review.fileCount })}</dd></div>
          <div><dt>{t("reviewExpires")}</dt><dd>{formatExpiry(review.expiresAt, t)}</dd></div>
        </dl>
        <ReviewList
          label={t("capabilities")}
          values={review.capabilities.map((capability) => capabilityLabel(capability, t))}
          empty={t("noCapabilities")}
        />
        <ReviewList
          label={t("commands")}
          values={review.commands.map((command) => command.title)}
          empty={t("noCommands")}
        />
        <ReviewList
          label={t("dependencies")}
          values={review.dependencies.map((dependency) =>
            `${dependency.name} · ${t(`dependencyDistribution.${dependency.distribution}`)} · ${t(`dependencyLoading.${dependency.loading}`)}`
          )}
          empty={t("noDependencies")}
        />
        {error === undefined ? null : <p className={settingsStyles["settings-error"]} role="alert" data-ui-extension-error>{renderSettingsMessage(t, error)}</p>}
        <footer>
          <button
            ref={initialFocus}
            type="button"
            disabled={busy}
            onClick={() => void cancel()}
          >
            {t("cancel")}
          </button>
          <button
            type="button"
            className={workflowsStyles["primary-action"]}
            disabled={busy}
            onClick={() => void approve()}
            data-ui-extension-approve
          >
            {busy ? t("installing") : t("approveInstall")}
          </button>
        </footer>
      </section>
    </SettingsSubdialog>
  );
}

export function RemoveDialog({
  install,
  busy,
  isBusy,
  error,
  initialFocus,
  returnFocus,
  fallbackFocus,
  confirm,
  cancel,
}: {
  readonly install: PluginInstalledVersionSummary;
  readonly busy: boolean;
  readonly isBusy: () => boolean;
  readonly error: SettingsFeedback | undefined;
  readonly initialFocus: RefObject<HTMLButtonElement | null>;
  readonly returnFocus: RefObject<HTMLButtonElement | null>;
  readonly fallbackFocus: RefObject<HTMLButtonElement | null>;
  readonly confirm: () => Promise<void>;
  readonly cancel: () => void;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  return (
    <SettingsSubdialog busy={busy} isBusy={isBusy} initialFocus={initialFocus} returnFocus={returnFocus} fallbackFocus={fallbackFocus} cancel={cancel}>
      <section
        className={settingsStyles["extension-remove-dialog"]}
        data-ui-extension-remove-dialog
      >
        <Title asChild><h3>{t("removeNameQuestion", { name: install.displayName })}</h3></Title>
        <Description asChild><p>
          {t("removeExtensionDescription")}
        </p></Description>
        {error === undefined ? null : <p className={settingsStyles["settings-error"]} role="alert" data-ui-extension-error>{renderSettingsMessage(t, error)}</p>}
        <footer>
          <button ref={initialFocus} type="button" disabled={busy} onClick={cancel}>
            {t("keepExtension")}
          </button>
          <button
            type="button"
            className={settingsStyles["danger-action"]}
            disabled={busy}
            onClick={() => void confirm()}
            data-ui-extension-remove-confirm
          >
            {t("remove")}
          </button>
        </footer>
      </section>
    </SettingsSubdialog>
  );
}

function ReviewList({
  label,
  values,
  empty,
}: {
  readonly label: string;
  readonly values: readonly string[];
  readonly empty: string;
}): ReactNode {
  return (
    <section className={settingsStyles["extension-review-list"]}>
      <h4>{label}</h4>
      {values.length === 0 ? <p>{empty}</p> : (
        <ul>{values.map((value) => <li key={value}>{value}</li>)}</ul>
      )}
    </section>
  );
}
