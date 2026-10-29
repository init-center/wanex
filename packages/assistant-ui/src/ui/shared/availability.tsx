import sharedStyles from "./styles.module.css";
import workflowsStyles from "../workflows/styles.module.css";
import shellStyles from "../shell/styles.module.css";
import { useAppTranslation } from "../../i18n/provider.js";
import { CircleAlert, LoaderCircle, RotateCcw } from "../icons/index.js";
import type { ReactNode } from "react";

export function InitialLoading(): ReactNode {
  const { t } = useAppTranslation("controls");
  return (
    <main
      className={sharedStyles["loading"]}
      aria-busy="true"
      aria-label={t("loadingConversation")}
      data-ui-availability-state="loading"
    >
      <LoaderCircle size={17} aria-hidden="true" />
      <span role="status">{t("loadingConversation")}</span>
    </main>
  );
}

export function InitialUnavailable({
  message,
  retrying,
  retry,
}: {
  readonly message: string;
  readonly retrying: boolean;
  readonly retry: () => void;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  return (
    <main
      className={sharedStyles["unavailable"]}
      role="alert"
      aria-busy={retrying}
      data-ui-availability-state="unavailable"
    >
      <div className={sharedStyles["unavailable-content"]}>
        <CircleAlert size={22} aria-hidden="true" />
        <h1>{t("conversationUnavailable")}</h1>
        <p>{message}</p>
        <button
          type="button"
          className={workflowsStyles["primary-action"]}
          disabled={retrying}
          onClick={retry}
        >
          {retrying
            ? <LoaderCircle size={14} aria-hidden="true" />
            : <RotateCcw size={14} aria-hidden="true" />}
          {t(retrying ? "tryingAgain" : "tryAgain")}
        </button>
      </div>
    </main>
  );
}

export function AvailabilityNotice({
  message,
  retrying,
  retry,
}: {
  readonly message: string;
  readonly retrying: boolean;
  readonly retry: () => void;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  return (
    <div
      className={shellStyles["availability-notice"]}
      role="alert"
      aria-busy={retrying}
      data-ui-availability-state="degraded"
    >
      <span className={shellStyles["availability-icon"]} aria-hidden="true">
        <CircleAlert size={15} />
      </span>
      <span className={shellStyles["availability-copy"]}>
        <strong>{t("refreshFailed")}</strong>
        <span>{message}</span>
      </span>
      <button type="button" disabled={retrying} onClick={retry}>
        {retrying
          ? <LoaderCircle size={13} aria-hidden="true" />
          : <RotateCcw size={13} aria-hidden="true" />}
        {t(retrying ? "retrying" : "retry")}
      </button>
    </div>
  );
}
