import { useEffect, useRef, useState, type ReactNode } from "react";
import { isContextCompactionResult } from "@wanex/assistant/surface";
import type { CompactContextRequest, ContextCompactionResult } from "@wanex/assistant";
import type { Client } from "../../client/contracts.js";
import type { Snapshot } from "../../application/model.js";
import { useAppTranslation } from "../../i18n/provider.js";
import styles from "./statistics.module.css";

interface CompactionProps {
  readonly client?: Client | undefined;
  readonly sessionId?: string | undefined;
  readonly busy?: boolean | undefined;
  readonly onSnapshot?: ((snapshot: Snapshot) => void) | undefined;
}
export function useContextCompaction({ client, sessionId, busy, onSnapshot }: CompactionProps) {
  const { t } = useAppTranslation("statistics");
  const [result, setResult] = useState<ContextCompactionResult>();
  const [error, setError] = useState(false);
  const [sourceChanged, setSourceChanged] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const pending = useRef<CompactContextRequest | undefined>(undefined);
  const locked = useRef(false);
  const generation = useRef(0);
  const completed = useRef<string | undefined>(undefined);
  const onSnapshotRef = useRef(onSnapshot);
  onSnapshotRef.current = onSnapshot;
  useEffect(() => {
    setResult(undefined); setError(false); setSourceChanged(false); setSubmitting(false);
    pending.current = undefined; completed.current = undefined; locked.current = false;
    return () => { ++generation.current; pending.current = undefined; };
  }, [client, sessionId]);
  useEffect(() => {
    if (!client || !sessionId) return;
    let live = true;
    let inFlight = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const current = generation.current;
    async function read() {
      if (!live || document.hidden || inFlight) return;
      inFlight = true;
      try {
        const response = await client!.dispatchAction({
          type: "read-context-compaction",
          input: { sessionId: sessionId! },
        });
        if (!live || current !== generation.current) return;
        const value =
          response.output?.kind === "web.context-compaction" ? response.output.result : undefined;
        if (!response.ok || !isContextCompactionResult(value) || value.sessionId !== sessionId)
          throw new Error("Context compaction read failed");
        setResult(value);
        setError(false);
        if (value.state === "succeeded" && value.operationId !== completed.current) {
          const refreshed = await client!.dispatchAction({
            type: "refresh-conversation",
            input: { sessionId: sessionId! },
          });
          if (!live || current !== generation.current) return;
          if (!refreshed.ok) throw new Error("Context usage refresh failed");
          completed.current = value.operationId;
          onSnapshotRef.current?.(refreshed.snapshot);
        }
        if (value.state === "queued" || value.state === "running") timer = setTimeout(read, 1000);
      } catch {
        if (live && current === generation.current) setError(true);
      } finally {
        inFlight = false;
      }
    }
    const visibility = () => {
      clearTimeout(timer);
      if (!document.hidden) void read();
    };
    document.addEventListener("visibilitychange", visibility);
    void read();
    return () => {
      live = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [client, sessionId, attempt, busy]);


  async function compact() {
    if (!client || !sessionId || locked.current || busy) return;
    if (error && pending.current === undefined) {
      setError(false);
      setAttempt((value) => value + 1);
      return;
    }
    const input =
      pending.current ??
      (result?.canCompact && result.sourceDigest
        ? { sessionId, sourceDigest: result.sourceDigest, requestId: crypto.randomUUID() }
        : undefined);
    if (!input) return;
    setSourceChanged(false);
    pending.current = input;
    locked.current = true;
    setSubmitting(true);
    setError(false);
    const current = ++generation.current;
    try {
      const response = await client.dispatchAction({ type: "compact-context", input });
      if (current !== generation.current) return;
      const value =
        response.output?.kind === "web.context-compaction" ? response.output.result : undefined;
      if (!response.ok || !isContextCompactionResult(value) || value.sessionId !== sessionId)
        throw new Error("Context compaction failed");
      pending.current = undefined;
      setSourceChanged(value.reason === "source_changed");
      setResult(value);
      setAttempt((value) => value + 1);
    } catch {
      if (current === generation.current) setError(true);
    } finally {
      if (current === generation.current) { locked.current = false; setSubmitting(false); }
    }
  }
  const working =
    submitting || (!error && (result?.state === "queued" || result?.state === "running"));
  const label = working
    ? t((result?.attempt ?? 0) > 1 ? "compactRetrying" : "compacting")
    : error || result?.state === "failed"
      ? t("compactRetry")
      : t("compact");
  const reason = busy ? "busy" : sourceChanged ? "source_changed" : result?.reason;
  const title = error
    ? t("compactLoadFailed")
    : reason
      ? t(`compactReason_${reason}`)
      : t("compactDescription");
  async function stop() {
    if (!client || !sessionId || !result?.operationId || locked.current) return;
    locked.current = true;
    setSubmitting(true);
    const current = ++generation.current;
    try {
      const response = await client.dispatchAction({ type: "cancel-context-compaction", input: { sessionId, operationId: result.operationId } });
      if (current !== generation.current) return;
      const value = response.output?.kind === "web.context-compaction" ? response.output.result : undefined;
      if (!response.ok || !isContextCompactionResult(value) || value.sessionId !== sessionId) throw new Error("Invalid compaction cancellation");
      setResult(value);
      setError(false);
    } catch { if (current === generation.current) setError(true); }
    finally {
      if (current === generation.current) { locked.current = false; setSubmitting(false); setAttempt(value => value + 1); }
    }
  }
  return { result, error, sourceChanged, working, label, title, compact, stop, busy, available: !!client && !!sessionId };
}

type Controller = ReturnType<typeof useContextCompaction>;
export function ContextCompactionControl(props: CompactionProps & { readonly children: ReactNode; readonly controller?: Controller }): ReactNode {
  return props.controller ? <CompactionView controller={props.controller}>{props.children}</CompactionView> : <StandaloneCompaction {...props} />;
}
function StandaloneCompaction(props: CompactionProps & { readonly children: ReactNode }): ReactNode {
  const controller = useContextCompaction(props);
  return <CompactionView controller={controller}>{props.children}</CompactionView>;
}
function CompactionView({ controller, children }: { readonly controller: Controller; readonly children: ReactNode }): ReactNode {
  const { t } = useAppTranslation("statistics");
  const button = useRef<HTMLButtonElement>(null);
  const { result, error, sourceChanged, working, label, title, compact, stop, busy, available } = controller;
  return (
    <>
      <div className={styles.contextBarRow}>
        {children}
        {!available ? null : (
          <span className={styles.compactHint} tabIndex={busy || !working && !error && result?.canCompact !== true ? 0 : -1} aria-label={title} data-hint={title} onClick={event => { if (event.target === event.currentTarget) event.currentTarget.focus(); }}>
          <button
            type="button"
            className={styles.compactButton}
            disabled={busy || working || (!error && result?.canCompact !== true)}
            title={title}
            aria-label={label}
            aria-busy={working}
            onClick={() => void compact()}
            data-ui-compact-context
            ref={button}
          >
            <span className={styles.compactMeasure} aria-hidden="true">
              {t("compacting")}
            </span>
            <span>{label}</span>
          </button>
          </span>
        )}
        {(result?.state === "running" || result?.state === "queued") && result.operationId ? <button type="button" className={styles.compactButton} aria-label={t("compactStop")} onClick={event => { const target = event.currentTarget; void stop().then(() => { if (target.ownerDocument.activeElement === target || target.ownerDocument.activeElement === target.ownerDocument.body) button.current?.focus({ preventScroll: true }); }); }} data-ui-stop-compaction><span>{t("compactStop")}</span></button> : null}
      </div>
      {error ? (
        <p className={styles.compactFeedback} role="alert">
          {t("compactLoadFailed")}
        </p>
      ) : result?.state === "failed" ? (
        <p className={styles.compactFeedback} role="alert">
          {result.failure ? t(`compactFailure_${result.failure}`) : t("compactFailed")}
        </p>
      ) : !working && sourceChanged ? (
        <p className={styles.compactFeedback} role="status">
          {t("compactReason_source_changed")}
        </p>
      ) : null}
    </>
  );
}
