import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Client, PreparedResourceDelivery } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { ConversationRichText } from "../conversation/markdown.js";
import type { ResourcePresentation } from "./card.js";
import styles from "./reader.module.css";
import shared from "../shared/styles.module.css";
import { Check, Copy, Download } from "../icons/index.js";
import { useClipboardWriter } from "../shared/clipboard.js";

export const MAX_TEXT_PREVIEW_BYTES = 256 * 1024;
const textKinds = new Set(["document", "artifact", "file", "log", "patch"]);
const textMediaTypes = new Set([
  "text/plain", "text/markdown", "text/x-markdown", "application/json", "text/csv", "text/x-diff", "text/html",
  "text/javascript", "application/javascript", "text/typescript", "text/x-python", "text/css",
  "application/xml", "text/xml", "text/yaml", "application/x-yaml", "application/toml", "text/x-shellscript", "text/rust",
]);
export function canReadText(resource: ResourcePresentation): boolean {
  return textKinds.has(resource.kind) && textMediaTypes.has((resource.mediaType ?? "").toLowerCase()) && resource.sizeBytes > 0 && resource.sizeBytes <= MAX_TEXT_PREVIEW_BYTES;
}

/** The Host verifies immutable bytes; the reader never resolves paths or renders HTML. */
export function ResourceText({ client, resource, sessionId, actions }: {
  readonly client: Client;
  readonly resource: ResourcePresentation;
  readonly sessionId?: string;
  readonly actions?: HTMLElement | null;
}): ReactNode {
  const { t } = useAppTranslation("resources");
  const owner = useMemo(() => ({}), [client, resource.resourceId, resource.sha256, resource.sizeBytes, resource.kind, resource.mediaType, sessionId]);
  const [state, setState] = useState<{ readonly owner?: object; readonly text?: string; readonly failed?: boolean }>({});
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
        if (!abort.signal.aborted) setState({ owner, text });
      } catch { if (!abort.signal.aborted) setState({ owner, failed: true }); }
      finally { release(); }
    })();
    return () => { abort.abort(); release(); };
  }, [client, resource.resourceId, resource.sha256, resource.sizeBytes, resource.kind, resource.mediaType, sessionId, attempt, owner]);
  const current = state.owner === owner ? state : {};
  return <>
    {actions ? createPortal(current.text === undefined
      ? <button type="button" className={shared["icon-button"]} disabled aria-label={t("copyText")}><Copy size={16}/></button>
      : <><ResourceCopy text={current.text}/><ResourceDownload text={current.text} label={resource.label} mediaType={resource.mediaType} /></>, actions) : null}
    {current.failed ? <div role="alert" className={styles.notice}><span>{t("readFailed")}</span><button type="button" onClick={() => { setState({}); retry(value => value + 1); }}>{t("retry")}</button></div>
      : current.text === undefined ? <p role="status" className={styles.notice}>{t("reading")}</p>
      : resource.mediaType?.toLowerCase() === "text/markdown" || resource.mediaType?.toLowerCase() === "text/x-markdown"
        ? <ConversationRichText source={current.text} />
        : <pre className={styles.text} tabIndex={0}>{current.text}</pre>}
  </>;
}

/** Saves the already-verified UTF-8 preview locally without issuing another delivery. */
function ResourceDownload({ text, label, mediaType }: { readonly text: string; readonly label?: string | undefined; readonly mediaType?: string | undefined }) {
  const { t } = useAppTranslation("resources");
  function download(): void {
    const safeName = (label ?? "").replace(/[/\\:*?"<>|\u0000-\u001f]+/gu, "_").trim() || "resource.txt";
    const blob = new Blob([text], { type: mediaType || "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = safeName;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <button
      type="button"
      className={shared["icon-button"]}
      data-ui-download-resource
      aria-label={t("downloadText")}
      title={t("downloadText")}
      onClick={download}
    >
      <Download size={16} />
    </button>
  );
}

/** Copies only the already-verified preview; it never starts another delivery. */
function ResourceCopy({ text }: { readonly text: string }) {
  const clipboard = useClipboardWriter();
  const { t } = useAppTranslation("common"), { t: resourceText } = useAppTranslation("resources");
  const label = clipboard.state === "idle" ? resourceText("copyText") : t(clipboard.state === "pending" ? "copying" : clipboard.state === "succeeded" ? "copied" : "copyFailed");
  return <>
    <button type="button" className={shared["icon-button"]} data-ui-copy-resource data-ui-copy-state={clipboard.state}
      disabled={clipboard.state === "pending"} aria-label={label} title={label} onClick={() => void clipboard.write(text)}>
      {clipboard.state === "succeeded" ? <Check size={16}/> : <Copy size={16}/>}
    </button>
    {clipboard.state === "idle" ? null : <span role="status" aria-live="polite" className={shared["sr-only"]}>{label}</span>}
  </>;
}
