import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import {
  A2UI_MAX_BYTES,
  extractA2uiSummaryEntries,
  formatA2uiActionSubmission,
  formatA2uiTextFallback,
  interpolateA2uiText,
  parseA2uiCardDocument,
  resolveA2uiChartData,
  resolveA2uiDataPath,
  setA2uiDataPath,
  type A2uiButtonNode,
  type A2uiCardDocument,
  type A2uiComponentNode,
  type A2uiJsonValue as JsonValue,
  type A2uiTableNode,
  type A2uiTabsNode,
} from "@wanex/assistant/ui-cards";
import type { Client, PreparedResourceDelivery } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { Check } from "../icons/index.js";
import { Select as LunarSelect } from "../primitives/select.js";
import { Switch as LunarSwitch } from "../primitives/switch.js";
import type { ResourcePresentation } from "../resources/card.js";
import { resourceResultKey, useOpenResult } from "../resources/results.js";
import { A2uiChart } from "./a2ui-chart.js";
import {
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
import styles from "./a2ui-card.module.css";

export function A2uiCard({
  client,
  resource,
  sessionId,
  expanded = false,
  detached = false,
}: {
  readonly client: Client;
  readonly resource: ResourcePresentation;
  readonly sessionId?: string;
  readonly expanded?: boolean;
  readonly detached?: boolean;
}): ReactNode {
  const { t } = useAppTranslation("resources");
  const openResult = useOpenResult();
  const interaction = useCardInteraction();
  const payloadKey = cardPayloadCacheKey("a2ui", sessionId, resource);
  const stateKey = cardStateCacheKey("a2ui", sessionId, resource);
  const owner = useMemo(
    () => ({}),
    [client, resource.resourceId, resource.sha256, resource.sizeBytes, resource.kind, resource.mediaType, sessionId],
  );
  const cachedDoc = getCachedCardPayload<A2uiCardDocument>(client, payloadKey);
  const [loadState, setLoadState] = useState<{
    readonly owner?: object;
    readonly doc?: A2uiCardDocument;
    readonly error?: string;
  }>(() => (cachedDoc !== undefined ? { owner, doc: cachedDoc } : {}));
  const [attempt, setAttempt] = useState(0);
  const [dataModel, setDataModel] = useState<Record<string, JsonValue>>(
    () =>
      getCachedCardState<Record<string, JsonValue>>(client, stateKey) ??
      cachedDoc?.dataModel ??
      {},
  );
  const [submittingAction, setSubmittingAction] = useState<string | undefined>(undefined);
  const [submittedOnceLocally, setSubmittedOnceLocally] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<string | undefined>(undefined);

  useEffect(() => {
    const cached = getCachedCardPayload<A2uiCardDocument>(client, payloadKey);
    if (cached !== undefined) {
      setLoadState((previous) =>
        previous.owner === owner && previous.doc === cached ? previous : { owner, doc: cached },
      );
      setDataModel(
        getCachedCardState<Record<string, JsonValue>>(client, stateKey) ?? cached.dataModel,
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
    setActionFeedback(undefined);
    void (async () => {
      try {
        if (!client.prepareResourceDelivery) {
          throw new Error("Resource delivery unavailable");
        }
        if (resource.sizeBytes <= 0 || resource.sizeBytes > A2UI_MAX_BYTES) {
          throw new Error("A2UI card size out of bounds");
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
          throw new Error("Card resource evidence mismatch");
        }
        const response = await fetch(delivery.url, {
          signal: abort.signal,
          cache: "no-store",
          redirect: "error",
        });
        if (!response.ok || !response.body) {
          throw new Error("Card payload unavailable");
        }
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        try {
          while (true) {
            const next = await reader.read();
            if (next.done) break;
            size += next.value.byteLength;
            if (size > resource.sizeBytes || size > A2UI_MAX_BYTES) {
              throw new Error("Card payload exceeds declared size");
            }
            chunks.push(next.value);
          }
        } finally {
          await reader.cancel().catch(() => {});
          reader.releaseLock();
        }
        if (size !== resource.sizeBytes) {
          throw new Error("Card payload incomplete");
        }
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
        if (digest !== resource.sha256) {
          throw new Error("Card digest mismatch");
        }
        const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        const doc = parseA2uiCardDocument(text);
        setCachedCardPayload(client, payloadKey, doc, size);
        if (!abort.signal.aborted) {
          setDataModel(
            getCachedCardState<Record<string, JsonValue>>(client, stateKey) ?? doc.dataModel,
          );
          setLoadState({ owner, doc });
        }
      } catch {
        if (!abort.signal.aborted) {
          setLoadState({ owner, error: t("cardLoadFailed") });
        }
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
    stateKey,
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
    readonly doc?: A2uiCardDocument;
    readonly error?: string;
  } =
    loadState.owner === owner
      ? loadState
      : cachedDoc !== undefined
        ? { owner, doc: cachedDoc }
        : {};
  const doc = current.doc;
  const title = doc?.title ?? resource.label ?? t("format.card");
  const componentMap = useMemo(
    () => new Map(doc?.components.map((node) => [node.id, node]) ?? []),
    [doc],
  );
  const summaryText = useMemo(
    () => (doc ? formatA2uiTextFallback(doc, dataModel) : undefined),
    [doc, dataModel],
  );

  const hasOnceButton = useMemo(
    () => doc?.components.some((node) => node.type === "Button" && node.once === true) ?? false,
    [doc],
  );
  const durablySubmitted =
    doc !== undefined &&
    interaction?.submittedCardKeys !== undefined &&
    (interaction.submittedCardKeys.has(`resource:${resource.resourceId}`) ||
      interaction.submittedCardKeys.has(`surface:${doc.surfaceId}:${doc.title}`));
  const committed = hasOnceButton && (submittedOnceLocally || durablySubmitted);

  const canSubmit =
    !committed &&
    Boolean(interaction) &&
    sessionId !== undefined &&
    (interaction?.activeSessionId === undefined || interaction.activeSessionId === sessionId) &&
    !interaction?.conversationBusy &&
    submittingAction === undefined;

  async function handleAction(button: A2uiButtonNode): Promise<void> {
    if (!doc || !interaction || !sessionId || !canSubmit) return;
    setSubmittingAction(button.id);
    setActionFeedback(undefined);
    try {
      const summary = extractA2uiSummaryEntries(doc, dataModel, {
        yes: t("cardBoolYes"),
        no: t("cardBoolNo"),
      });
      const submission = formatA2uiActionSubmission({
        cardTitle: doc.title,
        surfaceId: doc.surfaceId,
        resourceId: resource.resourceId,
        action: button.action,
        buttonLabel: button.label,
        ...(button.once === undefined ? {} : { once: button.once }),
        ...(button.payload === undefined ? {} : { payload: button.payload }),
        summary,
        dataModel,
      });
      await interaction.submitCardMessage(submission, sessionId);
      if (button.once === true) {
        setSubmittedOnceLocally(true);
      }
      setActionFeedback(t("cardActionSubmitted", { label: button.label }));
    } catch {
      setActionFeedback(t("cardActionFailed"));
    } finally {
      setSubmittingAction(undefined);
    }
  }

  function updatePath(path: string, value: JsonValue): void {
    if (committed) return;
    setDataModel((prev) => {
      const next = setA2uiDataPath(prev, path, value);
      setCachedCardState(client, stateKey, next);
      return next;
    });
  }

  return (
    <CardFrame
      protocol="a2ui"
      title={title}
      {...(doc?.subtitle === undefined ? {} : { subtitle: doc.subtitle })}
      expanded={expanded}
      detached={detached}
      loading={!doc && !current.error}
      {...(current.error === undefined ? {} : { error: current.error })}
      onRetry={() => {
        deleteCachedCardPayload(client, payloadKey);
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
              protocol: "a2ui" as const,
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
          data-ui-a2ui-surface={doc.surfaceId}
          data-ui-a2ui-committed={committed ? "true" : undefined}
          data-ui-resource={resource.resourceId}
          data-ui-resource-sha256={resource.sha256}
        >
          {title ? (
            <header className={styles["card-heading"]}>
              <h4 className={styles["card-title"]}>{title}</h4>
              {doc.subtitle ? <p className={styles["card-subtitle"]}>{doc.subtitle}</p> : null}
            </header>
          ) : null}
          <A2uiNodeView
            nodeId={doc.rootId}
            componentMap={componentMap}
            dataModel={dataModel}
            onUpdatePath={updatePath}
            onAction={handleAction}
            canSubmit={canSubmit}
            committed={committed}
            submittingAction={submittingAction}
          />
          {actionFeedback ? (
            <p role="status" className={styles["action-feedback"]} data-ui-card-feedback>
              {actionFeedback}
            </p>
          ) : null}
        </div>
      ) : null}
    </CardFrame>
  );
}

function A2uiNodeView({
  nodeId,
  componentMap,
  dataModel,
  onUpdatePath,
  onAction,
  canSubmit,
  committed,
  submittingAction,
}: {
  readonly nodeId: string;
  readonly componentMap: ReadonlyMap<string, A2uiComponentNode>;
  readonly dataModel: Record<string, JsonValue>;
  readonly onUpdatePath: (path: string, value: JsonValue) => void;
  readonly onAction: (button: A2uiButtonNode) => void;
  readonly canSubmit: boolean;
  readonly committed: boolean;
  readonly submittingAction: string | undefined;
}): ReactNode {
  const { t } = useAppTranslation("resources");
  const node = componentMap.get(nodeId);
  if (!node) return null;

  const renderChild = (childId: string) => (
    <A2uiNodeView
      key={childId}
      nodeId={childId}
      componentMap={componentMap}
      dataModel={dataModel}
      onUpdatePath={onUpdatePath}
      onAction={onAction}
      canSubmit={canSubmit}
      committed={committed}
      submittingAction={submittingAction}
    />
  );

  switch (node.type) {
    case "Stack":
    case "Row":
    case "Column": {
      const dir = node.type === "Row" ? "row" : node.type === "Column" ? "column" : (node.direction ?? "column");
      const gapClass = styles[`gap-${node.gap ?? "sm"}`];
      const justify =
        node.justify === "between"
          ? "space-between"
          : node.justify === "end"
            ? "flex-end"
            : node.justify === "center"
              ? "center"
              : undefined;
      const align =
        node.align === "end"
          ? "flex-end"
          : node.align === "start"
            ? "flex-start"
            : node.align;
      return (
        <div
          className={`${styles.stack} ${gapClass}`}
          data-dir={dir}
          data-wrap={node.wrap ? "true" : undefined}
          style={{
            ...(justify ? { justifyContent: justify } : {}),
            ...(align ? { alignItems: align } : {}),
          }}
        >
          {node.children.map(renderChild)}
        </div>
      );
    }
    case "Grid": {
      const gapClass = styles[`gap-${node.gap ?? "sm"}`];
      return (
        <div
          className={`${styles.grid} ${gapClass}`}
          style={{ ["--a2ui-cols" as string]: String(node.columns ?? 2) }}
        >
          {node.children.map(renderChild)}
        </div>
      );
    }
    case "Card":
      return (
        <div className={styles.subcard} data-tone={node.tone}>
          {node.title ? (
            <h5 className={styles["subcard-title"]}>{interpolateA2uiText(node.title, dataModel)}</h5>
          ) : null}
          {node.subtitle ? (
            <p className={styles["subcard-subtitle"]}>{interpolateA2uiText(node.subtitle, dataModel)}</p>
          ) : null}
          {node.children.map(renderChild)}
        </div>
      );
    case "Tabs":
      return (
        <A2uiTabsView
          node={node}
          dataModel={dataModel}
          onUpdatePath={onUpdatePath}
          renderChild={renderChild}
        />
      );
    case "Divider":
      return (
        <div className={styles.divider} role="separator">
          {node.label ? <span>{interpolateA2uiText(node.label, dataModel)}</span> : null}
        </div>
      );
    case "Text": {
      const bound = node.bind ? resolveA2uiDataPath(dataModel, node.bind) : undefined;
      const text =
        bound !== undefined && bound !== null
          ? formatScalar(bound)
          : node.text !== undefined
            ? interpolateA2uiText(node.text, dataModel)
            : "";
      const toneClass = node.tone && node.tone !== "neutral" ? styles[`tone-${node.tone}`] : "";
      return (
        <p className={`${styles.text} ${toneClass}`} data-variant={node.variant ?? "body"}>
          {text}
        </p>
      );
    }
    case "Metric": {
      const bound = node.bind ? resolveA2uiDataPath(dataModel, node.bind) : undefined;
      const val =
        bound !== undefined && bound !== null
          ? formatScalar(bound)
          : node.value !== undefined
            ? String(node.value)
            : "—";
      const deltaClass =
        node.deltaTone && node.deltaTone !== "neutral" ? styles[`tone-${node.deltaTone}`] : "";
      return (
        <div className={styles.metric} data-ui-a2ui-metric={node.id}>
          <span className={styles["metric-label"]}>{interpolateA2uiText(node.label, dataModel)}</span>
          <div className={styles["metric-value-row"]}>
            <span className={styles["metric-value"]}>{val}</span>
            {node.unit ? <span className={styles["metric-unit"]}>{node.unit}</span> : null}
            {node.delta ? (
              <span className={`${styles["metric-delta"]} ${deltaClass}`}>
                {interpolateA2uiText(node.delta, dataModel)}
              </span>
            ) : null}
          </div>
          {node.caption ? (
            <span className={styles["metric-caption"]}>
              {interpolateA2uiText(node.caption, dataModel)}
            </span>
          ) : null}
        </div>
      );
    }
    case "Badge": {
      const bound = node.bind ? resolveA2uiDataPath(dataModel, node.bind) : undefined;
      const text =
        bound !== undefined && bound !== null
          ? formatScalar(bound)
          : node.label
            ? interpolateA2uiText(node.label, dataModel)
            : "";
      return (
        <span className={styles.badge} data-tone={node.tone ?? "neutral"}>
          {text}
        </span>
      );
    }
    case "Table":
      return <A2uiTableView node={node} dataModel={dataModel} />;
    case "Chart":
      return (
        <A2uiChart
          chartType={node.chartType}
          {...(node.title === undefined ? {} : { title: interpolateA2uiText(node.title, dataModel) })}
          points={resolveA2uiChartData(node, dataModel)}
          {...(node.unit === undefined ? {} : { unit: node.unit })}
          {...(node.height === undefined ? {} : { height: node.height })}
        />
      );
    case "TextField":
      return <A2uiTextFieldView node={node} dataModel={dataModel} disabled={committed} onUpdatePath={onUpdatePath} />;
    case "Select":
      return <A2uiSelectView node={node} dataModel={dataModel} disabled={committed} onUpdatePath={onUpdatePath} />;
    case "Checkbox":
    case "Toggle":
      return <A2uiCheckboxView node={node} dataModel={dataModel} disabled={committed} onUpdatePath={onUpdatePath} />;
    case "Slider":
      return <A2uiSliderView node={node} dataModel={dataModel} disabled={committed} onUpdatePath={onUpdatePath} />;
    case "Button": {
      const boundDisabled = node.disabledBind
        ? Boolean(resolveA2uiDataPath(dataModel, node.disabledBind))
        : false;
      const isCommittedOnce = committed && node.once === true;
      const disabled = boundDisabled || !canSubmit;
      return (
        <button
          type="button"
          className={styles.button}
          data-variant={node.variant ?? "secondary"}
          data-ui-a2ui-button={node.action}
          data-committed={isCommittedOnce ? "true" : undefined}
          disabled={disabled}
          onClick={() => onAction(node)}
        >
          {isCommittedOnce ? (
            <>
              <Check size={14} aria-hidden="true" />
              <span>{t("cardActionCommitted", { label: node.label })}</span>
            </>
          ) : submittingAction === node.id ? (
            `${node.label}…`
          ) : (
            node.label
          )}
        </button>
      );
    }
  }
}

function A2uiTabsView({
  node,
  dataModel,
  onUpdatePath,
  renderChild,
}: {
  readonly node: A2uiTabsNode;
  readonly dataModel: Record<string, JsonValue>;
  readonly onUpdatePath: (path: string, value: JsonValue) => void;
  readonly renderChild: (childId: string) => ReactNode;
}): ReactNode {
  const defaultId = node.defaultTab ?? node.tabs[0]?.id ?? "";
  const [localTab, setLocalTab] = useState(defaultId);
  const boundTab = node.bind ? resolveA2uiDataPath(dataModel, node.bind) : undefined;
  const activeId =
    typeof boundTab === "string" && node.tabs.some((tab) => tab.id === boundTab)
      ? boundTab
      : node.tabs.some((tab) => tab.id === localTab)
        ? localTab
        : defaultId;
  const activeTab = node.tabs.find((tab) => tab.id === activeId) ?? node.tabs[0];

  function selectTab(id: string): void {
    setLocalTab(id);
    if (node.bind) onUpdatePath(node.bind, id);
  }

  return (
    <div className={styles.tabs} data-ui-a2ui-tabs={node.id}>
      <div className={styles["tab-list"]} role="tablist">
        {node.tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            className={styles.tab}
            aria-selected={tab.id === activeTab?.id}
            onClick={() => selectTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {activeTab ? <div role="tabpanel">{renderChild(activeTab.childId)}</div> : null}
    </div>
  );
}

function A2uiTableView({
  node,
  dataModel,
}: {
  readonly node: A2uiTableNode;
  readonly dataModel: Record<string, JsonValue>;
}): ReactNode {
  const { t } = useAppTranslation("resources");
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<string | undefined>(undefined);
  const [sortAsc, setSortAsc] = useState(true);

  const rawRows = node.rowsBind ? resolveA2uiDataPath(dataModel, node.rowsBind) : node.rows;
  const rows = useMemo(() => {
    const source = Array.isArray(rawRows)
      ? rawRows.filter(
          (item): item is Record<string, JsonValue> =>
            typeof item === "object" && item !== null && !Array.isArray(item),
        )
      : [];
    const normalizedQuery = query.trim().toLowerCase();
    const filtered = normalizedQuery
      ? source.filter((row) =>
          node.columns.some((col) => formatScalar(row[col.key] ?? "").toLowerCase().includes(normalizedQuery)),
        )
      : source;
    if (!sortKey) return filtered.slice(0, node.maxRows ?? 100);
    const sorted = [...filtered].sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      let cmp: number;
      if (typeof av === "number" && typeof bv === "number") {
        cmp = av - bv;
      } else {
        cmp = formatScalar(av ?? "").localeCompare(formatScalar(bv ?? ""), undefined, {
          numeric: true,
        });
      }
      return sortAsc ? cmp : -cmp;
    });
    return sorted.slice(0, node.maxRows ?? 100);
  }, [rawRows, query, sortKey, sortAsc, node.columns, node.maxRows]);

  function toggleSort(key: string): void {
    if (sortKey === key) {
      setSortAsc((prev) => !prev);
    } else {
      setSortKey(key);
      setSortAsc(true);
    }
  }

  return (
    <div className={styles["table-wrap"]} data-ui-a2ui-table={node.id}>
      {node.searchable ? (
        <input
          type="search"
          className={styles["table-search"]}
          value={query}
          placeholder={t("cardTableSearch")}
          aria-label={t("cardTableSearch")}
          onChange={(event) => setQuery(event.target.value)}
        />
      ) : null}
      <div className={styles["table-scroll"]}>
        {rows.length === 0 ? (
          <p className={styles["table-empty"]}>{node.emptyText ?? t("cardTableEmpty")}</p>
        ) : (
          <table className={styles.table}>
            <thead>
              <tr>
                {node.columns.map((col) => (
                  <th
                    key={col.key}
                    style={col.align ? { textAlign: col.align } : undefined}
                  >
                    {col.sortable !== false ? (
                      <button
                        type="button"
                        className={styles["sort-button"]}
                        onClick={() => toggleSort(col.key)}
                      >
                        <span>{col.label}</span>
                        {sortKey === col.key ? <span aria-hidden="true">{sortAsc ? "↑" : "↓"}</span> : null}
                      </button>
                    ) : (
                      col.label
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {node.columns.map((col) => (
                    <td key={col.key} style={col.align ? { textAlign: col.align } : undefined}>
                      {formatScalar(row[col.key] ?? "")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function A2uiTextFieldView({
  node,
  dataModel,
  disabled,
  onUpdatePath,
}: {
  readonly node: Extract<A2uiComponentNode, { readonly type: "TextField" }>;
  readonly dataModel: Record<string, JsonValue>;
  readonly disabled: boolean;
  readonly onUpdatePath: (path: string, value: JsonValue) => void;
}): ReactNode {
  const inputId = useId();
  const raw = resolveA2uiDataPath(dataModel, node.bind);
  const value = raw === undefined || raw === null ? "" : formatScalar(raw);
  const handleChange = (next: string) => {
    if (node.inputType === "number") {
      const parsed = next === "" ? "" : Number(next);
      onUpdatePath(node.bind, typeof parsed === "number" && Number.isFinite(parsed) ? parsed : next);
    } else {
      onUpdatePath(node.bind, next);
    }
  };
  return (
    <div className={styles.field}>
      <label htmlFor={inputId} className={styles["field-label"]}>
        <span>{node.label}</span>
      </label>
      {node.multiline ? (
        <textarea
          id={inputId}
          className={styles.textarea}
          value={value}
          disabled={disabled}
          placeholder={node.placeholder}
          onChange={(event) => handleChange(event.target.value)}
        />
      ) : (
        <input
          id={inputId}
          type={node.inputType ?? "text"}
          className={styles.input}
          value={value}
          disabled={disabled}
          placeholder={node.placeholder}
          onChange={(event) => handleChange(event.target.value)}
        />
      )}
      {node.helperText ? <span className={styles.helper}>{node.helperText}</span> : null}
    </div>
  );
}

function A2uiSelectView({
  node,
  dataModel,
  disabled,
  onUpdatePath,
}: {
  readonly node: Extract<A2uiComponentNode, { readonly type: "Select" }>;
  readonly dataModel: Record<string, JsonValue>;
  readonly disabled: boolean;
  readonly onUpdatePath: (path: string, value: JsonValue) => void;
}): ReactNode {
  const raw = resolveA2uiDataPath(dataModel, node.bind);
  const value = typeof raw === "string" ? raw : raw !== undefined && raw !== null ? String(raw) : "";
  return (
    <div className={styles.field}>
      <span className={styles["field-label"]}>{node.label}</span>
      <LunarSelect
        name={node.id}
        label={node.label}
        options={node.options}
        value={value}
        disabled={disabled}
        {...(node.placeholder === undefined ? {} : { placeholder: node.placeholder })}
        onValueChange={(next) => onUpdatePath(node.bind, next)}
      />
    </div>
  );
}

function A2uiCheckboxView({
  node,
  dataModel,
  disabled,
  onUpdatePath,
}: {
  readonly node: Extract<A2uiComponentNode, { readonly type: "Checkbox" | "Toggle" }>;
  readonly dataModel: Record<string, JsonValue>;
  readonly disabled: boolean;
  readonly onUpdatePath: (path: string, value: JsonValue) => void;
}): ReactNode {
  const inputId = useId();
  const checked = Boolean(resolveA2uiDataPath(dataModel, node.bind));
  if (node.type === "Toggle") {
    return (
      <label
        htmlFor={inputId}
        className={styles["check-row"]}
        data-control="toggle"
        data-disabled={disabled ? "true" : undefined}
      >
        <span className={styles["check-copy"]}>
          <span>{node.label}</span>
          {node.description ? <span className={styles.helper}>{node.description}</span> : null}
        </span>
        <LunarSwitch
          id={inputId}
          checked={checked}
          disabled={disabled}
          onChange={(event) => onUpdatePath(node.bind, event.target.checked)}
        />
      </label>
    );
  }
  return (
    <label
      htmlFor={inputId}
      className={styles["check-row"]}
      data-control="checkbox"
      data-disabled={disabled ? "true" : undefined}
    >
      <input
        id={inputId}
        type="checkbox"
        className={styles["checkbox-input"]}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onUpdatePath(node.bind, event.target.checked)}
      />
      <span className={styles["check-copy"]}>
        <span>{node.label}</span>
        {node.description ? <span className={styles.helper}>{node.description}</span> : null}
      </span>
    </label>
  );
}

function A2uiSliderView({
  node,
  dataModel,
  disabled,
  onUpdatePath,
}: {
  readonly node: Extract<A2uiComponentNode, { readonly type: "Slider" }>;
  readonly dataModel: Record<string, JsonValue>;
  readonly disabled: boolean;
  readonly onUpdatePath: (path: string, value: JsonValue) => void;
}): ReactNode {
  const inputId = useId();
  const raw = resolveA2uiDataPath(dataModel, node.bind);
  const current = typeof raw === "number" && Number.isFinite(raw) ? raw : node.min;
  const clamped = Math.max(node.min, Math.min(node.max, current));
  const pct = ((clamped - node.min) / (node.max - node.min)) * 100;
  return (
    <div className={styles.field}>
      <label htmlFor={inputId} className={styles["field-label"]}>
        <span>{node.label}</span>
        <span className={styles["field-value"]}>
          {current}
          {node.unit ? ` ${node.unit}` : ""}
        </span>
      </label>
      <input
        id={inputId}
        type="range"
        className={styles.slider}
        style={{ ["--slider-pct" as string]: `${pct.toFixed(1)}%` }}
        min={node.min}
        max={node.max}
        step={node.step ?? 1}
        value={current}
        disabled={disabled}
        onChange={(event) => onUpdatePath(node.bind, Number(event.target.value))}
      />
    </div>
  );
}

function formatScalar(value: JsonValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}
