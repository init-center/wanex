import { Disclosure, DisclosureTrigger } from "../primitives/disclosure.js";
import approvalStyles from "./approval.module.css";
import dockStyles from "../composer/dock-card.module.css";
import { MoonMark } from "../primitives/moon.js";
import { cx } from "../cx.js";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type {
  ConversationApprovalDecision,
  ConversationApprovalItem,
  ConversationApprovalRememberRule,
} from "@wanex/assistant";
import type { Snapshot } from "../../application/model.js";
import type { DispatchAction } from "../shared/action.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { hasActiveBlockingLayer } from "../shared/active-layer.js";
import { activityMessage, activityValue } from "../../i18n/activity-message.js";

function isDirectoryApproval(item: ConversationApprovalItem): boolean {
  return (
    item.tool.name === "workspace_request_access" &&
    item.presentation.details.some(
      (detail) => detail.label === "Scope" && (detail.value === "turn" || detail.value === "session"),
    )
  );
}

function rememberRuleForItem(item: ConversationApprovalItem): ConversationApprovalRememberRule | undefined {
  if (isDirectoryApproval(item) || !item.availableDecisions.includes("approve_once")) return undefined;
  return item.tool.name === "workspace_exec" ? "session_command_prefix" : "session_tool";
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  return (
    target.closest(
      'input, textarea, select, [contenteditable="true"], [data-ui-terminal], [role="menu"], [role="listbox"]',
    ) !== null
  );
}

