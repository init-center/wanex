import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  MCP_APP_MAX_BYTES,
  MCP_APP_PROTOCOL_VERSION,
  buildMcpAppSrcDoc,
  formatMcpAppTextFallback,
  formatMcpAppToolCallMessage,
  parseMcpAppCardDocument,
  type A2uiJsonValue,
  type McpAppCardDocument,
} from "@wanex/assistant/ui-cards";
import type { Client, PreparedResourceDelivery } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import type { ResourcePresentation } from "../resources/card.js";
import { resourceResultKey, useOpenResult } from "../resources/results.js";
import {
  cardHeightCacheKey,
  cardPayloadCacheKey,
  deleteCachedCardPayload,
  getCachedCardHeight,
  getCachedCardPayload,
  setCachedCardHeight,
  setCachedCardPayload,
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

export function McpAppCard({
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
  const { t, i18n } = useAppTranslation("resources");
  const openResult = useOpenResult();
  const interaction = useCardInteraction();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const sandboxWindowRef = useRef<Window | null>(null);
  const sandboxLoadedRef = useRef(false);
  const sentThemeKeyRef = useRef<string | undefined>(undefined);
  const sendDocumentRef = useRef<(() => void) | undefined>(undefined);
  const lastScrollableRef = useRef<boolean>(true);
  const rawHeightRef = useRef<number | undefined>(undefined);
  const readyRevealTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const onHoverChangeRef = useRef(onHoverChange);
  onHoverChangeRef.current = onHoverChange;
  const hoverHideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const payloadKey = cardPayloadCacheKey("mcp-app", sessionId, resource);
  const heightKey = cardHeightCacheKey("mcp-app", sessionId, resource, expanded);
  const owner = useMemo(
    () => ({}),
    [client, resource.resourceId, resource.sha256, resource.sizeBytes, resource.kind, resource.mediaType, sessionId],
  );
  const cachedDoc = getCachedCardPayload<McpAppCardDocument>(client, payloadKey);
  const [loadState, setLoadState] = useState<{
    readonly owner?: object;
    readonly doc?: McpAppCardDocument;
    readonly error?: string;
  }>(() => (cachedDoc !== undefined ? { owner, doc: cachedDoc } : {}));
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
    const cached = getCachedCardPayload<McpAppCardDocument>(client, payloadKey);
    if (cached !== undefined) {
      setLoadState((previous) =>
        previous.owner === owner && previous.doc === cached ? previous : { owner, doc: cached },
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
        if (resource.sizeBytes <= 0 || resource.sizeBytes > MCP_APP_MAX_BYTES) {
          throw new Error("MCP App bundle size out of bounds");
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
          throw new Error("MCP App evidence mismatch");
        }
        const response = await fetch(delivery.url, {
          signal: abort.signal,
          cache: "no-store",
          redirect: "error",
        });
        if (!response.ok || !response.body) throw new Error("MCP App payload unavailable");
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        try {
          while (true) {
            const next = await reader.read();
            if (next.done) break;
            size += next.value.byteLength;
            if (size > resource.sizeBytes || size > MCP_APP_MAX_BYTES) {
              throw new Error("MCP App payload exceeds declared size");
            }
            chunks.push(next.value);
          }
        } finally {
          await reader.cancel().catch(() => {});
          reader.releaseLock();
        }
        if (size !== resource.sizeBytes) throw new Error("MCP App payload incomplete");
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
        if (digest !== resource.sha256) throw new Error("MCP App digest mismatch");
        const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        const doc = parseMcpAppCardDocument(text);
        setCachedCardPayload(client, payloadKey, doc, size);
        if (!abort.signal.aborted) setLoadState({ owner, doc });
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
    readonly doc?: McpAppCardDocument;
    readonly error?: string;
  } =
    loadState.owner === owner
      ? loadState
      : cachedDoc !== undefined
        ? { owner, doc: cachedDoc }
        : {};
  const doc = current.doc;
  const themeTokens = useLunarSandboxTheme();
  const ownerRef = useRef(owner);
  if (ownerRef.current !== owner) {
    ownerRef.current = owner;
    sandboxLoadedRef.current = false;
    sandboxWindowRef.current = null;
    sentThemeKeyRef.current = undefined;
    lastScrollableRef.current = true;
    rawHeightRef.current = undefined;
  }

  const latestRef = useRef({
    client,
    heightKey,
    interaction,
    sessionId,
    themeTokens,
    language: i18n.language,
    expanded,
    detached,
    t,
  });
  latestRef.current = {
    client,
    heightKey,
    interaction,
    sessionId,
    themeTokens,
    language: i18n.language,
    expanded,
    detached,
    t,
  };

  // Official MCP Apps (ext-apps) JSON-RPC 2.0 postMessage host bridge + dedicated sandbox document loader.
  // Builds the sandbox document at delivery time using live committed DOM theme tokens so pre-commit renders never freeze a stale theme.
  useEffect(() => {
    if (!doc) return;
    const postToApp = (payload: Record<string, unknown>) => {
      const win = iframeRef.current?.contentWindow ?? sandboxWindowRef.current;
      if (win) sandboxWindowRef.current = win;
      win?.postMessage(payload, "*");
    };
    const scheduleRevealFallback = () => {
      clearTimeout(readyRevealTimer.current);
      readyRevealTimer.current = setTimeout(() => setIframeReady(true), READY_REVEAL_FALLBACK_MS);
    };
    const sendDocument = () => {
      if (sandboxLoadedRef.current) return;
      const win = iframeRef.current?.contentWindow ?? sandboxWindowRef.current;
      if (!win) return;
      const liveTokens = readLunarSandboxTheme();
      sandboxWindowRef.current = win;
      sandboxLoadedRef.current = true;
      sentThemeKeyRef.current = sandboxThemeKey(liveTokens);
      win.postMessage({ type: "wanex.sandbox.load", html: buildMcpAppSrcDoc(doc.html, liveTokens) }, "*");
      scheduleRevealFallback();
    };
    sendDocumentRef.current = sendDocument;
    if (sandboxLoadedRef.current) {
      const liveTokens = readLunarSandboxTheme();
      sentThemeKeyRef.current = sandboxThemeKey(liveTokens);
      postToApp({ type: "wanex.sandbox.theme", tokens: liveTokens });
      postToApp({ type: "wanex.sandbox.scroll", scrollable: lastScrollableRef.current });
      postToApp({ type: "wanex.sandbox.visibility", hidden: false });
      setIframeReady(true);
    }
    const hostContext = () => {
      const { themeTokens: currentTokens, language, expanded: currentExpanded } = latestRef.current;
      return {
        theme: currentTokens.theme,
        locale: language,
        displayMode: currentExpanded ? "fullscreen" : "inline",
        styles: {
          variables: {
            "--wanex-bg": currentTokens.bg,
            "--wanex-surface": currentTokens.surface,
            "--wanex-text": currentTokens.text,
            "--wanex-text-muted": currentTokens.textMuted,
            "--wanex-accent": currentTokens.accent,
            "--wanex-line": currentTokens.line,
          },
        },
      };
    };

    const onMessage = (event: MessageEvent) => {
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
      const rpc = msg as {
        readonly jsonrpc?: unknown;
        readonly id?: string | number;
        readonly method?: unknown;
        readonly params?: unknown;
      };
      if (rpc.jsonrpc !== "2.0" || typeof rpc.method !== "string") return;

      const reply = (result: unknown) => {
        if (rpc.id !== undefined) postToApp({ jsonrpc: "2.0", id: rpc.id, result });
      };
      const replyError = (code: number, message: string) => {
        if (rpc.id !== undefined) {
          postToApp({ jsonrpc: "2.0", id: rpc.id, error: { code, message } });
        }
      };

      const {
        client: currentClient,
        interaction: currentInteraction,
        sessionId: currentSessionId,
        t: currentT,
      } = latestRef.current;

      switch (rpc.method) {
        case "ui/initialize": {
          reply({
            protocolVersion: MCP_APP_PROTOCOL_VERSION,
            hostInfo: { name: "Wanex", version: "1.0.0" },
            hostCapabilities: { openLinks: {}, serverTools: {} },
            hostContext: hostContext(),
          });
          return;
        }
        case "ui/notifications/initialized": {
          postToApp({
            jsonrpc: "2.0",
            method: "ui/notifications/tool-input",
            params: { arguments: doc.toolInput },
          });
          postToApp({
            jsonrpc: "2.0",
            method: "ui/notifications/tool-result",
            params: doc.toolResult,
          });
          return;
        }
        case "ui/notifications/size-changed": {
          const params = rpc.params as { readonly height?: unknown } | undefined;
          if (typeof params?.height === "number" && Number.isFinite(params.height)) {
            const raw = Math.round(params.height);
            rawHeightRef.current = raw;
            const next = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, raw));
            const needsScroll = latestRef.current.detached || raw > MAX_HEIGHT;
            if (needsScroll !== lastScrollableRef.current) {
              lastScrollableRef.current = needsScroll;
              postToApp({ type: "wanex.sandbox.scroll", scrollable: needsScroll });
            }
            setHeight(next);
            setCachedCardHeight(latestRef.current.client, latestRef.current.heightKey, next);
            clearTimeout(readyRevealTimer.current);
            setIframeReady(true);
          }
          return;
        }
        case "ui/message": {
          const params = rpc.params as { readonly content?: unknown; readonly text?: unknown } | undefined;
          const text = extractUiMessageText(params);
          if (!text || !currentInteraction || !currentSessionId || currentInteraction.conversationBusy) {
            replyError(-32000, "Conversation cannot accept app messages right now");
            return;
          }
          if (
            currentInteraction.activeSessionId !== undefined &&
            currentInteraction.activeSessionId !== currentSessionId
          ) {
            replyError(-32000, "Card belongs to an inactive conversation");
            return;
          }
          void Promise.resolve(currentInteraction.submitCardMessage(text, currentSessionId))
            .then(() => {
              setFeedback(currentT("cardActionSubmitted", { label: doc.title }));
              reply({ isError: false });
            })
            .catch(() => {
              setFeedback(currentT("cardActionFailed"));
              replyError(-32000, "Failed to submit message");
            });
          return;
        }
        case "ui/open-link": {
          const params = rpc.params as { readonly url?: unknown } | undefined;
          const url = typeof params?.url === "string" ? params.url.trim() : "";
          if (!isSafeExternalUrl(url) || !currentClient.openExternalUrl) {
            replyError(-32602, "Invalid or disallowed external URL");
            return;
          }
          void currentClient
            .openExternalUrl(url)
            .then(() => reply({ isError: false }))
            .catch(() => replyError(-32000, "Could not open external URL"));
          return;
        }
        case "tools/call": {
          const params = rpc.params as
            | { readonly name?: unknown; readonly arguments?: unknown }
            | undefined;
          const toolName = typeof params?.name === "string" ? params.name.trim() : "";
          if (!toolName || !currentInteraction || !currentSessionId || currentInteraction.conversationBusy) {
            replyError(-32000, "Tool call cannot be submitted right now");
            return;
          }
          if (
            currentInteraction.activeSessionId !== undefined &&
            currentInteraction.activeSessionId !== currentSessionId
          ) {
            replyError(-32000, "Card belongs to an inactive conversation");
            return;
          }
          const args =
            typeof params?.arguments === "object" &&
            params.arguments !== null &&
            !Array.isArray(params.arguments)
              ? (params.arguments as Record<string, A2uiJsonValue>)
              : undefined;
          const text = formatMcpAppToolCallMessage({
            appTitle: doc.title,
            serverId: doc.serverId,
            toolName,
            ...(args === undefined ? {} : { arguments: args }),
          });
          void Promise.resolve(currentInteraction.submitCardMessage(text, currentSessionId))
            .then(() => {
              setFeedback(currentT("cardActionSubmitted", { label: toolName }));
              reply({ content: [{ type: "text", text: "Queued through Wanex permission policy." }] });
            })
            .catch(() => {
              setFeedback(currentT("cardActionFailed"));
              replyError(-32000, "Failed to queue tool request");
            });
          return;
        }
        default: {
          if (rpc.id !== undefined) replyError(-32601, `Unsupported MCP App method: ${rpc.method}`);
        }
      }
    };

    window.addEventListener("message", onMessage);
    return () => {
      sendDocumentRef.current = undefined;
      window.removeEventListener("message", onMessage);
      clearTimeout(hoverHideTimer.current);
      clearTimeout(readyRevealTimer.current);
      if (sandboxLoadedRef.current) {
        postToApp({ type: "wanex.sandbox.visibility", hidden: true });
      }
      setIframeHovered(false);
      onHoverChangeRef.current?.(false);
    };
  }, [doc, owner]);

  // Outer-document exit guard: any parent-window pointermove or viewport exit means the cursor left the iframe.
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

  // Synchronize Lunar theme/locale changes to active MCP App iframe without reloading it
  useEffect(() => {
    if (!doc || !sandboxLoadedRef.current) return;
    const win = iframeRef.current?.contentWindow ?? sandboxWindowRef.current;
    const nextKey = sandboxThemeKey(themeTokens);
    if (nextKey !== sentThemeKeyRef.current) {
      sentThemeKeyRef.current = nextKey;
      win?.postMessage({ type: "wanex.sandbox.theme", tokens: themeTokens }, "*");
    }
    win?.postMessage(
      {
        jsonrpc: "2.0",
        method: "ui/notifications/host-context-changed",
        params: {
          theme: themeTokens.theme,
          locale: i18n.language,
          displayMode: expanded ? "fullscreen" : "inline",
        },
      },
      "*",
    );
  }, [doc, themeTokens, i18n.language, expanded]);

  // Synchronize detached/overflow scroll mode without reloading the MCP App iframe.
  useEffect(() => {
    if (!doc || !sandboxLoadedRef.current) return;
    const needsScroll =
      detached || rawHeightRef.current === undefined || rawHeightRef.current > MAX_HEIGHT;
    if (needsScroll !== lastScrollableRef.current) {
      lastScrollableRef.current = needsScroll;
      iframeRef.current?.contentWindow?.postMessage(
        { type: "wanex.sandbox.scroll", scrollable: needsScroll },
        "*",
      );
    }
  }, [doc, detached]);

  const title = doc?.title ?? resource.label ?? t("cardProtocolMcpApp");
  const summaryText = useMemo(() => (doc ? formatMcpAppTextFallback(doc) : undefined), [doc]);

  return (
    <CardFrame
      protocol="mcp-app"
      title={title}
      {...(doc ? { subtitle: `${doc.serverId} · ${doc.toolName}` } : {})}
      expanded={expanded}
      detached={detached}
      bleed
      hovered={iframeHovered}
      loading={!doc && !current.error}
      {...(current.error === undefined ? {} : { error: current.error })}
      onRetry={() => {
        deleteCachedCardPayload(client, payloadKey);
        sandboxLoadedRef.current = false;
        sandboxWindowRef.current = null;
        sentThemeKeyRef.current = undefined;
        lastScrollableRef.current = true;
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
              protocol: "mcp-app" as const,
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
      {doc ? (
        <div
          className={styles["sandbox-wrap"]}
          data-detached={detached ? "true" : undefined}
          data-ui-mcp-app={doc.resourceUri}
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

function extractUiMessageText(
  params: { readonly content?: unknown; readonly text?: unknown } | undefined,
): string | undefined {
  if (!params) return undefined;
  if (typeof params.text === "string" && params.text.trim()) {
    return params.text.trim().slice(0, 4_000);
  }
  if (Array.isArray(params.content)) {
    const parts = params.content
      .map((item) =>
        typeof item === "object" &&
        item !== null &&
        (item as { readonly type?: unknown }).type === "text" &&
        typeof (item as { readonly text?: unknown }).text === "string"
          ? (item as { readonly text: string }).text.trim()
          : "",
      )
      .filter(Boolean);
    if (parts.length > 0) return parts.join("\n").slice(0, 4_000);
  }
  return undefined;
}

function isSafeExternalUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}
