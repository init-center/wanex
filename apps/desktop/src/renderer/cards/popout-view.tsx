import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  A2uiCard,
  AppLanguageProvider,
  CardInteractionContext,
  HtmlArtifactCard,
  McpAppCard,
  type AppLocale,
  type Client as AssistantClient,
} from "@wanex/assistant-ui/client";
import { CornerUpLeft, Pin, X } from "@wanex/assistant-ui/icons";
import type { DesktopCardPopoutState, DesktopCardsRendererBridge } from "../../cards/bridge.js";

export function CardPopoutView({
  windowId,
  cardsBridge,
  createLocalAssistantClient,
  locale,
}: {
  readonly windowId: string;
  readonly cardsBridge: DesktopCardsRendererBridge;
  readonly createLocalAssistantClient: () => AssistantClient;
  readonly locale: AppLocale;
}): ReactNode {
  const client = useMemo(() => createLocalAssistantClient(), [createLocalAssistantClient]);
  const [popoutState, setPopoutState] = useState<DesktopCardPopoutState | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [pillHovered, setPillHovered] = useState(false);
  const [bodyHovered, setBodyHovered] = useState(false);
  const [iframeHovered, setIframeHovered] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    let active = true;
    void cardsBridge
      .readPopout(windowId)
      .then((state) => {
        if (active) setPopoutState(state);
      })
      .catch(() => {
        if (active) setPopoutState(null);
      });
    return () => {
      active = false;
    };
  }, [cardsBridge, windowId]);

  useEffect(() => {
    const active = pillHovered || bodyHovered || iframeHovered;
    clearTimeout(hideTimer.current);
    if (active) {
      setControlsVisible(true);
    } else {
      hideTimer.current = setTimeout(() => setControlsVisible(false), 160);
    }
    return () => {
      clearTimeout(hideTimer.current);
    };
  }, [pillHovered, bodyHovered, iframeHovered]);

  useEffect(() => {
    const clearAll = () => {
      setPillHovered(false);
      setBodyHovered(false);
      setIframeHovered(false);
    };
    const onWindowOut = (event: MouseEvent) => {
      if (!event.relatedTarget) clearAll();
    };
    document.addEventListener("mouseleave", clearAll);
    window.addEventListener("mouseout", onWindowOut);
    window.addEventListener("pointerout", onWindowOut);
    window.addEventListener("blur", clearAll);
    return () => {
      document.removeEventListener("mouseleave", clearAll);
      window.removeEventListener("mouseout", onWindowOut);
      window.removeEventListener("pointerout", onWindowOut);
      window.removeEventListener("blur", clearAll);
    };
  }, []);

  // OS-ground-truth exit verification strictly while the hover pill is visible (0 timers when idle).
  // Handles macOS frameless BrowserWindow + OOPIF iframe edge exits where Chromium drops mouseleave.
  useEffect(() => {
    if (!controlsVisible) return;
    let cancelled = false;
    let checking = false;
    const verify = () => {
      if (checking || cancelled) return;
      checking = true;
      void cardsBridge
        .isPointerInside(windowId)
        .then((inside) => {
          if (!cancelled && !inside) {
            setPillHovered(false);
            setBodyHovered(false);
            setIframeHovered(false);
            setControlsVisible(false);
          }
        })
        .catch(() => {})
        .finally(() => {
          checking = false;
        });
    };
    const interval = setInterval(verify, 200);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [controlsVisible, cardsBridge, windowId]);

  const handleIframeHover = useCallback((hovered: boolean) => {
    setIframeHovered(hovered);
  }, []);

  const targetSessionId = popoutState?.target.sessionId;
  const cardInteraction = useMemo(
    () =>
      targetSessionId === undefined
        ? undefined
        : {
            activeSessionId: targetSessionId,
            conversationBusy: busy,
            submitCardMessage: async (text: string, sessionId: string) => {
              if (sessionId !== targetSessionId || busy) return;
              setBusy(true);
              try {
                await client.dispatchAction({
                  type: "submit-conversation",
                  input: { sessionId, text },
                });
              } finally {
                setBusy(false);
              }
            },
          },
    [targetSessionId, busy, client],
  );

  const cardResource = useMemo(
    () =>
      popoutState
        ? {
            resourceId: popoutState.target.resourceId,
            sha256: popoutState.target.sha256,
            sizeBytes: popoutState.target.sizeBytes,
            kind: popoutState.target.kind as "artifact",
            ...(popoutState.target.mediaType === undefined
              ? {}
              : { mediaType: popoutState.target.mediaType }),
            label: popoutState.target.title,
          }
        : undefined,
    [popoutState],
  );

  const theme = popoutState?.target.theme ?? "system";
  const palette = popoutState?.target.palette ?? "moon";
  const usesIframe =
    popoutState?.target.protocol === "html-artifact" || popoutState?.target.protocol === "mcp-app";

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.palette = palette;
  }, [theme, palette]);

  const returnLabel = locale === "zh-CN" ? "返回主窗口" : "Return to app";
  const pinLabel =
    locale === "zh-CN"
      ? popoutState?.alwaysOnTop
        ? "取消置顶"
        : "窗口置顶"
      : popoutState?.alwaysOnTop
        ? "Unpin window"
        : "Keep on top";
  const closeLabel = locale === "zh-CN" ? "关闭窗口" : "Close window";
  const emptyLabel =
    locale === "zh-CN"
      ? "卡片窗口不可用或已关闭。"
      : "This detached card is no longer available.";

  async function togglePin(): Promise<void> {
    if (!popoutState) return;
    const next = await cardsBridge.setAlwaysOnTop(windowId, !popoutState.alwaysOnTop);
    if (next) setPopoutState(next);
  }

  return (
    <AppLanguageProvider locale={locale}>
      <div
        className="card-popout-shell"
        data-ui-card-popout={windowId}
        data-ui-assistant-shell
        data-theme={theme}
        data-palette={palette}
        data-controls-visible={controlsVisible ? "true" : undefined}
      >
        <div
          className="card-popout-overlay"
          data-ui-card-popout-overlay
          role="toolbar"
          aria-label={popoutState?.target.title ?? "Wanex"}
        >
          <div className="card-popout-drag" aria-hidden="true" />
          <div
            className="card-popout-pill"
            onPointerEnter={() => setPillHovered(true)}
            onPointerLeave={() => setPillHovered(false)}
          >
            {popoutState ? (
              <>
                <button
                  type="button"
                  className="card-popout-button"
                  data-ui-card-popout-return
                  aria-label={returnLabel}
                  title={returnLabel}
                  onClick={() => void cardsBridge.returnToApp(windowId)}
                >
                  <CornerUpLeft size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="card-popout-button"
                  data-ui-card-popout-pin
                  aria-pressed={popoutState.alwaysOnTop}
                  aria-label={pinLabel}
                  title={pinLabel}
                  onClick={() => void togglePin()}
                >
                  <Pin size={14} aria-hidden="true" />
                </button>
              </>
            ) : null}
            <button
              type="button"
              className="card-popout-button"
              data-ui-card-popout-close
              aria-label={closeLabel}
              title={closeLabel}
              onClick={() => void cardsBridge.closePopout(windowId)}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        </div>
        <main
          className="card-popout-body"
          data-protocol={popoutState?.target.protocol}
          onPointerEnter={usesIframe ? undefined : () => setBodyHovered(true)}
          onPointerLeave={usesIframe ? undefined : () => setBodyHovered(false)}
        >
          {popoutState === undefined ? null : popoutState === null || !cardInteraction || !cardResource ? (
            <p className="card-popout-empty">{emptyLabel}</p>
          ) : (
            <CardInteractionContext.Provider value={cardInteraction}>
              {popoutState.target.protocol === "mcp-app" ? (
                <McpAppCard
                  client={client}
                  sessionId={popoutState.target.sessionId}
                  resource={cardResource}
                  expanded
                  detached
                  onHoverChange={handleIframeHover}
                />
              ) : popoutState.target.protocol === "html-artifact" ? (
                <HtmlArtifactCard
                  client={client}
                  sessionId={popoutState.target.sessionId}
                  resource={cardResource}
                  expanded
                  detached
                  onHoverChange={handleIframeHover}
                />
              ) : (
                <A2uiCard
                  client={client}
                  sessionId={popoutState.target.sessionId}
                  resource={cardResource}
                  expanded
                  detached
                />
              )}
            </CardInteractionContext.Provider>
          )}
        </main>
      </div>
    </AppLanguageProvider>
  );
}
