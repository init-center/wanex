import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  HTML_ARTIFACT_MAX_BYTES,
  buildHtmlArtifactSrcDoc,
  formatHtmlArtifactActionSubmission,
  formatHtmlArtifactTextFallback,
  type A2uiJsonValue,
} from "@wanex/assistant/ui-cards";
import type { Client } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import type { ResourcePresentation } from "../resources/card.js";
import { fetchVerifiedResourceText } from "../resources/fetch-verified.js";
import { resourceResultKey, useOpenResult } from "../resources/results.js";
import {
  cardHeightCacheKey,
  cardPayloadCacheKey,
  cardStateCacheKey,
  deleteCachedCardPayload,
  getCachedCardPayload,
  getCachedCardState,
  setCachedCardPayload,
  setCachedCardState,
} from "./card-cache.js";
import { useCardInteraction } from "./card-context.js";
import { CardFrame } from "./card-frame.js";
import { useSandboxIframeBridge } from "./use-sandbox-iframe-bridge.js";
import styles from "./sandbox-card.module.css";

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
  const [feedback, setFeedback] = useState<string | undefined>(undefined);
  const mountedOwnerRef = useRef<object | undefined>(owner);

  useEffect(() => {
    mountedOwnerRef.current = owner;
    return () => {
      if (mountedOwnerRef.current === owner) mountedOwnerRef.current = undefined;
    };
  }, [owner]);

  useEffect(() => {
    const cached = getCachedCardPayload<string>(client, payloadKey);
    if (cached !== undefined) {
      setLoadState((previous) =>
        previous.owner === owner && previous.html === cached ? previous : { owner, html: cached },
      );
      return;
    }
    const abort = new AbortController();
    setLoadState({});
    setFeedback(undefined);
    void (async () => {
      try {
        const { text: html, sizeBytes } = await fetchVerifiedResourceText({
          client,
          resourceId: resource.resourceId,
          sha256: resource.sha256,
          sizeBytes: resource.sizeBytes,
          maxBytes: HTML_ARTIFACT_MAX_BYTES,
          resourceKind: resource.kind,
          mediaType: resource.mediaType,
          sessionId,
          signal: abort.signal,
        });
        setCachedCardPayload(client, payloadKey, html, sizeBytes);
        if (!abort.signal.aborted) setLoadState({ owner, html });
      } catch {
        if (!abort.signal.aborted) setLoadState({ owner, error: t("cardLoadFailed") });
      }
    })();
    return () => {
      abort.abort();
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
  const summaryText = useMemo(
    () => (html !== undefined ? formatHtmlArtifactTextFallback(title, html) : undefined),
    [title, html],
  );

  const latestRef = useRef({
    client,
    stateKey,
    interaction,
    sessionId,
    title,
    detached,
    t,
    owner,
  });
  latestRef.current = {
    client,
    stateKey,
    interaction,
    sessionId,
    title,
    detached,
    t,
    owner,
  };

  // Strict minimal bridge: delivers verified HTML to /assets/card-sandbox.html and accepts only hover, resize, state & emit.
  // Zero tool invocation, zero external navigation, zero host APIs.
  const bridge = useSandboxIframeBridge({
    client,
    owner,
    ready: html !== undefined,
    heightKey,
    expanded,
    detached,
    defaultScrollableWhenUnmeasured: false,
    ...(onHoverChange === undefined ? {} : { onHoverChange }),
    buildDocumentHtml: (liveTokens) => {
      const savedState = getCachedCardState<A2uiJsonValue>(
        latestRef.current.client,
        latestRef.current.stateKey,
      );
      return buildHtmlArtifactSrcDoc(html!, liveTokens, savedState, {
        scrollable: latestRef.current.detached,
      });
    },
    onMessage: (event, { reportHeight }) => {
      const record = event.data as {
        readonly type?: unknown;
        readonly height?: unknown;
        readonly action?: unknown;
        readonly payload?: unknown;
        readonly state?: unknown;
      };
      if (record.type === "wanex.card.resize") {
        if (typeof record.height === "number" && Number.isFinite(record.height)) {
          reportHeight(record.height);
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
          owner: submitOwner,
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
          .then(() => {
            if (mountedOwnerRef.current === submitOwner) {
              setFeedback(currentT("cardActionSubmitted", { label: action }));
            }
          })
          .catch(() => {
            if (mountedOwnerRef.current === submitOwner) {
              setFeedback(currentT("cardActionFailed"));
            }
          });
      }
    },
  });

  return (
    <CardFrame
      protocol="html-artifact"
      title={title}
      expanded={expanded}
      detached={detached}
      bleed
      hovered={bridge.iframeHovered}
      loading={html === undefined && !current.error}
      {...(current.error === undefined ? {} : { error: current.error })}
      onRetry={() => {
        deleteCachedCardPayload(client, payloadKey);
        bridge.resetForRetry();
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
            ref={bridge.iframeRef}
            className={styles.iframe}
            data-ready={bridge.iframeReady ? "true" : undefined}
            title={title}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            src="/assets/card-sandbox.html"
            onLoad={bridge.onIframeLoad}
            style={detached ? undefined : { height: `${bridge.height}px` }}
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
