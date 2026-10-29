import resourcesStyles from "./styles.module.css";
import { CircleAlert, Download, LoaderCircle, Maximize2, RotateCcw, X } from "../icons/index.js";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type {
  Client,
  PreparedResourceDelivery,
} from "../../client/contracts.js";
import { cx } from "../cx.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { useImageDownload } from "./use-image-download.js";

type ResourcePreviewState = "loading" | "ready" | "failed";

export function ResourceImagePreview({
  client,
  resourceId,
  sha256,
  label,
  sessionId,
  compact = false,
}: {
  readonly client: Client;
  readonly resourceId: string;
  readonly sha256: string;
  readonly label: string;
  readonly sessionId?: string;
  readonly compact?: boolean;
}): ReactNode {
  const { t } = useAppTranslation("common");
  const { t: resourceT } = useAppTranslation("resources");
  const [preview, setPreview] = useState<{ readonly client: Client; readonly delivery: PreparedResourceDelivery; readonly sessionId: string | undefined; readonly resourceId: string; readonly sha256: string }>();
  const delivery = preview?.client === client && preview.sessionId === sessionId && preview.resourceId === resourceId && preview.sha256 === sha256
    ? preview.delivery : undefined;
  const activeDelivery = useRef<
    PreparedResourceDelivery | undefined
  >(undefined);
  const [state, setState] = useState<ResourcePreviewState>("loading");
  const [attempt, setAttempt] = useState(0);
  const container = useRef<HTMLSpanElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [dimensions, setDimensions] = useState<{ width: number; height: number }>();
  const download = useImageDownload(client, resourceId, sha256, sessionId);
  useEffect(() => {
    if (open) dialog.current?.showModal();
    else if (dialog.current?.open) { dialog.current.close(); trigger.current?.focus(); }
  }, [open]);

  useEffect(() => {
    let active = true;
    let prepared: PreparedResourceDelivery | undefined;
    releaseActiveDelivery(client, activeDelivery);
    setPreview(undefined);
    setState("loading");
    setDimensions(undefined); setOpen(false);
    if (client.prepareResourceDelivery === undefined) {
      setState("failed");
      return () => {
        active = false;
      };
    }
    void client.prepareResourceDelivery({
      resourceId,
      sha256,
      purpose: "preview",
      ...(sessionId === undefined ? {} : { sessionId }),
    }).then((nextDelivery) => {
      prepared = nextDelivery;
      if (!active) {
        releaseDelivery(client, nextDelivery);
        return;
      }
      activeDelivery.current = nextDelivery;
      setPreview({ client, delivery: nextDelivery, sessionId, resourceId, sha256 });
    }).catch(() => {
      if (active) setState("failed");
    });
    return () => {
      active = false;
      if (prepared !== undefined && activeDelivery.current === prepared) {
        releaseActiveDelivery(client, activeDelivery);
      }
    };
  }, [attempt, client, resourceId, sessionId, sha256]);

  return (
    <span
      ref={container}
      tabIndex={-1}
      data-ui-resource-preview={resourceId}
      data-ui-preview-state={state}
      className={cx(resourcesStyles["image-shell"], compact && resourcesStyles["is-compact"])}
    >
      {delivery !== undefined ? (
        <img
          key={delivery.url}
          className={resourcesStyles["resource-preview"]} data-ui-preview-image
          src={delivery.url}
          alt={label}
          onLoad={event => {
            if (activeDelivery.current === delivery) {
              setState("ready"); setDimensions({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight });
            }
          }}
          onError={() => {
            if (activeDelivery.current !== delivery) return;
            releaseActiveDelivery(client, activeDelivery);
            setPreview(undefined);
            setState("failed"); setOpen(false);
          }}
          onClick={compact ? undefined : () => { if (state === "ready") setOpen(true); }}
        />
      ) : state === "loading" ? (
        <span
          className={resourcesStyles["resource-preview-placeholder"]}
          role="status"
          aria-label={t("imageLoading", { label })}
        >
          <LoaderCircle size={16} className={resourcesStyles["is-running"]} aria-hidden="true" />
        </span>
      ) : client.prepareResourceDelivery === undefined ? (
        <span
          className={resourcesStyles["resource-preview-failed"]} data-ui-preview-unavailable
          role="status"
          aria-label={t("imageUnavailableLabel", { label })}
          title={t("imageUnavailableTitle")}
        >
          <CircleAlert size={15} aria-hidden="true" />
          <span>{t("imageUnavailable")}</span>
        </span>
      ) : (
        <button
          type="button"
          className={resourcesStyles["resource-preview-failed"]} data-ui-preview-unavailable
          data-ui-resource-preview-retry={resourceId}
          onClick={(event) => {
            if (document.activeElement === event.currentTarget) container.current?.focus();
            setAttempt((current) => current + 1);
          }}
          aria-label={t("imageRetry", { label })}
          title={t("imageRetryTitle", { label })}
        >
          <CircleAlert size={15} aria-hidden="true" />
          <span>{t("imageUnavailable")}</span>
          <RotateCcw size={13} aria-hidden="true" />
        </button>
      )}
      {!compact && <span className={resourcesStyles["image-caption"]}>
        <span><span>{label}</span>{dimensions !== undefined && <small data-ui-image-dimensions>{dimensions.width} × {dimensions.height}</small>}</span>
        {state === "ready" && <span className={resourcesStyles["image-actions"]}>
          <button ref={trigger} type="button" data-ui-image-enlarge title={resourceT("enlarge", { label })} aria-label={resourceT("enlarge", { label })} onClick={() => setOpen(true)}><Maximize2 size={16} /></button>
          <button type="button" data-ui-image-save title={resourceT(download.busy ? "saving" : "save")} aria-label={resourceT(download.busy ? "saving" : "save")} disabled={download.busy} onClick={() => void download.save()}>{download.busy ? <LoaderCircle size={16} className={resourcesStyles["is-running"]} /> : <Download size={16} />}</button>
        </span>}
      </span>}
      {download.failed && <span className={resourcesStyles["image-save-error"]} role="alert">{resourceT("saveFailed")}</span>}
      {!compact && state === "ready" && delivery !== undefined && <dialog ref={dialog} className={resourcesStyles["image-viewer"]} aria-label={label} onCancel={() => setOpen(false)} onClose={() => setOpen(false)} onClick={event => { if (event.target === event.currentTarget) setOpen(false); }}>
        <header><span>{label}{dimensions === undefined ? "" : ` · ${dimensions.width} × ${dimensions.height}`}</span><span className={resourcesStyles["image-actions"]}>
          <button type="button" title={resourceT(download.busy ? "saving" : "save")} aria-label={resourceT(download.busy ? "saving" : "save")} disabled={download.busy} onClick={() => void download.save()}><Download size={16} /></button>
          <button type="button" title={resourceT("close")} aria-label={resourceT("close")} onClick={() => setOpen(false)}><X size={18} /></button>
        </span></header>
        {open && delivery !== undefined && <div><img src={delivery.url} alt={label} /></div>}
        {download.failed && <p className={resourcesStyles["image-save-error"]} role="alert">{resourceT("saveFailed")}</p>}
      </dialog>}
    </span>
  );
}

function releaseDelivery(
  client: Client,
  delivery: PreparedResourceDelivery,
): void {
  void client.releaseResourceDelivery?.(delivery).catch(() => undefined);
}

function releaseActiveDelivery(
  client: Client,
  active: { current: PreparedResourceDelivery | undefined },
): void {
  const delivery = active.current;
  active.current = undefined;
  if (delivery !== undefined) releaseDelivery(client, delivery);
}
