import { RollingValue } from "../primitives/rolling-value.js";
import { MoonMark } from "../primitives/moon.js";

import { cx } from "../cx.js";
import { CSPProvider } from "@base-ui/react/csp-provider";
import { Popover } from "@base-ui/react/popover";
import { Database, Route } from "../icons/index.js";
import type { ReactNode } from "react";
import type { Snapshot } from "../../application/model.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { usePortalContainer } from "../primitives/portal.js";
import styles from "./statistics.module.css";
import { ContextCompactionControl, useContextCompaction } from "./context-compaction-control.js";
import { useContextCompressionMotion } from "./use-context-compression-motion.js";
import type { Client } from "../../client/contracts.js";

type Statistics = NonNullable<Snapshot["conversation"]["operation"]>["statistics"];
type ContextUsage = NonNullable<NonNullable<Statistics>["contextUsage"]>;

interface StatisticsProps {
  readonly statistics: Statistics | undefined;
  readonly client?: Client | undefined; readonly sessionId?: string | undefined; readonly busy?: boolean | undefined;
  readonly onSnapshot?: ((snapshot: Snapshot) => void) | undefined;
  readonly reserveSpace?: boolean | undefined;
}
export function ConversationStatistics(props: StatisticsProps): ReactNode {
  const compaction = useContextCompaction({ ...props, enabled: (props.statistics?.providerInvocations ?? 0) > 0 });
  return <ConversationStatisticsView {...props} compaction={compaction}/>;
}
export function ConversationStatisticsView({ statistics, reserveSpace = false, compaction }: StatisticsProps & { compaction: ReturnType<typeof useContextCompaction> }): ReactNode {
  const { t, i18n } = useAppTranslation("statistics");
  const container = usePortalContainer();
  if (statistics === undefined || statistics.providerInvocations === 0)
    return reserveSpace ? <div className={styles.slot} data-ui-statistics-slot /> : null;
  const number = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 });
  const compact = new Intl.NumberFormat(i18n.language, { notation: "compact", maximumFractionDigits: 1 });
  const formatDuration = (milliseconds: number) => {
    const seconds = milliseconds / 1000;
    return seconds < 60 ? t("seconds", { value: number.format(seconds) })
      : t("minutesSeconds", { minutes: number.format(Math.floor(seconds / 60)), seconds: number.format(seconds % 60) });
  };
  const fields = [
    ["input", statistics.inputTokens, false],
    ["cacheRead", statistics.cacheReadTokens, true], ["cacheWrite", statistics.cacheWriteTokens, true],
    ["output", statistics.outputTokens, false], ["reasoning", statistics.reasoningTokens, true],
  ] as const;
  const rate = statistics.decodeDurationMs !== undefined && statistics.decodeDurationMs > 0 && statistics.decodeTokens !== undefined
    ? statistics.decodeTokens * 1000 / statistics.decodeDurationMs : undefined;
  const totalTokens = statistics.totalTokens;
  const cacheHit = statistics.cacheInputTokens !== undefined && statistics.cacheInputTokens > 0 && statistics.cacheReadTokens !== undefined
    ? formatCacheHit(statistics.cacheReadTokens, statistics.cacheInputTokens, i18n.language) : undefined;
  const hasUsage = fields.some(([, value]) => value !== undefined);
  const context = statistics.contextUsage;
  const contextLimit = context?.contextWindowTokens ?? context?.inputTokenCeiling;
  const contextPercent = context !== undefined && contextLimit !== undefined && contextLimit > 0
    ? context.inputTokens / contextLimit * 100 : undefined;
  return <div className={styles.slot} data-ui-statistics-slot><CSPProvider disableStyleElements><div className={styles.status} data-ui-conversation-statistics>
    <Popover.Root>
      <Popover.Trigger openOnHover delay={250} closeDelay={120} className={styles.trigger} aria-label={t("performanceTitle")} data-ui-statistics-trigger="performance">
        <span><Route size={13} aria-hidden="true" /><RollingValue>{t("counts", { turns: t("runs", { count: statistics.turns }), steps: t("steps", { count: statistics.steps }) })}</RollingValue></span>
        {rate === undefined ? null : <span className={styles.rate}><RollingValue>{`${number.format(rate)} tok/s`}</RollingValue></span>}
      </Popover.Trigger>
      <Popover.Portal container={container}>
        <Popover.Positioner side="top" sideOffset={8} align="center" collisionPadding={12} className={styles.positioner}>
          <Popover.Popup className={styles.popup} initialFocus={false} data-ui-statistics-details>
            <Popover.Title className={styles.title}>{t("performanceTitle")}</Popover.Title>
            <dl>
              <div><dt>{t("runCount")}</dt><dd>{number.format(statistics.turns)}</dd></div>
              <div><dt>{t("stepCount")}</dt><dd>{number.format(statistics.steps)}</dd></div>
              {rate === undefined ? null : <div><dt>{t("rate")}</dt><dd>{t("perSecond", { value: number.format(rate) })}</dd></div>}
              {statistics.ttftDurationMs === undefined || !statistics.ttftSteps ? null : <div><dt>{t("ttft")}</dt><dd>{t("seconds", { value: number.format(statistics.ttftDurationMs / statistics.ttftSteps / 1000) })}</dd></div>}
              {statistics.durationMs === undefined ? null : <div><dt>{t("duration")}</dt><dd>{formatDuration(statistics.durationMs)}</dd></div>}
              {statistics.toolDurationMs === undefined ? null : <div><dt>{t("toolDuration")}</dt><dd>{formatDuration(statistics.toolDurationMs)}</dd></div>}
            </dl>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
    {!hasUsage ? null : <Popover.Root>
      <Popover.Trigger openOnHover delay={250} closeDelay={120} className={styles.trigger} aria-label={t("usageTitle")} data-ui-statistics-trigger="usage">
        <span><Database size={13} aria-hidden="true" />{totalTokens === undefined ? t("usageTitle") : <RollingValue>{t("totalShort", { value: compact.format(totalTokens) })}</RollingValue>}</span>
        {cacheHit === undefined ? null : <span className={styles.cache}>{t("cacheHitShort", { value: cacheHit })}</span>}
      </Popover.Trigger>
      <Popover.Portal container={container}>
        <Popover.Positioner side="top" sideOffset={8} align="center" collisionPadding={12} className={styles.positioner}>
          <Popover.Popup className={styles.popup} initialFocus={false} data-ui-statistics-details>
            <Popover.Title className={styles.title}>{t("usageTitle")}</Popover.Title>
            <dl>
              {totalTokens === undefined ? null : <div><dt>{t("total")}</dt><dd>{t("tokens", { value: number.format(totalTokens) })}</dd></div>}
              {fields.map(([label, value, subset]) => value === undefined ? null : <div key={label} data-ui-usage-subset={subset || undefined}><dt>{t(label)}</dt><dd>{t("tokens", { value: number.format(value) })}</dd></div>)}
              {cacheHit === undefined ? null : <div className={styles.cacheHitRow}><dt>{t("cacheHit")}</dt><dd>{cacheHit}%</dd></div>}
            </dl>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>}
    {context === undefined || contextLimit === undefined || contextPercent === undefined ? null : <Popover.Root>
      <Popover.Trigger openOnHover delay={250} closeDelay={120} className={styles.trigger} aria-label={compaction.working ? compaction.label : t("contextTitle")} data-ui-statistics-trigger="context">
        <span><ContextMoon key={contextLimit} percent={contextPercent} working={compaction.working} />{compaction.working ? <span className={styles.shimmer}>{compaction.label}</span> : compaction.result?.state === "failed" ? t("compactFailedShort") : <RollingValue>{t("contextShort", { value: number.format(Math.min(100, contextPercent)) })}</RollingValue>}</span>
      </Popover.Trigger>
      <Popover.Portal container={container}>
        <Popover.Positioner side="top" sideOffset={8} align="center" collisionPadding={12} className={styles.positioner}>
          <Popover.Popup className={cx(styles.popup, styles.contextPopup)} initialFocus={false} data-ui-statistics-details>
            <div className={styles.contextHeading}>
              <ContextMoon percent={contextPercent} size={40} />
              <div className={styles.contextSummary}>
                <Popover.Title className={styles.contextPercent} aria-label={t("contextHeading", { value: number.format(Math.min(100, contextPercent)) })}>
                  {number.format(Math.min(100, contextPercent))}<small>%</small>
                </Popover.Title>
                <div className={styles.contextCapacity}>{t("contextUsedCapacity", { used: compact.format(context.inputTokens), limit: compact.format(contextLimit) })}</div>
              </div>
            </div>
            <ContextCompositionBar key={contextLimit} context={context} percent={contextPercent} operationId={compaction.result?.operationId} succeeded={compaction.result?.state === "succeeded"} working={compaction.working} />
            <div className={styles.contextRows}>
              {([
                ["system", context.systemPromptTokens],
                ["tools", context.toolDefinitionTokens],
                ["messages", context.conversationTokens],
              ] as const).map(([kind, tokens]) => <div key={kind} className={styles.contextRow} data-ui-context-part={kind}>
                <span className={cx(styles.contextSwatch, contextTone(kind))} data-ui-context-swatch={kind} aria-hidden="true" />
                <span className={styles.contextLabel}>{t(kind === "tools" ? "toolDefinitions" : kind === "messages" ? "messages" : "systemPrompt")}</span>
                <span className={styles.contextAmount}>{t("approximateTokens", { value: compact.format(tokens) })}</span>
                <span className={styles.contextShare}>{number.format(context.inputTokens > 0 ? tokens / context.inputTokens * 100 : 0)}%</span>
              </div>)}
            </div>
            <ContextCompactionControl controller={compaction}>{null}</ContextCompactionControl>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>}
  </div></CSPProvider></div>;
}

