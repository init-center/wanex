import { useImageReveal } from "./image-reveal.js";
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Client } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { ChevronLeft, ChevronRight, Download, LoaderCircle, Maximize2, Minus, Plus, X } from "../icons/index.js";
import { cx } from "../cx.js";
import { ImagePreviewFallback } from "./preview-fallback.js";
import { useImagePreview } from "./use-image-preview.js";
import { useImageDownload } from "./use-image-download.js";
import styles from "./styles.module.css";

export interface GalleryImage {
  readonly resourceId: string;
  readonly sha256: string;
  readonly label: string;
  readonly sizeBytes?: number;
  readonly mediaType?: string;
}

export function ResourceImageGallery({ client, images, sessionId, user = false, caption = false }: {
  readonly client: Client;
  readonly images: readonly GalleryImage[];
  readonly sessionId?: string;
  readonly user?: boolean;
  readonly caption?: boolean;
}): ReactNode {
  const { t } = useAppTranslation("resources");
  const identity = JSON.stringify(images.map(image => [image.resourceId, image.sha256]));
  const scope = useMemo(() => ({}), [client, sessionId, identity]);
  const [selection, setSelection] = useState<{ scope: typeof scope; index: number; trigger: HTMLElement; direction: number }>();
  const [zoom, setZoom] = useState(1);
  const selected = selection?.scope === scope ? selection.index : undefined;
  const dialog = useRef<HTMLDialogElement>(null);
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const [bar, setBar] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    setZoom(1);
    if (selected !== undefined) {
      if (!dialog.current?.open) dialog.current?.showModal();
    } else if (dialog.current?.open) {
      dialog.current.close();
    }
  }, [selected, selection, scope]);
  function adjustZoom(delta: number): void {
    setZoom((current) => Math.max(1, Math.min(3, Math.round((current + delta) * 100) / 100)));
  }
  function close(): void {
    const trigger = selection?.scope === scope ? selection.trigger : undefined;
    setSelection(undefined);
    setZoom(1);
    if (dialog.current?.open) dialog.current.close();
    if (trigger?.isConnected) trigger.focus();
  }
  function move(delta: number): void {
    setZoom(1);
    setSelection(previous => previous?.scope === scope ? { ...previous, index: Math.max(0, Math.min(images.length - 1, previous.index + delta)), direction: delta } : undefined);
  }
  return <div className={cx(styles["image-gallery"], user && styles["is-user-gallery"])} data-ui-image-gallery data-ui-image-count={images.length}>
    <div className={styles["image-grid"]} data-count={Math.min(images.length, 4)}>
      {images.map((image, index) => index < 4 || index === selected ? <GalleryItem key={`${index}:${image.resourceId}:${image.sha256}`}
        client={client} image={image} {...(sessionId === undefined ? {} : { sessionId })}
        single={images.length === 1}
        hidden={index >= 4} caption={caption} more={index === 3 ? Math.max(0, images.length - 4) : 0}
        selected={index === selected} direction={selection?.direction ?? 0} zoom={zoom} stage={stage} bar={bar}
        open={trigger => setSelection({ scope, index, trigger, direction: 0 })}/>
        : null)}
    </div>
    {client.prepareResourceDelivery && <dialog ref={dialog} className={styles["image-viewer"]} aria-label={t("viewer")}
      onCancel={event => { event.preventDefault(); close(); }} onClose={event => { if (!event.currentTarget.open) close(); }}
      onClick={event => { if (event.target === event.currentTarget) close(); }}
      onKeyDown={event => {
        if (event.altKey || event.metaKey || event.ctrlKey) return;
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); move(event.key === "ArrowLeft" ? -1 : 1); }
        else if (event.key === "+" || event.key === "=") { event.preventDefault(); adjustZoom(0.25); }
        else if (event.key === "-") { event.preventDefault(); adjustZoom(-0.25); }
        else if (event.key === "0") { event.preventDefault(); setZoom(1); }
      }}>
      <div className={styles["viewer-stage"]} data-ui-viewer-zoom={zoom}
        onWheel={event => { if (event.ctrlKey || event.metaKey) { event.preventDefault(); adjustZoom(event.deltaY < 0 ? 0.25 : -0.25); } }}>
        <div ref={setStage} tabIndex={-1} className={styles["viewer-content"]}/>
        {images.length > 1 && <>
          <button type="button" className={styles["viewer-nav"]} data-go="-1" aria-label={t("previousImage")} disabled={selected === undefined || selected === 0} onClick={() => move(-1)}><ChevronLeft size={20}/></button>
          <button type="button" className={styles["viewer-nav"]} data-go="1" aria-label={t("nextImage")} disabled={selected === undefined || selected === images.length - 1} onClick={() => move(1)}><ChevronRight size={20}/></button>
        </>}
      </div>
      <footer className={styles["viewer-bar"]}>
        <span className={styles["viewer-count"]} aria-live="polite">{selected === undefined ? "" : `${selected + 1} / ${images.length}`}</span>
        <div ref={setBar} className={styles["viewer-details"]}/>
        <div className={styles["viewer-zoom"]}>
          <button type="button" data-ui-viewer-zoom-out aria-label={t("zoomOut")} title={t("zoomOut")} disabled={zoom <= 1} onClick={() => adjustZoom(-0.25)}><Minus size={14}/></button>
          <button type="button" className={styles["viewer-zoom-reset"]} data-ui-viewer-zoom-reset aria-label={t("resetZoom")} title={t("resetZoom")} onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
          <button type="button" data-ui-viewer-zoom-in aria-label={t("zoomIn")} title={t("zoomIn")} disabled={zoom >= 3} onClick={() => adjustZoom(0.25)}><Plus size={14}/></button>
        </div>
        <button type="button" aria-label={t("close")} title={t("close")} onClick={close}><X size={18}/></button>
      </footer>
    </dialog>}
  </div>;
}

