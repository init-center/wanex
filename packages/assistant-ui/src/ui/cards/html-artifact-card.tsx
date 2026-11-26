import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  HTML_ARTIFACT_MAX_BYTES,
  buildHtmlArtifactSrcDoc,
  formatHtmlArtifactActionSubmission,
  formatHtmlArtifactTextFallback,
  type A2uiJsonValue,
} from "@wanex/assistant/ui-cards";
import type { Client, PreparedResourceDelivery } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import type { ResourcePresentation } from "../resources/card.js";
import { resourceResultKey, useOpenResult } from "../resources/results.js";
import {
  cardHeightCacheKey,
  cardPayloadCacheKey,
  cardStateCacheKey,
  deleteCachedCardPayload,
  getCachedCardHeight,
  getCachedCardPayload,
  getCachedCardState,
  setCachedCardHeight,
  setCachedCardPayload,
  setCachedCardState,
} from "./card-cache.js";
import { useCardInteraction } from "./card-context.js";
import { CardFrame } from "./card-frame.js";
import {
  readLunarSandboxTheme,
  sandboxThemeKey,
  useLunarSandboxTheme,
} from "./sandbox-theme.js";
import styles from "./sandbox-card.module.css";

const MIN_HEIGHT = 180;
const MAX_HEIGHT = 960;
const DEFAULT_HEIGHT = 360;
const READY_REVEAL_FALLBACK_MS = 140;