export function ApprovalPanel({
  snapshot,
  dispatch,
  docked = false,
}: {
  readonly snapshot: Snapshot;
  readonly dispatch: DispatchAction;
  readonly docked?: boolean;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const items = snapshot.conversation.operation?.approvals?.items ?? [];
  const batchAllowable = items.filter((item) => item.availableDecisions.includes("approve_once"));
  const batchDeniable = items.filter((item) => item.availableDecisions.includes("deny"));
  const [batchAction, setBatchAction] = useState<"approve_once" | "deny" | undefined>(undefined);
  const [hotkeyBusy, setHotkeyBusy] = useState(false);
  const [batchFailed, setBatchFailed] = useState(false);
  const batchBusy = batchAction !== undefined;
  const panelBusy = batchBusy || hotkeyBusy;
  const batchSubmitting = useRef(false);
  const hotkeySubmitting = useRef(false);
  const active = useRef(true);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  async function resolveBatch(decision: "approve_once" | "deny"): Promise<void> {
    const targets = decision === "approve_once" ? batchAllowable : batchDeniable;
    if (batchSubmitting.current || hotkeySubmitting.current || targets.length < 2) return;
    batchSubmitting.current = true;
    setBatchAction(decision);
    setBatchFailed(false);
    const sessionId = snapshot.conversation.sessionId;
    let allSucceeded = true;
    try {
      for (const item of targets) {
        if (!active.current) return;
        const directory = isDirectoryApproval(item);
        const accepted = await dispatch({
          type: "resolve-conversation-approval",
          input: {
            ...(sessionId === undefined ? {} : { sessionId }),
            approvalId: item.approvalId,
            expectedApprovalRevision: item.approvalRevision,
            decision,
            ...(decision === "approve_once" && directory ? { workspaceScope: "turn" as const } : {}),
            reason:
              decision === "approve_once"
                ? "User allowed this request once"
                : "User denied this request",
          },
        });
        if (!accepted) {
          allSucceeded = false;
          break;
        }
      }
    } catch {
      allSucceeded = false;
    }
    batchSubmitting.current = false;
    if (!active.current) return;
    setBatchAction(undefined);
    if (!allSucceeded) setBatchFailed(true);
  }

  async function resolvePrimaryByHotkey(
    input: Extract<Parameters<DispatchAction>[0], { readonly type: "resolve-conversation-approval" }>["input"],
  ): Promise<void> {
    if (batchSubmitting.current || hotkeySubmitting.current) return;
    hotkeySubmitting.current = true;
    setHotkeyBusy(true);
    setBatchFailed(false);
    let accepted = false;
    try {
      accepted = await dispatch({ type: "resolve-conversation-approval", input });
    } catch {
      accepted = false;
    }
    hotkeySubmitting.current = false;
    if (!active.current) return;
    setHotkeyBusy(false);
    if (!accepted) setBatchFailed(true);
  }

  const shortcutState = useRef({
    items,
    batchAllowable,
    panelBusy,
    sessionId: snapshot.conversation.sessionId,
    resolveBatch,
    resolvePrimaryByHotkey,
  });
  shortcutState.current = {
    items,
    batchAllowable,
    panelBusy,
    sessionId: snapshot.conversation.sessionId,
    resolveBatch,
    resolvePrimaryByHotkey,
  };

  useEffect(() => {
    if (items.length === 0) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const current = shortcutState.current;
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey ||
        current.panelBusy ||
        current.items.length === 0 ||
        isEditableTarget(event.target) ||
        hasActiveBlockingLayer(document)
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key !== "y" && key !== "n" && key !== "a") return;
      const first = current.items[0]!;
      const directory = isDirectoryApproval(first);
      if (key === "a") {
        if (current.batchAllowable.length >= 2) {
          event.preventDefault();
          void current.resolveBatch("approve_once");
          return;
        }
        if (first.availableDecisions.includes("approve_once")) {
          const rule = rememberRuleForItem(first);
          if (directory || rule !== undefined) {
            event.preventDefault();
            void current.resolvePrimaryByHotkey({
              ...(current.sessionId === undefined ? {} : { sessionId: current.sessionId }),
              approvalId: first.approvalId,
              expectedApprovalRevision: first.approvalRevision,
              decision: "approve_once",
              ...(directory ? { workspaceScope: "session" as const } : {}),
              ...(rule !== undefined ? { rememberRule: rule } : {}),
              reason: directory
                ? "User allowed this directory for this conversation"
                : "User allowed this rule for this conversation",
            });
          }
        }
        return;
      }
      const decision: ConversationApprovalDecision = key === "y" ? "approve_once" : "deny";
      if (!first.availableDecisions.includes(decision)) return;
      event.preventDefault();
      void current.resolvePrimaryByHotkey({
        ...(current.sessionId === undefined ? {} : { sessionId: current.sessionId }),
        approvalId: first.approvalId,
        expectedApprovalRevision: first.approvalRevision,
        decision,
        ...(directory && decision === "approve_once" ? { workspaceScope: "turn" as const } : {}),
        reason:
          decision === "approve_once"
            ? "User allowed this request once"
            : "User denied this request",
      });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [items.length > 0]);

  return (
    <section className={cx(dockStyles.card, approvalStyles.panel, !docked && approvalStyles.inline)} data-ui-approval aria-busy={panelBusy || undefined}>
      <div className={dockStyles.heading}>
        <MoonMark state="waiting" size={14}/>
        <h2>{t("waitingApproval")}</h2>
        {batchAllowable.length >= 2 || batchDeniable.length >= 2 ? (
          <div className={approvalStyles["batch-actions"]}>
            {batchDeniable.length >= 2 ? (
              <button
                type="button"
                className={approvalStyles["batch-button"]}
                data-tone="danger"
                data-ui-approval-batch="deny"
                disabled={panelBusy}
                onClick={() => void resolveBatch("deny")}
              >
                {batchAction === "deny" ? t("denyingAll") : t("denyAll", { count: batchDeniable.length })}
              </button>
            ) : null}
            {batchAllowable.length >= 2 ? (
              <button
                type="button"
                className={approvalStyles["batch-button"]}
                data-ui-approval-batch="approve_once"
                disabled={panelBusy}
                onClick={() => void resolveBatch("approve_once")}
              >
                {batchAction === "approve_once" ? t("allowingAll") : t("allowAllOnce", { count: batchAllowable.length })}
                <kbd className={approvalStyles.kbd} aria-hidden="true">A</kbd>
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      {batchFailed ? <p className={dockStyles.error} role="alert">{t("approvalDecisionFailed")}</p> : null}
      {items.map((item, index) => (
        <ApprovalItemView
          key={`${snapshot.conversation.sessionId}:${item.approvalId}:${item.approvalRevision}`}
          item={item}
          isPrimaryShortcut={index === 0}
          hasBatchApprove={batchAllowable.length >= 2}
          dispatch={dispatch}
          disabled={panelBusy}
          {...(snapshot.conversation.sessionId === undefined
            ? {}
            : { sessionId: snapshot.conversation.sessionId })}
        />
      ))}
    </section>
  );
}

function ApprovalItemView({
  item,
  sessionId,
  dispatch,
  disabled = false,
  isPrimaryShortcut = false,
  hasBatchApprove = false,
}: {
  readonly item: ConversationApprovalItem;
  readonly sessionId?: string;
  readonly dispatch: DispatchAction;
  readonly disabled?: boolean;
  readonly isPrimaryShortcut?: boolean;
  readonly hasBatchApprove?: boolean;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const { t: activityT, i18n } = useAppTranslation("activity");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const submitting = useRef(false);
  const active = useRef(true);
  const retryFocus = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useLayoutEffect(() => {
    if (!busy && failed && document.activeElement === document.body && retryFocus.current?.isConnected)
      retryFocus.current.focus({ preventScroll: true });
  }, [busy, failed]);

  const directoryApproval = isDirectoryApproval(item);
  const rememberRule = rememberRuleForItem(item);

  async function decide(
    decision: ConversationApprovalDecision,
    options?: {
      readonly workspaceScope?: "turn" | "session";
      readonly rememberRule?: ConversationApprovalRememberRule;
    },
  ): Promise<void> {
    if (submitting.current || disabled) return;
    const focused = document.activeElement;
    retryFocus.current = focused instanceof HTMLElement && focused.closest("[data-ui-approval-item]")?.getAttribute("data-ui-approval-item") === item.approvalId ? focused : null;
    submitting.current = true; setBusy(true); setFailed(false);
    let succeeded = false;
    try { succeeded = await dispatch({
      type: "resolve-conversation-approval",
      input: {
        ...(sessionId === undefined ? {} : { sessionId }),
        approvalId: item.approvalId,
        expectedApprovalRevision: item.approvalRevision,
        decision,
        ...(options?.workspaceScope === undefined ? {} : { workspaceScope: options.workspaceScope }),
        ...(options?.rememberRule === undefined ? {} : { rememberRule: options.rememberRule }),
        reason: decision === "approve_once"
          ? options?.workspaceScope === "session"
            ? "User allowed this directory for this conversation"
            : options?.rememberRule !== undefined
              ? "User allowed this rule for this conversation"
              : "User allowed this request once"
          : "User denied this request",
      },
    }); } catch { /* A missing acknowledgement never claims that no decision occurred. */ }
    if (!active.current || succeeded) return;
    submitting.current = false; setBusy(false); setFailed(true);
  }

  return (
    <div className={approvalStyles["approval-item"]} key={item.approvalId} data-ui-approval-item={item.approvalId} aria-busy={busy}>
      <div className={dockStyles.body}>
      <h3 className={dockStyles.question}>{item.tool.titleMessage === undefined ? item.tool.title : activityMessage(item.tool.titleMessage, activityT, i18n.language)}</h3>
      <p>{item.presentationMessages === undefined ? item.presentation.summary : activityMessage(item.presentationMessages.summary, activityT, i18n.language)}</p>
      {item.presentation.details.length === 0 ? null : (
        <Disclosure className={approvalStyles["approval-details"]} data-ui-approval-details>
          <DisclosureTrigger>{t("details")}</DisclosureTrigger>
          <dl>
            {(item.presentationMessages === undefined ? item.presentation.details : item.presentationMessages.details.map(detail => ({ label: activityValue(detail.label, activityT, i18n.language), value: activityValue(detail.value, activityT, i18n.language) }))).map((detail, index) => (
              <div key={index}>
                <dt>{detail.label}</dt>
                <dd>{detail.value}</dd>
              </div>
            ))}
          </dl>
        </Disclosure>
      )}
      </div>
      {failed ? <p className={dockStyles.error} role="alert">{t("approvalDecisionFailed")}</p> : null}
      <div className={dockStyles.footer} data-ui-inline-actions>
        {directoryApproval && item.availableDecisions.includes("approve_once") ? (
          <button type="button" data-ui-approval-scope="session" disabled={busy || disabled} onClick={() => void decide("approve_once", { workspaceScope: "session" })}>
            {t("allowConversation")}
            {isPrimaryShortcut && !hasBatchApprove ? <kbd className={approvalStyles.kbd} aria-hidden="true">A</kbd> : null}
          </button>
        ) : rememberRule !== undefined ? (
          <button type="button" data-ui-approval-rule={rememberRule} disabled={busy || disabled} onClick={() => void decide("approve_once", { rememberRule })}>
            {t(rememberRule === "session_command_prefix" ? "allowCommandPrefixInConversation" : "allowToolInConversation")}
            {isPrimaryShortcut && !hasBatchApprove ? <kbd className={approvalStyles.kbd} aria-hidden="true">A</kbd> : null}
          </button>
        ) : null}
        {[...item.availableDecisions].sort((a, b) => Number(a === "approve_once") - Number(b === "approve_once")).map((decision) => (
          <button
            key={decision}
            type="button"
            data-ui-approval-decision={decision}
            disabled={busy || disabled}
            className={decision === "approve_once" ? dockStyles.primary : undefined}
            onClick={() => void decide(decision, directoryApproval && decision === "approve_once" ? { workspaceScope: "turn" } : undefined)}
          >
            {directoryApproval && decision === "approve_once" ? t("allowTurn") : t(decision === "approve_once" ? "allowOnce" : "deny")}
            {isPrimaryShortcut ? <kbd className={approvalStyles.kbd} aria-hidden="true">{decision === "approve_once" ? "Y" : "N"}</kbd> : null}
          </button>
        ))}
      </div>
    </div>
  );
}
