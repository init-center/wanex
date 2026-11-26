import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Snapshot } from "../../application/model.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { ChevronDown, ChevronUp, Pencil, Play, Plus, Trash2, X } from "../icons/index.js";
import { EditorDialog } from "../primitives/editor-dialog.js";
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

type EditableStep = {
  readonly id: string;
  readonly title: string;
  readonly detail: string;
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
  const [failed, setFailed] = useState<"execute" | "reject">();
  const [editorOpen, setEditorOpen] = useState(false);
  const pending = useRef(false);
  const active = useRef(false);
  const [idempotencyKey] = useState(() => requestKey("implement-plan"));
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const planContent = snapshot.conversation.operation?.plan?.content;
  const blocked = disabled || !snapshot.view.conversationCanSubmit;

  async function implement(): Promise<void> {
    if (pending.current || blocked) return;
    pending.current = true;
    setBusy(true);
    setFailed(undefined);
    try {
      const accepted = await dispatch({
        type: "execute-plan-proposal",
        input: { conversation: { sessionId, operationId }, expectedRevision: 1, idempotencyKey },
      });
      if (!active.current) return;
      if (accepted) onImplemented?.();
      else setFailed("execute");
    } catch {
      if (active.current) setFailed("execute");
    } finally {
      pending.current = false;
      if (active.current) setBusy(false);
    }
  }

  async function reject(): Promise<void> {
    if (pending.current || blocked) return;
    pending.current = true;
    setBusy(true);
    setFailed(undefined);
    try {
      const accepted = await dispatch({
        type: "decide-plan-proposal",
        input: {
          conversation: { sessionId, operationId },
          expectedRevision: 1,
          decision: "reject",
          reason: "User rejected plan",
          idempotencyKey: requestKey("reject-plan"),
        },
      });
      if (!active.current) return;
      if (!accepted) setFailed("reject");
    } catch {
      if (active.current) setFailed("reject");
    } finally {
      pending.current = false;
      if (active.current) setBusy(false);
    }
  }

  return <div className={styles["footer"]} data-ui-plan-actions aria-busy={busy}>
    {failed ? <p className={styles["error"]} role="alert">{t(failed === "reject" ? "planRejectionFailed" : "planExecutionFailed")}</p> : null}
    <div className={styles["buttons"]}>
      <button type="button" className={styles["reject"]} data-ui-action="reject-conversation-plan"
        disabled={busy || blocked} onClick={() => void reject()}>
        <X size={14} aria-hidden="true" />{t("rejectPlan")}
      </button>
      {planContent ? <button type="button" className={styles["edit"]} data-ui-action="edit-plan-steps"
        disabled={busy || blocked} onClick={() => { if (!pending.current && !blocked) setEditorOpen(true); }}>
        <Pencil size={13} aria-hidden="true" />{t("editPlanSteps")}
      </button> : null}
      {onEdit ? <button type="button" className={styles["edit"]} data-ui-action="edit-conversation-plan"
        disabled={busy || blocked} onClick={() => { if (!pending.current && !blocked) onEdit(); }}>{t("editPlan")}</button> : null}
      <button type="button" className={styles["implement"]} data-ui-action="implement-conversation-plan"
        disabled={busy || blocked} onClick={() => void implement()}>
        <Play size={14} aria-hidden="true" />{t("implementPlan")}
      </button>
    </div>
    {editorOpen && planContent ? (
      <PlanStepsEditorDialog
        sessionId={sessionId}
        operationId={operationId}
        initialTitle={planContent.title}
        initialSummary={planContent.summary}
        initialSteps={planContent.steps}
        dispatch={dispatch}
        onClose={() => setEditorOpen(false)}
        {...(onImplemented ? { onImplemented } : {})}
      />
    ) : null}
  </div>;
}

