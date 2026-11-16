import styles from "./extensions.module.css";
import sharedStyles from "../shared/styles.module.css";
import dialogStyles from "../primitives/styles.module.css";
import { renderSettingsMessage, type SettingsFeedback } from "./messages.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { cx } from "../cx.js";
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
        className={cx(dialogStyles.dialog, styles.review)}
        data-ui-extension-review
      >
        <header className={dialogStyles.dialogHeader}>
          <div>
            <Title className={dialogStyles.dialogTitle} render={<h3>{review.displayName}</h3>} />
            <Description render={<p>{review.pluginId} · {review.version}</p>} />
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
        <div className={dialogStyles.dialogBody}>
        <div className={styles.warning}>
          <ShieldAlert size={17} />
          <div>
            <strong>{t("unsignedCode")}</strong>
            <p>{t("extensionWarning")}</p>
          </div>
        </div>
        <dl className={styles.evidence}>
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
        </div>
        {error === undefined ? null : <p className={dialogStyles.dialogError} role="alert" data-ui-extension-error>{renderSettingsMessage(t, error)}</p>}
        <footer className={dialogStyles.dialogActions}>
          <button
            ref={initialFocus}
            className={dialogStyles.button}
            data-variant="quiet"
            type="button"
            disabled={busy}
            onClick={() => void cancel()}
          >
            {t("cancel")}
          </button>
          <button
            type="button"
            className={dialogStyles.button}
            data-variant="primary"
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
        className={dialogStyles.dialog}
        data-ui-extension-remove-dialog
      >
        <header className={dialogStyles.dialogHeader}>
          <Title className={dialogStyles.dialogTitle} render={<h3>{t("removeNameQuestion", { name: install.displayName })}</h3>} />
        </header>
        <div className={dialogStyles.dialogBody}>
        <Description className={dialogStyles.dialogDescription} render={<p>
          {t("removeExtensionDescription")}
        </p>} />
        </div>
        {error === undefined ? null : <p className={dialogStyles.dialogError} role="alert" data-ui-extension-error>{renderSettingsMessage(t, error)}</p>}
        <footer className={dialogStyles.dialogActions}>
          <button ref={initialFocus} className={dialogStyles.button} data-variant="quiet" type="button" disabled={busy} onClick={cancel}>
            {t("keepExtension")}
          </button>
          <button
            type="button"
            className={dialogStyles.button}
            data-variant="danger"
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
    <section className={styles.reviewList}>
      <h4>{label}</h4>
      {values.length === 0 ? <p>{empty}</p> : (
        <ul>{values.map((value) => <li key={value}>{value}</li>)}</ul>
      )}
    </section>
  );
}
