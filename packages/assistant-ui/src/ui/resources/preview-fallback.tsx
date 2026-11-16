import type { ReactNode } from "react";
import type { Client } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { CircleAlert, LoaderCircle, RotateCcw } from "../icons/index.js";
import styles from "./styles.module.css";

export function ImagePreviewFallback({ client, resourceId, label, state, retry }: {
  readonly client: Client; readonly resourceId: string; readonly label: string;
  readonly state: "loading" | "ready" | "failed"; readonly retry: () => void;
}): ReactNode {
  const { t } = useAppTranslation("common");
  if (state === "loading") return <span className={styles["resource-preview-placeholder"]} role="status" aria-label={t("imageLoading", { label })}><LoaderCircle size={16} className={styles["is-running"]} aria-hidden="true"/></span>;
  if (!client.prepareResourceDelivery) return <span className={styles["resource-preview-failed"]} data-ui-preview-unavailable role="status" aria-label={t("imageUnavailableLabel", { label })} title={t("imageUnavailableTitle")}><CircleAlert size={15} aria-hidden="true"/><span>{label} · {t("imageUnavailable")}</span></span>;
  return <button type="button" className={styles["resource-preview-failed"]} data-ui-preview-unavailable data-ui-resource-preview-retry={resourceId} onClick={retry} aria-label={t("imageRetry", { label })} title={t("imageRetryTitle", { label })}><CircleAlert size={15} aria-hidden="true"/><span>{label} · {t("imageUnavailable")}</span><RotateCcw size={13} aria-hidden="true"/></button>;
}