function ContextMoon({ percent, size = 12, working = false }: { readonly percent: number; readonly size?: 12 | 40; readonly working?: boolean }): ReactNode {
  const bounded = Math.max(0, Math.min(100, percent));
  return <span data-ui-context-moon={bounded}><MoonMark state={working ? "working" : "usage"} {...(working ? {} : { phase: bounded / 100 })} size={size}/></span>;
}

function ContextCompositionBar({ context, percent, operationId, succeeded, working }: {
  readonly context: ContextUsage;
  readonly percent: number;
  readonly operationId: string | undefined;
  readonly succeeded: boolean;
  readonly working: boolean;
}): ReactNode {
  const ref = useContextCompressionMotion(context.inputTokens, operationId, succeeded, working);
  const total = Math.max(1, context.systemPromptTokens + context.toolDefinitionTokens + context.conversationTokens);
  const boundedPercent = Math.max(0, Math.min(100, percent));
  const segments = ([
    ["system", context.systemPromptTokens],
    ["tools", context.toolDefinitionTokens],
    ["messages", context.conversationTokens],
  ] as const).map(([kind, tokens]) => ({ kind, width: boundedPercent * tokens / total }));
  return <div ref={ref} className={styles.contextBar} aria-hidden="true" data-ui-context-composition>
    {segments.map(({ kind, width }) => <span
      key={kind}
      className={cx(styles.contextBarSegment, contextTone(kind))}
      style={{ width: `${width}%` }}
      data-ui-context-segment={kind}
    />)}
  </div>;
}

function contextTone(kind: "system" | "tools" | "messages"): string {
  return (kind === "tools" ? styles.contextPartTools
    : kind === "messages" ? styles.contextPartMessages
      : styles.contextPartSystem) ?? "";
}

// A partial cache hit must never round to 100%. Match dsh's minimum useful precision.
function formatCacheHit(read: number, input: number, locale: string): string {
  const percent = read === input ? 100 : Math.min(99.99999999999999, read / input * 100);
  let precision = 1;
  while (read < input && Math.round(percent * 10 ** precision) / 10 ** precision >= 100 && precision < 14) precision++;
  return new Intl.NumberFormat(locale, { maximumFractionDigits: precision }).format(percent);
}