export function HtmlArtifactCard({
  client,
  resource,
  sessionId,
  expanded = false,
  detached = false,
  onHoverChange,
}: {
  readonly client: Client;
  readonly resource: ResourcePresentation;
  readonly sessionId?: string;
  readonly expanded?: boolean;
  readonly detached?: boolean;
  readonly onHoverChange?: (hovered: boolean) => void;
}): ReactNode {
  const { t } = useAppTranslation("resources");
  const openResult = useOpenResult();
  const interaction = useCardInteraction();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const sandboxWindowRef = useRef<Window | null>(null);
  const sandboxLoadedRef = useRef(false);
  const sentThemeKeyRef = useRef<string | undefined>(undefined);
  const sendDocumentRef = useRef<(() => void) | undefined>(undefined);
  const lastScrollableRef = useRef<boolean>(detached);
  const rawHeightRef = useRef<number | undefined>(undefined);
  const readyRevealTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const onHoverChangeRef = useRef(onHoverChange);
  onHoverChangeRef.current = onHoverChange;
  const hoverHideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const payloadKey = cardPayloadCacheKey("html-artifact", sessionId, resource);
  const heightKey = cardHeightCacheKey("html-artifact", sessionId, resource, expanded);
  const stateKey = cardStateCacheKey("html-artifact", sessionId, resource);
  const owner = useMemo(
    () => ({}),
    [client, resource.resourceId, resource.sha256, resource.sizeBytes, resource.kind, resource.mediaType, sessionId],
  );
  const cachedHtml = getCachedCardPayload<string>(client, payloadKey);
  const [loadState, setLoadState] = useState<{
    readonly owner?: object;
    readonly html?: string;
    readonly error?: string;
  }>(() => (cachedHtml !== undefined ? { owner, html: cachedHtml } : {}));
  const [attempt, setAttempt] = useState(0);
  const [height, setHeight] = useState(
    () => getCachedCardHeight(client, heightKey) ?? (expanded ? 480 : DEFAULT_HEIGHT),
  );
  const [iframeReady, setIframeReady] = useState(false);
  const [feedback, setFeedback] = useState<string | undefined>(undefined);
  const [iframeHovered, setIframeHovered] = useState(false);

  const heightKeyRef = useRef(heightKey);
  if (heightKeyRef.current !== heightKey) {
    heightKeyRef.current = heightKey;
    const cachedHeight = getCachedCardHeight(client, heightKey);
    if (cachedHeight !== undefined && cachedHeight !== height) {
      setHeight(cachedHeight);
    }
  }

  useEffect(() => {
    const cached = getCachedCardPayload<string>(client, payloadKey);
    if (cached !== undefined) {
      setLoadState((previous) =>
        previous.owner === owner && previous.html === cached ? previous : { owner, html: cached },
      );
      return;
    }
    const abort = new AbortController();
    let delivery: PreparedResourceDelivery | undefined;
    const release = () => {
      if (delivery) {
        void client.releaseResourceDelivery?.(delivery).catch(() => {});
        delivery = undefined;
      }
    };
    setLoadState({});
    setFeedback(undefined);
    void (async () => {
      try {
        if (!client.prepareResourceDelivery) throw new Error("Resource delivery unavailable");
        if (resource.sizeBytes <= 0 || resource.sizeBytes > HTML_ARTIFACT_MAX_BYTES) {
          throw new Error("HTML artifact size out of bounds");
        }
        delivery = await client.prepareResourceDelivery({
          resourceId: resource.resourceId,
          sha256: resource.sha256,
          purpose: "preview",
          ...(sessionId === undefined ? {} : { sessionId }),
        });
        if (abort.signal.aborted) return;
        if (
          delivery.resourceId !== resource.resourceId ||
          delivery.sha256 !== resource.sha256 ||
          delivery.sessionId !== sessionId ||
          delivery.purpose !== "preview" ||
          delivery.sizeBytes !== resource.sizeBytes ||
          delivery.mediaType !== resource.mediaType ||
          delivery.resourceKind !== resource.kind
        ) {
          throw new Error("HTML artifact evidence mismatch");
        }
        const response = await fetch(delivery.url, {
          signal: abort.signal,
          cache: "no-store",
          redirect: "error",
        });
        if (!response.ok || !response.body) throw new Error("HTML artifact unavailable");
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        try {
          while (true) {
            const next = await reader.read();
            if (next.done) break;
            size += next.value.byteLength;
            if (size > resource.sizeBytes || size > HTML_ARTIFACT_MAX_BYTES) {
              throw new Error("HTML artifact exceeds declared size");
            }
            chunks.push(next.value);
          }
        } finally {
          await reader.cancel().catch(() => {});
          reader.releaseLock();
        }
        if (size !== resource.sizeBytes) throw new Error("HTML artifact incomplete");
        const bytes = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, offset);
          offset += chunk.byteLength;
        }
        const digest = Array.from(
          new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
          (b) => b.toString(16).padStart(2, "0"),
        ).join("");
        if (digest !== resource.sha256) throw new Error("HTML artifact digest mismatch");
        const html = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        setCachedCardPayload(client, payloadKey, html, size);
        if (!abort.signal.aborted) setLoadState({ owner, html });
      } catch {
        if (!abort.signal.aborted) setLoadState({ owner, error: t("cardLoadFailed") });
      } finally {
        release();
      }
    })();
    return () => {
      abort.abort();
      release();
    };
  }, [
    client,
    payloadKey,
    resource.resourceId,
    resource.sha256,
    resource.sizeBytes,
    resource.kind,
    resource.mediaType,
    sessionId,
    attempt,
    owner,
    t,
  ]);

  const current: {
    readonly owner?: object;
    readonly html?: string;
    readonly error?: string;
  } = loadState.owner === owner ? loadState : cachedHtml !== undefined ? { owner, html: cachedHtml } : {};
  const html = current.html;
  const title = resource.label ?? t("cardProtocolHtml");
  const themeTokens = useLunarSandboxTheme();
  const ownerRef = useRef(owner);
  if (ownerRef.current !== owner) {
    ownerRef.current = owner;
    sandboxLoadedRef.current = false;
    sandboxWindowRef.current = null;
    sentThemeKeyRef.current = undefined;
    lastScrollableRef.current = detached;
    rawHeightRef.current = undefined;
  }
  const summaryText = useMemo(
    () => (html !== undefined ? formatHtmlArtifactTextFallback(title, html) : undefined),
    [title, html],
  );

  const latestRef = useRef({
    client,
    heightKey,
    stateKey,
    interaction,
    sessionId,
    title,
    themeTokens,
    detached,
    t,
  });
  latestRef.current = {
    client,
    heightKey,
    stateKey,
    interaction,
    sessionId,
    title,
    themeTokens,
    detached,
    t,
  };

  // Strict minimal bridge: delivers verified HTML to /assets/card-sandbox.html and accepts only hover, resize, state & emit.
  // Zero tool invocation, zero external navigation, zero host APIs.
  // Builds the sandbox document at delivery time using live committed DOM theme tokens so pre-commit renders never freeze a stale theme.
  useEffect(() => {
    if (html === undefined) return;
    const scheduleRevealFallback = () => {
      clearTimeout(readyRevealTimer.current);
      readyRevealTimer.current = setTimeout(() => setIframeReady(true), READY_REVEAL_FALLBACK_MS);
    };
    const sendDocument = () => {
      if (sandboxLoadedRef.current) return;
      const win = iframeRef.current?.contentWindow ?? sandboxWindowRef.current;
      if (!win) return;
      const liveTokens = readLunarSandboxTheme();
      const savedState = getCachedCardState<A2uiJsonValue>(
        latestRef.current.client,
        latestRef.current.stateKey,
      );
      const initialScrollable = latestRef.current.detached;
      const docHtml = buildHtmlArtifactSrcDoc(html, liveTokens, savedState, {
        scrollable: initialScrollable,
      });
      sandboxWindowRef.current = win;
      sandboxLoadedRef.current = true;
      sentThemeKeyRef.current = sandboxThemeKey(liveTokens);
      lastScrollableRef.current = initialScrollable;
      win.postMessage({ type: "wanex.sandbox.load", html: docHtml }, "*");
      scheduleRevealFallback();
    };
    sendDocumentRef.current = sendDocument;
    // React 19.2 <Activity> re-activation: iframe stayed mounted in DOM; resume rAF and sync theme without reloading.
    if (sandboxLoadedRef.current) {
      const win = iframeRef.current?.contentWindow ?? sandboxWindowRef.current;
      sandboxWindowRef.current = win;
      const liveTokens = readLunarSandboxTheme();
      sentThemeKeyRef.current = sandboxThemeKey(liveTokens);
      win?.postMessage({ type: "wanex.sandbox.theme", tokens: liveTokens }, "*");
      win?.postMessage(
        { type: "wanex.sandbox.scroll", scrollable: lastScrollableRef.current },
        "*",
      );
      win?.postMessage(
        { type: "wanex.sandbox.visibility", hidden: false },
        "*",
      );
      setIframeReady(true);
    }
    const onMessage = (event: MessageEvent) => {
      const targetWindow = iframeRef.current?.contentWindow;
      if (!targetWindow || event.source !== targetWindow) return;
      const msg = event.data;
      if (typeof msg !== "object" || msg === null || Array.isArray(msg)) return;
      const record = msg as {
        readonly type?: unknown;
        readonly height?: unknown;
        readonly hovered?: unknown;
        readonly action?: unknown;
        readonly payload?: unknown;
        readonly state?: unknown;
      };
      if (record.type === "wanex.sandbox.ready") {
        sendDocument();
        return;
      }
      if (record.type === "wanex.card.hover" && typeof record.hovered === "boolean") {
        clearTimeout(hoverHideTimer.current);
        onHoverChangeRef.current?.(record.hovered);
        if (record.hovered) {
          setIframeHovered(true);
        } else {
          hoverHideTimer.current = setTimeout(() => setIframeHovered(false), 160);
        }
        return;
      }
      if (record.type === "wanex.card.resize") {
        if (typeof record.height === "number" && Number.isFinite(record.height)) {
          const raw = Math.round(record.height);
          rawHeightRef.current = raw;
          const next = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, raw));
          const needsScroll = latestRef.current.detached || raw > MAX_HEIGHT;
          if (needsScroll !== lastScrollableRef.current) {
            lastScrollableRef.current = needsScroll;
            targetWindow.postMessage({ type: "wanex.sandbox.scroll", scrollable: needsScroll }, "*");
          }
          setHeight(next);
          setCachedCardHeight(latestRef.current.client, latestRef.current.heightKey, next);
          clearTimeout(readyRevealTimer.current);
          setIframeReady(true);
        }
        return;
      }
      if (record.type === "wanex.card.state") {
        setCachedCardState(
          latestRef.current.client,
          latestRef.current.stateKey,
          record.state as A2uiJsonValue,
        );
        return;
      }
      if (record.type === "wanex.card.emit") {
        const {
          interaction: currentInteraction,
          sessionId: currentSessionId,
          title: currentTitle,
          t: currentT,
        } = latestRef.current;
        const action = typeof record.action === "string" ? record.action.trim().slice(0, 80) : "";
        if (!action || !currentInteraction || !currentSessionId || currentInteraction.conversationBusy) return;
        if (
          currentInteraction.activeSessionId !== undefined &&
          currentInteraction.activeSessionId !== currentSessionId
        ) {
          return;
        }
        const submission = formatHtmlArtifactActionSubmission({
          title: currentTitle,
          action,
          ...(record.payload === undefined ? {} : { payload: record.payload as A2uiJsonValue }),
        });
        void Promise.resolve(currentInteraction.submitCardMessage(submission, currentSessionId))
          .then(() => setFeedback(currentT("cardActionSubmitted", { label: action })))
          .catch(() => setFeedback(currentT("cardActionFailed")));
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      sendDocumentRef.current = undefined;
      window.removeEventListener("message", onMessage);
      clearTimeout(hoverHideTimer.current);
      clearTimeout(readyRevealTimer.current);
      if (sandboxLoadedRef.current) {
        // React <Activity mode="hidden"> detaches refs before running effect cleanup;
        // use sandboxWindowRef so hidden iframes still receive the pause signal.
        const win = iframeRef.current?.contentWindow ?? sandboxWindowRef.current;
        win?.postMessage({ type: "wanex.sandbox.visibility", hidden: true }, "*");
      }
      setIframeHovered(false);
      onHoverChangeRef.current?.(false);
    };
  }, [html, owner]);

  // Live theme hot-swap without tearing down or reloading the sandboxed iframe.
  useEffect(() => {
    if (html === undefined || !sandboxLoadedRef.current) return;
    const nextKey = sandboxThemeKey(themeTokens);
    if (nextKey === sentThemeKeyRef.current) return;
    sentThemeKeyRef.current = nextKey;
    const win = iframeRef.current?.contentWindow ?? sandboxWindowRef.current;
    win?.postMessage({ type: "wanex.sandbox.theme", tokens: themeTokens }, "*");
  }, [html, themeTokens]);

  // Synchronize detached/overflow scroll mode without reloading the sandboxed iframe.
  useEffect(() => {
    if (html === undefined || !sandboxLoadedRef.current) return;
    const needsScroll =
      detached || (rawHeightRef.current !== undefined && rawHeightRef.current > MAX_HEIGHT);
    if (needsScroll !== lastScrollableRef.current) {
      lastScrollableRef.current = needsScroll;
      iframeRef.current?.contentWindow?.postMessage(
        { type: "wanex.sandbox.scroll", scrollable: needsScroll },
        "*",
      );
    }
  }, [html, detached]);

  // Outer-document exit guard: pointer events inside an opaque iframe never bubble to the parent window,
  // so any parent-window pointermove or viewport exit guarantees the cursor has left the iframe.
  useEffect(() => {
    if (!iframeHovered) return;
    const clearImmediate = () => {
      clearTimeout(hoverHideTimer.current);
      setIframeHovered(false);
      onHoverChangeRef.current?.(false);
    };
    const onParentPointerMove = () => {
      clearTimeout(hoverHideTimer.current);
      onHoverChangeRef.current?.(false);
      hoverHideTimer.current = setTimeout(() => setIframeHovered(false), 160);
    };
    const onParentOut = (event: MouseEvent) => {
      if (!event.relatedTarget) clearImmediate();
    };
    window.addEventListener("pointermove", onParentPointerMove, { passive: true });
    document.addEventListener("mouseleave", clearImmediate);
    window.addEventListener("mouseout", onParentOut);
    window.addEventListener("blur", clearImmediate);
    return () => {
      window.removeEventListener("pointermove", onParentPointerMove);
      document.removeEventListener("mouseleave", clearImmediate);
      window.removeEventListener("mouseout", onParentOut);
      window.removeEventListener("blur", clearImmediate);
    };
  }, [iframeHovered]);

  return (
    <CardFrame
      protocol="html-artifact"
      title={title}
      expanded={expanded}
      detached={detached}
      bleed
      hovered={iframeHovered}
      loading={html === undefined && !current.error}
      {...(current.error === undefined ? {} : { error: current.error })}
      onRetry={() => {
        deleteCachedCardPayload(client, payloadKey);
        sandboxLoadedRef.current = false;
        sandboxWindowRef.current = null;
        sentThemeKeyRef.current = undefined;
        lastScrollableRef.current = detached;
        rawHeightRef.current = undefined;
        setIframeReady(false);
        setLoadState({});
        setAttempt((n) => n + 1);
      }}
      {...(!expanded && openResult && sessionId
        ? { onExpand: () => openResult(resourceResultKey(sessionId, resource)) }
        : {})}
      {...(summaryText === undefined ? {} : { copyText: summaryText })}
      {...(sessionId !== undefined
        ? {
            popoutTarget: {
              protocol: "html-artifact" as const,
              sessionId,
              resourceId: resource.resourceId,
              sha256: resource.sha256,
              sizeBytes: resource.sizeBytes,
              kind: resource.kind,
              ...(resource.mediaType === undefined ? {} : { mediaType: resource.mediaType }),
              title,
            },
          }
        : {})}
    >
      {html !== undefined ? (
        <div
          className={styles["sandbox-wrap"]}
          data-detached={detached ? "true" : undefined}
          data-ui-html-artifact={resource.resourceId}
          data-ui-resource={resource.resourceId}
          data-ui-resource-sha256={resource.sha256}
        >
          <iframe
            key={resource.sha256}
            ref={iframeRef}
            className={styles.iframe}
            data-ready={iframeReady ? "true" : undefined}
            title={title}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            src="/assets/card-sandbox.html"
            onLoad={() => {
              sendDocumentRef.current?.();
            }}
            style={detached ? undefined : { height: `${height}px` }}
          />
          {feedback ? (
            <p role="status" className={styles.feedback} data-ui-card-feedback>
              {feedback}
            </p>
          ) : null}
        </div>
      ) : null}
    </CardFrame>
  );
}
