import type { ReactNode } from "react";
import { useAppTranslation } from "../../i18n/provider.js";
import { Check, Copy, ExternalLink, Maximize2 } from "../icons/index.js";
import { useClipboardWriter } from "../shared/clipboard.js";
import { usePopoutCard, type CardProtocol, type PopoutCardTarget } from "./card-context.js";
import { readActiveShellAppearance } from "./sandbox-theme.js";
import styles from "./card-frame.module.css";

export function CardFrame({
  protocol,
  title,
  expanded = false,
  detached = false,
  bleed = false,
  hovered = false,
  loading = false,
  error,
  onRetry,
  onExpand,
  copyText,
  popoutTarget,
  headerExtra,
  children,
}: {
  readonly protocol: CardProtocol;
  readonly title: string;
  readonly subtitle?: string;
  readonly expanded?: boolean;
  readonly detached?: boolean;
  readonly bleed?: boolean;
  readonly hovered?: boolean;
  readonly loading?: boolean;
  readonly error?: string;
  readonly onRetry?: () => void;
  readonly onExpand?: () => void;
  readonly copyText?: string;
  readonly popoutTarget?: PopoutCardTarget;
  readonly headerExtra?: ReactNode;
  readonly children?: ReactNode;
}): ReactNode {
  const { t } = useAppTranslation("resources");
  const { t: commonT } = useAppTranslation("common");
  const clipboard = useClipboardWriter();
  const popout = usePopoutCard();

  const copyLabel =
    clipboard.state === "idle"
      ? t("copyCardSummary")
      : commonT(
          clipboard.state === "pending"
            ? "copying"
            : clipboard.state === "succeeded"
              ? "copied"
              : "copyFailed",
        );

  const hasFloatingActions =
    !detached &&
    Boolean(headerExtra || copyText || (!expanded && onExpand) || (popout && popoutTarget));

  return (
    <section
      className={styles.frame}
      data-ui-card-frame
      data-ui-card-protocol={protocol}
      data-expanded={expanded ? "true" : undefined}
      data-detached={detached ? "true" : undefined}
      data-hovered={hovered ? "true" : undefined}
      aria-label={title}
    >
      {hasFloatingActions ? (
        <div className={styles["floating-actions"]} data-ui-card-floating-actions>
          {headerExtra}
          {copyText ? (
            <button
              type="button"
              className={styles["action-button"]}
              data-ui-card-action="copy"
              aria-label={copyLabel}
              title={copyLabel}
              disabled={clipboard.state === "pending"}
              onClick={() => void clipboard.write(copyText)}
            >
              {clipboard.state === "succeeded" ? <Check size={14} /> : <Copy size={14} />}
            </button>
          ) : null}
          {!expanded && onExpand ? (
            <button
              type="button"
              className={styles["action-button"]}
              data-ui-card-action="expand"
              aria-label={t("expandCard")}
              title={t("expandCard")}
              onClick={onExpand}
            >
              <Maximize2 size={14} />
            </button>
          ) : null}
          {popout && popoutTarget ? (
            <button
              type="button"
              className={styles["action-button"]}
              data-ui-card-action="popout"
              aria-label={t("popoutCard")}
              title={t("popoutCard")}
              onClick={() => {
                const appearance = readActiveShellAppearance();
                void popout.openCardPopout({
                  ...popoutTarget,
                  theme: popoutTarget.theme ?? appearance.theme,
                  palette: popoutTarget.palette ?? appearance.palette,
                });
              }}
            >
              <ExternalLink size={14} />
            </button>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <div role="alert" className={styles.error} data-ui-card-error>
          <span>{error}</span>
          {onRetry ? (
            <button type="button" className={styles.retry} onClick={onRetry}>
              {t("retry")}
            </button>
          ) : null}
        </div>
      ) : loading ? (
        <p role="status" className={styles.status} data-ui-card-loading>
          {t("reading")}
        </p>
      ) : (
        <div
          className={styles.body}
          data-ui-card-body
          data-bleed={bleed ? "true" : undefined}
          data-detached={detached ? "true" : undefined}
        >
          {children}
        </div>
      )}
    </section>
  );
}
