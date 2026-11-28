import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { Client } from "../../client/contracts.js";
import { getCachedCardHeight, setCachedCardHeight } from "./card-cache.js";
import {
  readLunarSandboxTheme,
  sandboxThemeKey,
  useLunarSandboxTheme,
} from "./sandbox-theme.js";

type SandboxThemeTokens = ReturnType<typeof readLunarSandboxTheme>;

export const SANDBOX_CARD_MIN_HEIGHT = 180;
export const SANDBOX_CARD_MAX_HEIGHT = 960;
export const SANDBOX_CARD_DEFAULT_HEIGHT = 360;
const READY_REVEAL_FALLBACK_MS = 140;

export interface SandboxIframeBridgeOptions {
  readonly client: Client;
  readonly owner: object;
  readonly ready: boolean;
  readonly heightKey: string;
  readonly expanded: boolean;
  readonly detached: boolean;
  readonly defaultScrollableWhenUnmeasured: boolean;
  readonly onHoverChange?: (hovered: boolean) => void;
  readonly buildDocumentHtml: (liveTokens: SandboxThemeTokens) => string;
  readonly onMessage: (
    event: MessageEvent,
    helpers: {
      readonly targetWindow: Window;
      readonly postToSandbox: (payload: Record<string, unknown>) => void;
      readonly reportHeight: (rawHeight: number) => void;
    },
  ) => void;
  readonly onThemeSync?: (
    win: Window,
    tokens: SandboxThemeTokens,
  ) => void;
  readonly extraThemeSyncDeps?: readonly unknown[];
}

export interface SandboxIframeBridgeResult {
  readonly iframeRef: RefObject<HTMLIFrameElement | null>;
  readonly height: number;
  readonly iframeReady: boolean;
  readonly iframeHovered: boolean;
  readonly themeTokens: SandboxThemeTokens;
  readonly onIframeLoad: () => void;
  readonly resetForRetry: () => void;
}

/**
 * Shared sandboxed iframe host bridge used by HtmlArtifactCard and McpAppCard.
 * Manages `/assets/card-sandbox.html` document delivery, live Lunar theme hot-swap,
 * detached/overflow scroll syncing, React `<Activity>` pause/resume, reveal fallback,
 * and outer-document hover exit tracking without mutating refs during render.
 */