function GalleryItem({ client, image, sessionId, single, hidden, caption, more, selected, direction, zoom, stage, bar, open }: {
  readonly client: Client; readonly image: GalleryImage; readonly sessionId?: string;
  readonly single: boolean; readonly hidden: boolean; readonly caption: boolean; readonly more: number; readonly selected: boolean; readonly direction: number; readonly zoom: number;
  readonly stage: HTMLDivElement | null; readonly bar: HTMLDivElement | null;
  readonly open: (trigger: HTMLElement) => void;
}): ReactNode {
  const { t } = useAppTranslation("resources");
  const preview = useImagePreview({ client, ...image, ...(sessionId === undefined ? {} : { sessionId }) });
  const download = useImageDownload(client, image.resourceId, image.sha256, sessionId);
  const container = useRef<HTMLDivElement>(null);
  const claimReveal = useImageReveal();
  const revealScope = useMemo(() => ({}), [client, image.resourceId, image.sha256, sessionId]);
  const [reveal, setReveal] = useState<typeof revealScope>();
  const { delivery, dimensions } = preview;
  const save = <button type="button" data-ui-image-save aria-label={t(download.busy ? "saving" : "save")} title={t(download.busy ? "saving" : "save")} disabled={download.busy || preview.state !== "ready"} onClick={() => void download.save()}>
    {download.busy ? <LoaderCircle size={16} className={styles["is-running"]}/> : <Download size={16}/>}
  </button>;
  const content = delivery ? <img key={delivery.url} src={delivery.url} alt={image.label} className={styles["resource-preview"]} data-ui-preview-image
    onLoad={event => { preview.loaded(event.currentTarget); if (claimReveal?.(image.resourceId, image.sha256) && event.currentTarget.closest("[data-ui-assistant-shell]")?.getAttribute("data-motion") !== "reduce" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) setReveal(revealScope); }} onError={preview.failed} data-ui-image-reveal={reveal === revealScope ? "true" : undefined} onAnimationEnd={() => setReveal(undefined)}/>
    : <ImagePreviewFallback client={client} resourceId={image.resourceId} label={image.label} state={preview.state} retry={() => { if (selected && stage) stage.focus(); else container.current?.focus(); preview.retry(); }}/>;
  return <>
    <div ref={container} tabIndex={-1} hidden={hidden} className={styles["gallery-item"]} data-ui-resource={image.sizeBytes === undefined ? undefined : image.resourceId} data-ui-resource-kind={image.sizeBytes === undefined ? undefined : "image"} data-ui-resource-sha256={image.sha256} data-ui-resource-size={image.sizeBytes} data-ui-resource-media-type={image.mediaType} data-ui-resource-preview={image.resourceId} data-ui-preview-state={preview.state}>
      <div
        className={styles["gallery-tile"]}
        style={
          single && dimensions && dimensions.width > 0 && dimensions.height > 0
            ? { aspectRatio: `${dimensions.width} / ${dimensions.height}` }
            : undefined
        }
      >
        {content}
        {preview.state === "ready" && <button type="button" className={styles["image-open"]} data-ui-image-enlarge aria-label={t("enlarge", { label: image.label })} onClick={event => open(event.currentTarget)}>
          {more > 0 && <span className={styles["image-more"]}>+{more}</span>}
        </button>}
      </div>
      {caption && <div className={styles["image-caption"]}><span>{image.label}{dimensions && <small data-ui-image-dimensions>{dimensions.width} × {dimensions.height}</small>}</span>
        {preview.state === "ready" && <span className={styles["image-actions"]}>
          <button type="button" title={t("enlarge", { label: image.label })} aria-label={t("enlarge", { label: image.label })} onClick={event => open(event.currentTarget)}><Maximize2 size={16}/></button>{save}
        </span>}
      </div>}
      {caption && download.failed && <span className={styles["image-save-error"]} role="alert">{t("saveFailed")}</span>}
    </div>
    {selected && stage && createPortal(<div className={styles["viewer-image"]} data-direction={direction} data-ui-viewer-image={image.resourceId}>
      {delivery ? <img key={delivery.url} src={delivery.url} alt={image.label} style={zoom === 1 ? undefined : { transform: `scale(${zoom})` }} onLoad={event => preview.loaded(event.currentTarget)} onError={preview.failed}/> : content}
    </div>, stage)}
    {selected && bar && createPortal(<>
      <span className={styles["viewer-label"]} title={image.label}>{image.label}{dimensions && <small data-ui-image-dimensions>{dimensions.width} × {dimensions.height}</small>}</span>
      {download.failed && <span className={styles["image-save-error"]} role="alert">{t("saveFailed")}</span>}{save}
    </>, bar)}
  </>;
}
