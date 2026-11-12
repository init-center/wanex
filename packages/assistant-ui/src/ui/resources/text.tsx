import { useEffect, useState, type ReactNode } from "react";
import type { Client, PreparedResourceDelivery } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { ConversationRichText } from "../conversation/markdown.js";
import type { ResourcePresentation } from "./card.js";
import styles from "./reader.module.css";

export const MAX_TEXT_PREVIEW_BYTES = 256 * 1024;
const textKinds = new Set(["document", "artifact", "file", "log", "patch"]);
const textMediaTypes = new Set(["text/plain", "text/markdown", "text/x-markdown", "application/json", "text/csv", "text/x-diff", "text/html"]);
export function canReadText(resource: ResourcePresentation): boolean {
  return textKinds.has(resource.kind) && textMediaTypes.has((resource.mediaType ?? "").toLowerCase()) && resource.sizeBytes > 0 && resource.sizeBytes <= MAX_TEXT_PREVIEW_BYTES;
}

/** The Host verifies immutable bytes; the reader never resolves paths or renders HTML. */
export function ResourceText({ client, resource, sessionId }: {
  readonly client: Client;
  readonly resource: ResourcePresentation;
  readonly sessionId?: string;
}): ReactNode {
  const { t } = useAppTranslation("resources");
  const [state, setState] = useState<{ readonly text?: string; readonly failed?: boolean }>({});
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    let delivery: PreparedResourceDelivery | undefined;
    const release = () => { if (delivery) { void client.releaseResourceDelivery?.(delivery).catch(() => {}); delivery = undefined; } };
    setState({});
    void (async () => {
      try {
        if (!canReadText(resource) || !client.prepareResourceDelivery) throw new Error("Unsupported text resource");
        delivery = await client.prepareResourceDelivery({ resourceId: resource.resourceId, sha256: resource.sha256, purpose: "preview", ...(sessionId === undefined ? {} : { sessionId }) });
        if (abort.signal.aborted) return;
        if (delivery.resourceId !== resource.resourceId || delivery.sha256 !== resource.sha256 || delivery.sessionId !== sessionId || delivery.purpose !== "preview" || delivery.sizeBytes !== resource.sizeBytes || delivery.mediaType !== resource.mediaType || delivery.resourceKind !== resource.kind) throw new Error("Resource evidence mismatch");
        const response = await fetch(delivery.url, { signal: abort.signal, cache: "no-store", redirect: "error" });
        if (!response.ok || !response.body) throw new Error("Text preview unavailable");
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        try {
          while (true) {
            const next = await reader.read();
            if (next.done) break;
            size += next.value.byteLength;
            if (size > resource.sizeBytes || size > MAX_TEXT_PREVIEW_BYTES) throw new Error("Text preview exceeds evidence");
            chunks.push(next.value);
          }
        } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
        if (size !== resource.sizeBytes) throw new Error("Text preview incomplete");
        const bytes = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
        const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), value => value.toString(16).padStart(2, "0")).join("");
        if (digest !== resource.sha256) throw new Error("Text digest mismatch");
        const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        if (!abort.signal.aborted) setState({ text });
      } catch { if (!abort.signal.aborted) setState({ failed: true }); }
      finally { release(); }
    })();
    return () => { abort.abort(); release(); };
  }, [client, resource.resourceId, resource.sha256, resource.sizeBytes, resource.kind, resource.mediaType, sessionId, attempt]);
  if (state.failed) return <div role="alert" className={styles.notice}><span>{t("readFailed")}</span><button type="button" onClick={() => retry(value => value + 1)}>{t("retry")}</button></div>;
  if (state.text === undefined) return <p role="status" className={styles.notice}>{t("reading")}</p>;
  return resource.mediaType?.toLowerCase() === "text/markdown" || resource.mediaType?.toLowerCase() === "text/x-markdown"
    ? <ConversationRichText source={state.text} />
    : <pre className={styles.text} tabIndex={0}>{state.text}</pre>;
}
