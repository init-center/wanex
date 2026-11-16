import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Snapshot } from "../../application/model.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { Play } from "../icons/index.js";
import type { DispatchAction } from "../shared/action.js";
import { requestKey } from "../shared/request-key.js";
import styles from "./plan-actions.module.css";

type PlanActionsProps = {
  readonly snapshot: Snapshot;
  readonly dispatch: DispatchAction;
  readonly disabled?: boolean;
  readonly onEdit?: () => void;
  readonly onImplemented?: () => void;
};

export function ImplementPlan(props: PlanActionsProps): ReactNode {
  const { sessionId, operationId, operation } = props.snapshot.conversation;
  if (!operation?.plan?.ready || !sessionId || !operationId) return null;
  return <PlanActions key={JSON.stringify([sessionId, operationId])} {...props} sessionId={sessionId} operationId={operationId} />;
}

function PlanActions({ snapshot, dispatch, disabled = false, onEdit, onImplemented, sessionId, operationId }: PlanActionsProps & {
  readonly sessionId: string;
  readonly operationId: string;
}): ReactNode {
  const { t } = useAppTranslation("workflows");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);
  const active = useRef(false);
  const [idempotencyKey] = useState(() => requestKey("implement-plan"));
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const blocked = disabled || !snapshot.view.conversationCanSubmit;
  async function implement(): Promise<void> {
    if (pending.current || blocked) return;
    pending.current = true;
    setBusy(true);
    setFailed(false);
    try {
      const accepted = await dispatch({
        type: "execute-plan-proposal",
        input: { conversation: { sessionId, operationId }, expectedRevision: 1, idempotencyKey },
      });
      if (!active.current) return;
      if (accepted) onImplemented?.();
      else setFailed(true);
    } catch {
      if (active.current) setFailed(true);
    } finally {
      pending.current = false;
      if (active.current) setBusy(false);
    }
  }
  return <div className={styles["footer"]} data-ui-plan-actions aria-busy={busy}>
    {failed ? <p className={styles["error"]} role="alert">{t("planExecutionFailed")}</p> : null}
    <div className={styles["buttons"]}>
      {onEdit ? <button type="button" className={styles["edit"]} data-ui-action="edit-conversation-plan"
        disabled={busy || blocked} onClick={() => { if (!pending.current && !blocked) onEdit(); }}>{t("editPlan")}</button> : null}
      <button type="button" className={styles["implement"]} data-ui-action="implement-conversation-plan"
        disabled={busy || blocked} onClick={() => void implement()}>
        <Play size={14} aria-hidden="true" />{t("implementPlan")}
      </button>
    </div>
  </div>;
}
