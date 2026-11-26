import { useContext, useEffect, useMemo, useState } from "react";
import type { MemoryPage, MemoryRecord, MemoryScope } from "@wanex/assistant/memories";
import { useAppTranslation } from "../../i18n/provider.js";
import { memoryScopeKey, MemoryRefreshContext } from "./memory-refresh.js";
import type { Client } from "../../client/contracts.js";
import type { DispatchActionResult } from "./action.js";
import styles from "../team/styles.module.css";

export function ConversationMemory({ id, assistantId, group, activity, read, dispatch }: {
  readonly id: string;
  readonly assistantId?: string | undefined;
  readonly group?: boolean;
  readonly activity: string;
  readonly read: NonNullable<Client["readConversationMemories"]>;
  readonly dispatch: DispatchActionResult;
}) {
  const { revisions } = useContext(MemoryRefreshContext);
  const [pages, setPages] = useState<readonly MemoryPage[]>([]);
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  const scopes = useMemo<MemoryScope[]>(() => group ? [{ kind: "group", id }] :
    [{ kind: "user", id: "self" }, ...(assistantId ? [{ kind: "assistant" as const, id: assistantId }] : [])], [group, id, assistantId]);
  const scopeVersion = scopes.map(scope => revisions[memoryScopeKey(scope)] ?? 0).join("/");
  useEffect(() => {
    let active = true;
    void Promise.all(scopes.map(scope => read({ scope, conversationId: id }))).then(result => {
      if (active) setPages(result.filter(page => page !== null));
    }).catch(() => {});
    return () => { active = false; };
  }, [activity, id, read, scopes, scopeVersion]);

  const visibleScopes = new Set(scopes.map(memoryScopeKey));
  const feedback = pages.filter(page => visibleScopes.has(memoryScopeKey(page.scope))).flatMap(page => page.records.map(record => ({ page, record })))
    .filter(({ record }) => record.source?.conversationId === id &&
      (record.state === "candidate" || Date.now() - record.updatedAt < 30_000))
    .sort((a, b) => b.record.updatedAt - a.record.updatedAt);
  const item = feedback.find(({ record }) => !dismissed.has(recordKey(record)));
  if (!item) return null;
  return <MemoryFeedback key={recordKey(item.record)} {...item} dispatch={dispatch} dismiss={() =>
    setDismissed(previous => new Set([...previous, recordKey(item.record)]))} />;
}

function recordKey(record: MemoryRecord): string {
  return `${memoryScopeKey(record.scope)}:${record.id}:${record.revision}`;
}

function MemoryFeedback({ page, record, dispatch, dismiss }: {
  readonly page: MemoryPage;
  readonly record: MemoryRecord;
  readonly dispatch: DispatchActionResult;
  readonly dismiss: () => void;
}) {
  const { t } = useAppTranslation("memories");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [interacting, setInteracting] = useState({ focused: false, hovered: false });
  const pending = record.state === "candidate";
  const label = record.state === "forgotten" ? "forgottenStatus"
    : pending ? "rememberQuestion"
    : record.scope.kind === "group" ? "rememberedGroup"
    : record.scope.kind === "assistant" ? "rememberedAssistant" : "remembered";
  useEffect(() => {
    if (pending || busy || error || interacting.focused || interacting.hovered) return;
    const timeout = setTimeout(dismiss, 15_000);
    return () => clearTimeout(timeout);
  }, [busy, dismiss, error, interacting, pending]);
  const ids = { scope: record.scope, id: record.id, expectedRevision: record.revision };
  const settings = page.settings;

  async function decide(decision: "confirm" | "ignore" | "enable") {
    setBusy(true);
    setError(false);
    try {
      const result = await dispatch({ type: "decide-memory", input: {
        ...ids, decision: decision === "ignore" ? "ignore" : "confirm",
        ...(decision === "enable" && settings?.revision != null ? { enableAutomatic: { settingsRevision: settings.revision } } : {}),
      } });
      if (result?.output?.kind !== "web.memory" || result.output.result.kind !== "assistant.memory.saved")
        throw new Error("Memory changed");
      if (decision === "ignore") dismiss();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  async function undo() {
    setBusy(true);
    setError(false);
    try {
      const result = await dispatch({ type: "save-memory", input: { ...ids, state: "forgotten", text: "", undo: true } });
      if (result?.output?.kind !== "web.memory" || result.output.result.kind !== "assistant.memory.saved")
        throw new Error("Memory changed");
      dismiss();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return <div className={styles["team-memory-notice"]} data-ui-conversation-memory
    onFocus={() => setInteracting(previous => ({ ...previous, focused: true }))}
    onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setInteracting(previous => ({ ...previous, focused: false }));
    }}
    onPointerEnter={() => setInteracting(previous => ({ ...previous, hovered: true }))}
    onPointerLeave={() => setInteracting(previous => ({ ...previous, hovered: false }))}>
    <span role="status">{t(error ? "conversationMemoryFailed" : label)}{record.state !== "forgotten" && <> · {record.text}</>}</span>
    <div className={styles["team-memory-actions"]}>
      {pending ? <>
        <button type="button" disabled={busy} onClick={() => void decide("confirm")}>{t(record.shareFrom ? "shareWithGroup" : "remember")}</button>
        {record.reviewPreference && settings?.revision != null && settings.suggestions && !settings.autoRememberPreferences && settings.recall
          ? <button type="button" disabled={busy} onClick={() => void decide("enable")}>{t("autoRememberPreferences")}</button> : null}
        <button type="button" disabled={busy} onClick={() => void decide("ignore")}>{t("ignore")}</button>
      </> : <>
        {record.state === "saved"
          ? <button type="button" disabled={busy} onClick={() => void undo()}>{t("undo")}</button> : null}
        <button type="button" disabled={busy} onClick={dismiss} aria-label={t("dismissNotice")}>×</button>
      </>}
    </div>
  </div>;
}