function PlanStepsEditorDialog({
  sessionId,
  operationId,
  initialTitle,
  initialSummary,
  initialSteps,
  dispatch,
  onClose,
  onImplemented,
}: {
  readonly sessionId: string;
  readonly operationId: string;
  readonly initialTitle: string;
  readonly initialSummary: string;
  readonly initialSteps: readonly { readonly id: string; readonly title: string; readonly detail?: string }[];
  readonly dispatch: DispatchAction;
  readonly onClose: () => void;
  readonly onImplemented?: () => void;
}): ReactNode {
  const { t } = useAppTranslation("workflows");
  const [title, setTitle] = useState(initialTitle);
  const [summary, setSummary] = useState(initialSummary);
  const [steps, setSteps] = useState<readonly EditableStep[]>(() =>
    initialSteps.length > 0
      ? initialSteps.map((step) => ({ id: step.id, title: step.title, detail: step.detail ?? "" }))
      : [{ id: "step-1", title: "", detail: "" }],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"revise" | "execute">();
  const nextStepCounter = useRef(initialSteps.length + 1);
  const active = useRef(true);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  const normalizedTitle = title.trim();
  const normalizedSteps: readonly { readonly id: string; readonly title: string; readonly detail?: string }[] = steps
    .map((step, index) => ({
      id: step.id.trim() || `step-${index + 1}`,
      title: step.title.trim(),
      ...(step.detail.trim().length > 0 ? { detail: step.detail.trim() } : {}),
    }))
    .filter((step) => step.title.length > 0);
  const canSave = normalizedTitle.length > 0 && normalizedSteps.length > 0 && !busy;

  function updateStep(index: number, patch: Partial<EditableStep>): void {
    setSteps((current) => current.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }

  function moveStep(index: number, delta: -1 | 1): void {
    const target = index + delta;
    if (target < 0 || target >= steps.length) return;
    setSteps((current) => {
      const next = [...current];
      const [moved] = next.splice(index, 1);
      if (moved) next.splice(target, 0, moved);
      return next;
    });
  }

  function removeStep(index: number): void {
    if (steps.length <= 1) return;
    setSteps((current) => current.filter((_, i) => i !== index));
  }

  function addStep(): void {
    const id = `step-${nextStepCounter.current++}`;
    setSteps((current) => [...current, { id, title: "", detail: "" }]);
  }

  async function save(andImplement: boolean): Promise<void> {
    if (!canSave) return;
    setBusy(true);
    setError(undefined);
    try {
      const revised = await dispatch({
        type: "revise-plan-proposal",
        input: {
          conversation: { sessionId, operationId },
          expectedRevision: 1,
          title: normalizedTitle,
          summary: summary.trim() || normalizedTitle,
          steps: normalizedSteps,
          reason: "User edited plan steps",
          idempotencyKey: requestKey("revise-plan"),
        },
      });
      if (!active.current) return;
      if (!revised) {
        setError("revise");
        return;
      }
      if (!andImplement) {
        onClose();
        return;
      }
      const executed = await dispatch({
        type: "execute-plan-proposal",
        input: {
          conversation: { sessionId, operationId },
          expectedRevision: 1,
          idempotencyKey: requestKey("implement-revised-plan"),
        },
      });
      if (!active.current) return;
      if (executed) {
        onImplemented?.();
        onClose();
      } else {
        setError("execute");
      }
    } catch {
      if (active.current) setError(andImplement ? "execute" : "revise");
    } finally {
      if (active.current) setBusy(false);
    }
  }

  return (
    <EditorDialog
      title={t("planStepsEditorTitle")}
      closeLabel={t("cancel")}
      busy={busy}
      onClose={onClose}
    >
      <div className={styles["editor"]} data-ui-plan-steps-editor aria-busy={busy}>
        {error ? (
          <p className={styles["error"]} role="alert">
            {t(error === "execute" ? "planExecutionFailed" : "planRevisionFailed")}
          </p>
        ) : null}
        <label className={styles["field"]}>
          <span>{t("planTitleLabel")}</span>
          <input
            type="text"
            name="plan-title"
            data-ui-plan-title-input
            value={title}
            disabled={busy}
            maxLength={500}
            onChange={(event) => setTitle(event.currentTarget.value)}
          />
        </label>
        <label className={styles["field"]}>
          <span>{t("planSummaryLabel")}</span>
          <textarea
            name="plan-summary"
            data-ui-plan-summary-input
            rows={2}
            value={summary}
            disabled={busy}
            maxLength={20000}
            onChange={(event) => setSummary(event.currentTarget.value)}
          />
        </label>
        <div className={styles["steps-section"]}>
          <div className={styles["steps-header"]}>
            <span>{t("planStepsLabel")}</span>
            <button
              type="button"
              className={styles["add-step"]}
              data-ui-action="add-plan-step"
              disabled={busy || steps.length >= 50}
              onClick={addStep}
            >
              <Plus size={14} aria-hidden="true" />
              <span>{t("addPlanStep")}</span>
            </button>
          </div>
          <ol className={styles["step-list"]}>
            {steps.map((step, index) => (
              <li key={step.id} className={styles["step-item"]} data-ui-editor-step={index}>
                <span className={styles["step-index"]} aria-hidden="true">{index + 1}</span>
                <div className={styles["step-inputs"]}>
                  <input
                    type="text"
                    value={step.title}
                    disabled={busy}
                    placeholder={t("planStepTitlePlaceholder")}
                    aria-label={`${t("planStepTitlePlaceholder")} ${index + 1}`}
                    data-ui-plan-step-title
                    maxLength={500}
                    onChange={(event) => updateStep(index, { title: event.currentTarget.value })}
                  />
                  <textarea
                    rows={1}
                    value={step.detail}
                    disabled={busy}
                    placeholder={t("planStepDetailPlaceholder")}
                    aria-label={`${t("planStepDetailPlaceholder")} ${index + 1}`}
                    data-ui-plan-step-detail
                    maxLength={4000}
                    onChange={(event) => updateStep(index, { detail: event.currentTarget.value })}
                  />
                </div>
                <div className={styles["step-controls"]}>
                  <button
                    type="button"
                    disabled={busy || index === 0}
                    aria-label={t("moveStepUp")}
                    title={t("moveStepUp")}
                    data-ui-plan-step-move="up"
                    onClick={() => moveStep(index, -1)}
                  >
                    <ChevronUp size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    disabled={busy || index === steps.length - 1}
                    aria-label={t("moveStepDown")}
                    title={t("moveStepDown")}
                    data-ui-plan-step-move="down"
                    onClick={() => moveStep(index, 1)}
                  >
                    <ChevronDown size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className={styles["step-remove"]}
                    disabled={busy || steps.length <= 1}
                    aria-label={t("removeStep")}
                    title={t("removeStep")}
                    data-ui-plan-step-remove
                    onClick={() => removeStep(index)}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ol>
        </div>
        <footer className={styles["editor-actions"]}>
          <button type="button" className={styles["edit"]} disabled={busy} onClick={onClose}>
            {t("cancel")}
          </button>
          <button
            type="button"
            className={styles["secondary"]}
            data-ui-action="save-plan-steps"
            disabled={!canSave}
            onClick={() => void save(false)}
          >
            {t("savePlanSteps")}
          </button>
          <button
            type="button"
            className={styles["implement"]}
            data-ui-action="save-and-implement-plan"
            disabled={!canSave}
            onClick={() => void save(true)}
          >
            <Play size={14} aria-hidden="true" />
            {t("saveAndImplementPlan")}
          </button>
        </footer>
      </div>
    </EditorDialog>
  );
}
