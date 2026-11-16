import { useListLayoutMotion } from "../primitives/use-list-layout-motion.js";
import { SettingsHeading } from "./heading.js";
import settingsStyles from "./styles.module.css";
import sharedStyles from "../shared/styles.module.css";
import styles from "./extensions.module.css";
import buttons from "../primitives/styles.module.css";
import { settingsMessage, renderSettingsMessage, type SettingsFeedback } from "./messages.js";
import { useAppTranslation } from "../../i18n/provider.js";
import {
  Download,
  RefreshCw,
  ShieldAlert,
} from "../icons/index.js";
import {
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  LocalPluginReview,
  PluginInstalledVersionSummary,
  PluginManagementMutationResult,
} from "@wanex/assistant/plugin-management";
import type {
  ActionResult,
  PluginSettingsViewModel,
} from "../../application/model.js";
import type { DispatchActionResult } from "../shared/action.js";
import { ReviewDialog, RemoveDialog } from "./extension-dialogs.js";
import { ExtensionRow } from "./extension-row.js";
import { useSettingsOperation } from "./use-operation.js";

export function ExtensionsSection({
  plugins,
  dispatch,
}: {
  readonly plugins: PluginSettingsViewModel;
  readonly dispatch: DispatchActionResult;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  const listMotion = useListLayoutMotion("extensions");
  const [review, setReview] = useState<LocalPluginReview>();
  const [removeTarget, setRemoveTarget] = useState<PluginInstalledVersionSummary>();
  const [error, setError] = useState<SettingsFeedback>();
  const [status, setStatus] = useState<SettingsFeedback>();
  const addButton = useRef<HTMLButtonElement | null>(null);
  const reviewFocus = useRef<HTMLButtonElement | null>(null);
  const removeTrigger = useRef<HTMLButtonElement | null>(null);
  const removeFocus = useRef<HTMLButtonElement | null>(null);

  const { busy, isBusy, run } = useSettingsOperation(clearFeedback, setError);

  if (plugins.state === "unavailable") return null;

  async function requestReview(): Promise<void> {
    await run(() => dispatch({ type: "request-local-plugin-review" }), (result) => {
      const value = pluginOutput(result, "request-local-plugin-review");
      if (value?.kind === "plugin.management.review-ready") {
        setReview(value.review);
        return;
      }
      if (value?.kind === "plugin.management.review-cancelled") {
        setStatus(settingsMessage("noExtensionSelected"));
        addButton.current?.focus();
        return;
      }
      setError(resultMessage(result, value, settingsMessage("extensionReviewFailed")));
    });
  }

  async function retryRead(): Promise<void> {
    await run(() => dispatch({ type: "read-plugin-management" }), (result) => {
      const value = pluginOutput(result, "read-plugin-management");
      if (result?.ok === true && value !== undefined) {
        setStatus(settingsMessage("extensionsRefreshed"));
        return;
      }
      setError(resultMessage(result, value, settingsMessage("extensionsRefreshFailed")));
    });
  }

  async function approveReview(): Promise<void> {
    if (review === undefined) return;
    await run(() => dispatch({
      type: "approve-local-plugin-review",
      input: {
        reviewId: review.reviewId,
        reason: "Approved after local extension review",
      },
    }), (result) => {
      const value = pluginOutput(result, "approve-local-plugin-review");
      if (applied(value)) {
        closeReview();
        setStatus(value.kind === "plugin.management.attention-required"
          ? settingsMessage("installedAttention")
          : settingsMessage("extensionInstalled"));
        if (value.kind === "plugin.management.attention-required") {
          setError(value.diagnostic.message);
        }
        return;
      }
      setError(resultMessage(result, value, settingsMessage("extensionInstallFailed")));
      if (value?.kind === "plugin.management.rejected" &&
        (value.reason === "review_expired" ||
          value.reason === "review_stale" ||
          value.reason === "review_not_found")) {
        closeReview();
      }
    });
  }

  async function cancelReview(): Promise<void> {
    if (review === undefined) return;
    await run(() => dispatch({
      type: "cancel-local-plugin-review",
      input: { reviewId: review.reviewId },
    }), (result) => {
      const value = pluginOutput(result, "cancel-local-plugin-review");
      if (value?.kind === "plugin.management.review-cancelled") {
        closeReview();
        setStatus(settingsMessage("reviewCancelled"));
        return;
      }
      setError(resultMessage(result, value, settingsMessage("reviewCancelFailed")));
    });
  }

  async function setState(
    install: PluginInstalledVersionSummary,
    state: "installed" | "disabled" | "removed",
  ): Promise<void> {
    if (install.state === "removed") return;
    await run(() => dispatch({
      type: "set-plugin-install-state",
      input: {
        pluginId: install.pluginId,
        version: install.version,
        expectedState: install.state,
        state,
      },
    }), (result) => {
      const value = pluginOutput(result, "set-plugin-install-state");
      if (applied(value)) {
        if (state === "removed") removeTrigger.current = null;
        setRemoveTarget(undefined);
        setStatus(state === "installed"
          ? settingsMessage("extensionEnabled")
          : state === "disabled"
            ? settingsMessage("extensionDisabled")
            : settingsMessage("extensionRemoved"));
        if (value.kind === "plugin.management.attention-required") {
          setError(value.diagnostic.message);
        }
        return;
      }
      setError(resultMessage(result, value, settingsMessage("extensionStateFailed")));
    });
  }

  async function retryRefresh(): Promise<void> {
    await run(() => dispatch({ type: "retry-plugin-refresh" }), (result) => {
      const value = pluginOutput(result, "retry-plugin-refresh");
      if (value?.kind === "plugin.management.applied") {
        setStatus(settingsMessage("catalogRefreshed"));
        return;
      }
      if (value?.kind === "plugin.management.attention-required") {
        setError(value.diagnostic.message);
        return;
      }
      setError(resultMessage(result, value, settingsMessage("catalogRefreshFailed")));
    });
  }

  function beginRemove(
    install: PluginInstalledVersionSummary,
    trigger: HTMLButtonElement,
  ): void {
    if (isBusy()) return;
    removeTrigger.current = trigger;
    setRemoveTarget(install);
    clearFeedback();
  }

  function cancelRemove(): void {
    if (isBusy()) return;
    setRemoveTarget(undefined);
  }

  function closeReview(): void {
    setReview(undefined);
  }

  function clearFeedback(): void {
    setError(undefined);
    setStatus(undefined);
  }

  const installed = plugins.installs.filter(install => install.state !== "removed");

  return (
    <section
      className={styles.section}
      data-ui-extension-settings
    >
      <SettingsHeading title={t("extensions")} description={t("extensionsHint")}>
        {plugins.state === "failed" ? (
          <button
            type="button"
            className={buttons.button} data-variant="primary"
            disabled={busy}
            onClick={() => void retryRead()}
            data-ui-extension-read-retry
          >
            <RefreshCw size={14} />
            {t("retry")}
          </button>
        ) : (
          <button
            ref={addButton}
            type="button"
            className={buttons.button} data-variant="primary"
            disabled={busy}
            onClick={() => void requestReview()}
            data-ui-extension-add
          >
            <Download size={16} />
            {t("addExtension")}
          </button>
        )}
      </SettingsHeading>

      {plugins.state === "failed" ? (
        <div className={styles.attention} role="alert">
          <ShieldAlert size={15} />
          <span>{plugins.message ?? t("extensionsLoadFailed")}</span>
        </div>
      ) : installed.length === 0 ? (
        <p className={styles.empty} data-ui-extension-empty>
          {t("extensionsEmpty")}
        </p>
      ) : (
        <ul ref={listMotion} className={styles.list} data-ui-extension-list aria-label={t("installedExtensions")}>
          {installed.map((install) => (
            <ExtensionRow
              key={`${install.pluginId}@${install.version}`}
              install={install}
              busy={busy}
              setState={setState}
              retry={retryRefresh}
              beginRemove={beginRemove}
            />
          ))}
        </ul>
      )}

      {error === undefined || review !== undefined || removeTarget !== undefined || installed.some(install => install.diagnostic?.message === error) ? null : (
        <p className={settingsStyles["settings-error"]} role="alert" data-ui-extension-error>
          {renderSettingsMessage(t, error)}
        </p>
      )}
      <p className={sharedStyles["sr-only"]} role="status" data-ui-extension-status>
        {status === undefined ? null : renderSettingsMessage(t, status)}
      </p>

      {review === undefined ? null : (
        <ReviewDialog
          review={review}
          busy={busy}
          isBusy={isBusy}
          error={error}
          initialFocus={reviewFocus}
          returnFocus={addButton}
          approve={approveReview}
          cancel={cancelReview}
        />
      )}
      {removeTarget === undefined ? null : (
        <RemoveDialog
          install={removeTarget}
          busy={busy}
          isBusy={isBusy}
          error={error}
          initialFocus={removeFocus}
          returnFocus={removeTrigger}
          fallbackFocus={addButton}
          confirm={() => setState(removeTarget, "removed")}
          cancel={cancelRemove}
        />
      )}
    </section>
  );
}

function pluginOutput(
  result: ActionResult | undefined,
  action: Extract<NonNullable<ActionResult["output"]>, { readonly kind: "web.plugin-management-action" }>["action"],
): Extract<NonNullable<ActionResult["output"]>, { readonly kind: "web.plugin-management-action" }>["result"] | undefined {
  return result?.output?.kind === "web.plugin-management-action" &&
    result.output.action === action
    ? result.output.result
    : undefined;
}

function applied(
  value: NonNullable<ActionResult["output"]>["result"] | undefined,
): value is PluginManagementMutationResult & {
  readonly kind:
  | "plugin.management.applied"
  | "plugin.management.attention-required";
} {
  return value?.kind === "plugin.management.applied" ||
    value?.kind === "plugin.management.attention-required";
}

function resultMessage(
  result: ActionResult | undefined,
  value: NonNullable<ActionResult["output"]>["result"] | undefined,
  fallback: SettingsFeedback,
): SettingsFeedback {
  if (value?.kind === "plugin.management.rejected") return settingsMessage(`pluginRejected.${value.reason}`);
  return result?.ok === false ? result.message : fallback;
}
