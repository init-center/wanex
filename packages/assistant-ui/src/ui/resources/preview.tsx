import { CircleAlert, LoaderCircle, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type {
  Client,
  PreparedResourceDelivery,
} from "../../client/contracts.js";
import { classes } from "../classes.js";
import { useAppTranslation } from "../../i18n/provider.js";

type ResourcePreviewState = "loading" | "ready" | "failed";

export function ResourceImagePreview({
  client,
  resourceId,
  sha256,
  label,
  sessionId,
}: {
  readonly client: Client;
  readonly resourceId: string;
  readonly sha256: string;
  readonly label: string;
  readonly sessionId?: string;
}): ReactNode {
  const { t } = useAppTranslation("common");
  const [delivery, setDelivery] = useState<
    PreparedResourceDelivery | undefined
  >();
  const activeDelivery = useRef<
    PreparedResourceDelivery | undefined
  >(undefined);
  const [state, setState] = useState<ResourcePreviewState>("loading");
  const [attempt, setAttempt] = useState(0);
  const container = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    let active = true;
    let prepared: PreparedResourceDelivery | undefined;
    releaseActiveDelivery(client, activeDelivery);
    setDelivery(undefined);
    setState("loading");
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
      setDelivery(nextDelivery);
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
    >
      {delivery !== undefined ? (
        <img
          key={delivery.url}
          className={classes("resource-preview")}
          src={delivery.url}
          alt={label}
          onLoad={() => {
            if (activeDelivery.current === delivery) setState("ready");
          }}
          onError={() => {
            if (activeDelivery.current !== delivery) return;
            releaseActiveDelivery(client, activeDelivery);
            setDelivery(undefined);
            setState("failed");
          }}
        />
      ) : state === "loading" ? (
        <span
          className={classes("resource-preview-placeholder")}
          role="status"
          aria-label={t("imageLoading", { label })}
        >
          <LoaderCircle size={16} className={classes("is-running")} aria-hidden="true" />
        </span>
      ) : client.prepareResourceDelivery === undefined ? (
        <span
          className={classes("resource-preview-failed")}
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
          className={classes("resource-preview-failed")}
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