export function useSandboxIframeBridge(
  options: SandboxIframeBridgeOptions,
): SandboxIframeBridgeResult {
  const {
    client,
    owner,
    ready,
    heightKey,
    expanded,
    detached,
    defaultScrollableWhenUnmeasured,
    onHoverChange,
    buildDocumentHtml,
    onMessage,
    onThemeSync,
    extraThemeSyncDeps = [],
  } = options;

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const sandboxWindowRef = useRef<Window | null>(null);
  const sandboxLoadedRef = useRef(false);
  const sentThemeKeyRef = useRef<string | undefined>(undefined);
  const sendDocumentRef = useRef<(() => void) | undefined>(undefined);
  const lastScrollableRef = useRef<boolean>(
    defaultScrollableWhenUnmeasured ? true : detached,
  );
  const rawHeightRef = useRef<number | undefined>(undefined);
  const readyRevealTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hoverHideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const onHoverChangeRef = useRef(onHoverChange);
  onHoverChangeRef.current = onHoverChange;
  const buildDocumentHtmlRef = useRef(buildDocumentHtml);
  buildDocumentHtmlRef.current = buildDocumentHtml;
  const onMessageRef = useRef(onMessage);
  onMessageRef.current = onMessage;
  const onThemeSyncRef = useRef(onThemeSync);
  onThemeSyncRef.current = onThemeSync;

  const latestRef = useRef({ client, heightKey, detached, defaultScrollableWhenUnmeasured });
  latestRef.current = { client, heightKey, detached, defaultScrollableWhenUnmeasured };

  const themeTokens = useLunarSandboxTheme();
  const [height, setHeight] = useState(
    () =>
      getCachedCardHeight(client, heightKey) ??
      (expanded ? 480 : SANDBOX_CARD_DEFAULT_HEIGHT),
  );
  const [iframeReady, setIframeReady] = useState(false);
  const [iframeHovered, setIframeHovered] = useState(false);

  // Sync cached height cleanly on heightKey change without mutating refs during render.
  useLayoutEffect(() => {
    const cachedHeight = getCachedCardHeight(client, heightKey);
    if (cachedHeight !== undefined) {
      setHeight((prev) => (prev === cachedHeight ? prev : cachedHeight));
    }
  }, [client, heightKey]);

  // Reset per-resource bridge state only when owner identity actually changes
  // (React 19.2 <Activity> re-runs layout effects on visible re-activation with the same owner).
  const activeOwnerRef = useRef<object>(owner);
  useLayoutEffect(() => {
    if (activeOwnerRef.current === owner) return;
    activeOwnerRef.current = owner;
    sandboxLoadedRef.current = false;
    sandboxWindowRef.current = null;
    sentThemeKeyRef.current = undefined;
    lastScrollableRef.current = latestRef.current.defaultScrollableWhenUnmeasured
      ? true
      : latestRef.current.detached;
    rawHeightRef.current = undefined;
    setIframeReady(false);
  }, [owner]);

  useEffect(() => {
    if (!ready) return;

    const postToSandbox = (payload: Record<string, unknown>) => {
      const win = iframeRef.current?.contentWindow ?? sandboxWindowRef.current;
      if (win) sandboxWindowRef.current = win;
      win?.postMessage(payload, "*");
    };

    const scheduleRevealFallback = () => {
      clearTimeout(readyRevealTimer.current);
      readyRevealTimer.current = setTimeout(
        () => setIframeReady(true),
        READY_REVEAL_FALLBACK_MS,
      );
    };

    const sendDocument = () => {
      if (sandboxLoadedRef.current) return;
      const win = iframeRef.current?.contentWindow ?? sandboxWindowRef.current;
      if (!win) return;
      const liveTokens = readLunarSandboxTheme();
      const docHtml = buildDocumentHtmlRef.current(liveTokens);
      sandboxWindowRef.current = win;
      sandboxLoadedRef.current = true;
      sentThemeKeyRef.current = sandboxThemeKey(liveTokens);
      lastScrollableRef.current = latestRef.current.defaultScrollableWhenUnmeasured
        ? true
        : latestRef.current.detached;
      win.postMessage({ type: "wanex.sandbox.load", html: docHtml }, "*");
      scheduleRevealFallback();
    };

    sendDocumentRef.current = sendDocument;

    // React 19.2 <Activity> re-activation: iframe stayed mounted in DOM; resume rAF and sync theme without reloading.
    if (sandboxLoadedRef.current) {
      const liveTokens = readLunarSandboxTheme();
      sentThemeKeyRef.current = sandboxThemeKey(liveTokens);
      postToSandbox({ type: "wanex.sandbox.theme", tokens: liveTokens });
      postToSandbox({ type: "wanex.sandbox.scroll", scrollable: lastScrollableRef.current });
      postToSandbox({ type: "wanex.sandbox.visibility", hidden: false });
      setIframeReady(true);
    }

    const reportHeight = (rawHeight: number) => {
      const raw = Math.round(rawHeight);
      rawHeightRef.current = raw;
      const next = Math.max(
        SANDBOX_CARD_MIN_HEIGHT,
        Math.min(SANDBOX_CARD_MAX_HEIGHT, raw),
      );
      const needsScroll = latestRef.current.detached || raw > SANDBOX_CARD_MAX_HEIGHT;
      if (needsScroll !== lastScrollableRef.current) {
        lastScrollableRef.current = needsScroll;
        postToSandbox({ type: "wanex.sandbox.scroll", scrollable: needsScroll });
      }
      setHeight(next);
      setCachedCardHeight(latestRef.current.client, latestRef.current.heightKey, next);
      clearTimeout(readyRevealTimer.current);
      setIframeReady(true);
    };

    const handleWindowMessage = (event: MessageEvent) => {
      const targetWindow = iframeRef.current?.contentWindow;
      if (!targetWindow || event.source !== targetWindow) return;
      const msg = event.data;
      if (typeof msg !== "object" || msg === null || Array.isArray(msg)) return;
      const envelope = msg as { readonly type?: unknown; readonly hovered?: unknown };
      if (envelope.type === "wanex.sandbox.ready") {
        sendDocument();
        return;
      }
      if (envelope.type === "wanex.card.hover" && typeof envelope.hovered === "boolean") {
        clearTimeout(hoverHideTimer.current);
        onHoverChangeRef.current?.(envelope.hovered);
        if (envelope.hovered) {
          setIframeHovered(true);
        } else {
          hoverHideTimer.current = setTimeout(() => setIframeHovered(false), 160);
        }
        return;
      }
      onMessageRef.current(event, { targetWindow, postToSandbox, reportHeight });
    };

    window.addEventListener("message", handleWindowMessage);
    return () => {
      sendDocumentRef.current = undefined;
      window.removeEventListener("message", handleWindowMessage);
      clearTimeout(hoverHideTimer.current);
      clearTimeout(readyRevealTimer.current);
      if (sandboxLoadedRef.current) {
        // React <Activity mode="hidden"> detaches refs before running effect cleanup;
        // use sandboxWindowRef so hidden iframes still receive the pause signal.
        postToSandbox({ type: "wanex.sandbox.visibility", hidden: true });
      }
      setIframeHovered(false);
      onHoverChangeRef.current?.(false);
    };
  }, [ready, owner]);

  // Live theme hot-swap (and optional host-context sync) without reloading the iframe.
  useEffect(() => {
    if (!ready || !sandboxLoadedRef.current) return;
    const win = iframeRef.current?.contentWindow ?? sandboxWindowRef.current;
    if (!win) return;
    const nextKey = sandboxThemeKey(themeTokens);
    if (nextKey !== sentThemeKeyRef.current) {
      sentThemeKeyRef.current = nextKey;
      win.postMessage({ type: "wanex.sandbox.theme", tokens: themeTokens }, "*");
    }
    onThemeSyncRef.current?.(win, themeTokens);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, themeTokens, ...extraThemeSyncDeps]);

  // Synchronize detached/overflow scroll mode without reloading the iframe.
  useEffect(() => {
    if (!ready || !sandboxLoadedRef.current) return;
    const needsScroll =
      detached ||
      (defaultScrollableWhenUnmeasured
        ? rawHeightRef.current === undefined || rawHeightRef.current > SANDBOX_CARD_MAX_HEIGHT
        : rawHeightRef.current !== undefined && rawHeightRef.current > SANDBOX_CARD_MAX_HEIGHT);
    if (needsScroll !== lastScrollableRef.current) {
      lastScrollableRef.current = needsScroll;
      iframeRef.current?.contentWindow?.postMessage(
        { type: "wanex.sandbox.scroll", scrollable: needsScroll },
        "*",
      );
    }
  }, [ready, detached, defaultScrollableWhenUnmeasured]);

  // Outer-document exit guard: pointer events inside an opaque iframe never bubble to the parent window.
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

  const onIframeLoad = useCallback(() => {
    sendDocumentRef.current?.();
  }, []);

  const resetForRetry = useCallback(() => {
    sandboxLoadedRef.current = false;
    sandboxWindowRef.current = null;
    sentThemeKeyRef.current = undefined;
    lastScrollableRef.current = latestRef.current.defaultScrollableWhenUnmeasured
      ? true
      : latestRef.current.detached;
    rawHeightRef.current = undefined;
    setIframeReady(false);
  }, []);

  return {
    iframeRef,
    height,
    iframeReady,
    iframeHovered,
    themeTokens,
    onIframeLoad,
    resetForRetry,
  };
}
