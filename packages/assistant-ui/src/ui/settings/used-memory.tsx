import { Disclosure, DisclosureTrigger } from "../primitives/disclosure.js";
import { useState, useEffect, useRef, type ReactNode } from "react";
import { isUsedMemory, type UsedMemory } from "@wanex/assistant/memories";
import type { Client } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import styles from "./memory.module.css";

export function UsedMemoryDisclosure({
  sessionId,
  turnId,
  client,
}: {
  readonly sessionId: string;
  readonly turnId: string;
  readonly client: Client;
}): ReactNode {
  const { t } = useAppTranslation("memories");
  const [result, setResult] = useState<UsedMemory>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const generation = useRef(0);
  const loadingRef = useRef(false),
    loadedRef = useRef(false);
  useEffect(() => {
    generation.current++;
    loadingRef.current = false;
    loadedRef.current = false;
    setResult(undefined);
    setBusy(false);
    setFailed(false);
    return () => {
      generation.current++;
    };
  }, [client, sessionId, turnId]);
  async function load(): Promise<void> {
    if (loadingRef.current || loadedRef.current) return;
    loadingRef.current = true;
    const current = generation.current;
    setBusy(true);
    setFailed(false);
    try {
      const response = await client.dispatchAction({
        type: "read-used-memory",
        input: { sessionId, turnId },
      });
      if (current !== generation.current) return;
      if (
        response.ok &&
        response.output?.kind === "web.memory" &&
        isUsedMemory(response.output.result)
      ) {
        loadedRef.current = true;
        setResult(response.output.result);
      } else setFailed(true);
    } catch {
      if (current === generation.current) setFailed(true);
    } finally {
      if (current === generation.current) {
        loadingRef.current = false;
        setBusy(false);
      }
    }
  }
  return (
    <Disclosure
      className={styles.source}
      data-ui-used-memory
      onOpenChange={(open) => {
        if (open && !result && !busy && !failed) void load();
      }}
    >
      <DisclosureTrigger>{t("used")}</DisclosureTrigger>
      {busy ? <p role="status">{t("loading")}</p> : null}
      {failed ? (
        <p role="alert">
          {t("unavailable")}{" "}
          <button type="button" onClick={() => void load()}>
            {t("retry")}
          </button>
        </p>
      ) : null}
      {result?.available === false ? (
        <p>{t("notSent")}</p>
      ) : (
        result?.records.map((record) => (
          <div key={`${record.scope.kind}:${record.scope.id}:${record.id}:${record.revision}`}>
            <small>
              {t(
                record.scope.kind === "user" ? "yourMemory" : record.scope.kind === "assistant"
                  ? "scopeAssistant"
                  : record.scope.kind === "folder"
                    ? "projectKnowledge"
                    : "scopeGroup",
              )}{" "}
              · {t("revision", { revision: record.revision })}
            </small>
            <p>{record.text}</p>
          </div>
        ))
      )}
    </Disclosure>
  );
}
