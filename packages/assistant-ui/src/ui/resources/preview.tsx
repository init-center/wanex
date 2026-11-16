import { useRef, type ReactNode } from "react";
import type { ImagePreviewInput } from "./use-image-preview.js";
import { useImagePreview } from "./use-image-preview.js";
import { ResourceImageGallery } from "./image-gallery.js";
import { ImagePreviewFallback } from "./preview-fallback.js";
import styles from "./styles.module.css";

export function ResourceImagePreview({ compact = false, label, ...input }: ImagePreviewInput & { readonly label: string; readonly compact?: boolean }): ReactNode {
  return compact ? <CompactImagePreview {...input} label={label}/> : <ResourceImageGallery client={input.client} images={[{ resourceId: input.resourceId, sha256: input.sha256, label }]} {...(input.sessionId === undefined ? {} : { sessionId: input.sessionId })} caption/>;
}

function CompactImagePreview({ label, ...input }: ImagePreviewInput & { readonly label: string }): ReactNode {
  const preview = useImagePreview(input);
  const container = useRef<HTMLSpanElement>(null);
  return <span ref={container} tabIndex={-1} data-ui-resource-preview={input.resourceId} data-ui-preview-state={preview.state} className={`${styles["image-shell"]} ${styles["is-compact"]}`}>
    {preview.delivery ? <img key={preview.delivery.url} className={styles["resource-preview"]} data-ui-preview-image src={preview.delivery.url} alt={label} onLoad={event => preview.loaded(event.currentTarget)} onError={preview.failed}/>
      : <ImagePreviewFallback client={input.client} resourceId={input.resourceId} label={label} state={preview.state} retry={() => { container.current?.focus(); preview.retry(); }}/>}</span>;
}
