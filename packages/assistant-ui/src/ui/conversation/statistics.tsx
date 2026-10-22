import { CSPProvider } from "@base-ui/react/csp-provider";
import { Popover } from "@base-ui/react/popover";
import { Database, Gauge } from "lucide-react";
import type { ReactNode } from "react";
import type { Snapshot } from "../../application/model.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { classes } from "../classes.js";
import { usePortalContainer } from "../primitives/portal.js";
import styles from "./statistics.module.css";

type Statistics = NonNullable<Snapshot["conversation"]["operation"]>["statistics"];
type ContextUsage = NonNullable<NonNullable<Statistics>["contextUsage"]>;

export function ConversationStatistics({ statistics }: { readonly statistics: Statistics | undefined }): ReactNode {
  const { t, i18n } = useAppTranslation("statistics");
  const container = usePortalContainer();
  if (statistics === undefined || statistics.providerInvocations === 0) return null;
  const number = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 });
  const compact = new Intl.NumberFormat(i18n.language, { notation: "compact", maximumFractionDigits: 1 });
  const fields = [
    ["input", statistics.inputTokens], ["output", statistics.outputTokens], ["reasoning", statistics.reasoningTokens],
    ["cacheRead", statistics.cacheReadTokens], ["cacheWrite", statistics.cacheWriteTokens],
  ] as const;
  const rate = statistics.decodeDurationMs !== undefined && statistics.decodeDurationMs > 0 && statistics.decodeTokens !== undefined
    ? statistics.decodeTokens * 1000 / statistics.decodeDurationMs : undefined;
  const totalTokens = statistics.inputTokens !== undefined && statistics.outputTokens !== undefined
    ? statistics.inputTokens + statistics.outputTokens : undefined;
  const cacheHit = statistics.inputTokens !== undefined && statistics.inputTokens > 0 && statistics.cacheReadTokens !== undefined
    ? statistics.cacheReadTokens / statistics.inputTokens * 100 : undefined;
  const hasUsage = fields.some(([, value]) => value !== undefined);
  const coverage = statistics.reportedInvocations < statistics.providerInvocations
    ? <p className={styles.coverage}>{t("coverage", { reported: statistics.reportedInvocations, total: statistics.providerInvocations })}</p>
    : null;
  const context = statistics.contextUsage;
  const contextLimit = context?.contextWindowTokens ?? context?.inputTokenCeiling;
  const contextPercent = context !== undefined && contextLimit !== undefined && contextLimit > 0
    ? context.inputTokens / contextLimit * 100 : undefined;
  return <CSPProvider disableStyleElements><div className={styles.status} data-ui-conversation-statistics>
    <Popover.Root>
      <Popover.Trigger openOnHover delay={250} closeDelay={120} className={styles.trigger} aria-label={t("performanceTitle")} data-ui-statistics-trigger="performance">
        <span><Gauge size={14} aria-hidden="true" />{t("counts", { turns: statistics.turns, steps: statistics.steps })}</span>
        {rate === undefined ? null : <span className={styles.rate}>{number.format(rate)} tok/s</span>}
      </Popover.Trigger>
      <Popover.Portal container={container}>
        <Popover.Positioner side="top" sideOffset={8} align="center" collisionPadding={12} className={styles.positioner}>
          <Popover.Popup className={styles.popup} initialFocus={false} data-ui-statistics-details>
            <Popover.Title className={styles.title}>{t("performanceTitle")}</Popover.Title>
            {coverage}
            <dl>
              {statistics.durationMs === undefined ? null : <div><dt>{t("duration")}</dt><dd>{t("seconds", { value: number.format(statistics.durationMs / 1000) })}</dd></div>}
              {statistics.toolDurationMs === undefined ? null : <div><dt>{t("toolDuration")}</dt><dd>{t("seconds", { value: number.format(statistics.toolDurationMs / 1000) })}</dd></div>}
              {statistics.ttftDurationMs === undefined || statistics.ttftSteps === undefined ? null : <div><dt>{t("ttft")}</dt><dd>{t("seconds", { value: number.format(statistics.ttftDurationMs / statistics.ttftSteps / 1000) })}</dd></div>}
              {rate === undefined ? null : <div><dt>{t("rate")}</dt><dd>{t("perSecond", { value: number.format(rate) })}</dd></div>}
            </dl>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
    {!hasUsage ? null : <Popover.Root>
      <Popover.Trigger openOnHover delay={250} closeDelay={120} className={styles.trigger} aria-label={t("usageTitle")} data-ui-statistics-trigger="usage">
        <span><Database size={14} aria-hidden="true" />{totalTokens === undefined ? t("usageTitle") : t("tokens", { value: compact.format(totalTokens) })}</span>
        {cacheHit === undefined ? null : <span className={styles.cache}>{t("cacheHitShort", { value: number.format(cacheHit) })}</span>}
      </Popover.Trigger>
      <Popover.Portal container={container}>
        <Popover.Positioner side="top" sideOffset={8} align="center" collisionPadding={12} className={styles.positioner}>
          <Popover.Popup className={styles.popup} initialFocus={false} data-ui-statistics-details>
            <Popover.Title className={styles.title}>{t("usageTitle")}</Popover.Title>
            {coverage}
            <dl>
              {totalTokens === undefined ? null : <div><dt>{t("total")}</dt><dd>{t("tokens", { value: number.format(totalTokens) })}</dd></div>}
              {fields.map(([label, value]) => value === undefined ? null : <div key={label}><dt>{t(label)}</dt><dd>{t("tokens", { value: number.format(value) })}</dd></div>)}
              {cacheHit === undefined ? null : <div><dt>{t("cacheHit")}</dt><dd>{number.format(cacheHit)}%</dd></div>}
            </dl>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>}
    {context === undefined || contextLimit === undefined || contextPercent === undefined ? null : <Popover.Root>
      <Popover.Trigger openOnHover delay={250} closeDelay={120} className={styles.trigger} aria-label={t("contextTitle")} data-ui-statistics-trigger="context">
        <span><ContextRing percent={contextPercent} />{t("contextShort", { value: number.format(Math.min(100, contextPercent)) })}</span>
      </Popover.Trigger>
      <Popover.Portal container={container}>
        <Popover.Positioner side="top" sideOffset={8} align="center" collisionPadding={12} className={styles.positioner}>
          <Popover.Popup className={styles.popup} initialFocus={false} data-ui-statistics-details>
            <div className={styles.contextHeading}>
              <Popover.Title className={styles.title}>{t("contextHeading", { value: number.format(Math.min(100, contextPercent)) })}</Popover.Title>
              <span>{t("contextCapacity", { used: compact.format(context.inputTokens), limit: compact.format(contextLimit) })}</span>
            </div>
            <ContextCompositionBar context={context} percent={contextPercent} />
            <div className={styles.contextRows}>
              {([
                ["system", context.systemPromptTokens],
                ["tools", context.toolDefinitionTokens],
                ["messages", context.conversationTokens],
              ] as const).map(([kind, tokens]) => <div key={kind} className={styles.contextRow} data-ui-context-part={kind}>
                <span className={classes(`${styles.contextSwatch} ${contextTone(kind)}`)} data-ui-context-swatch={kind} aria-hidden="true" />
                <span className={styles.contextLabel}>{t(kind === "tools" ? "toolDefinitions" : kind === "messages" ? "messages" : "systemPrompt")}</span>
                <span className={styles.contextAmount}>{t("approximateTokens", { value: compact.format(tokens) })}</span>
              </div>)}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>}
  </div></CSPProvider>;
}

function ContextRing({ percent }: { readonly percent: number }): ReactNode {
  const bounded = Math.max(0, Math.min(100, percent));
  const circumference = 2 * Math.PI * 5.5;
  return <svg className={styles.contextRing} viewBox="0 0 14 14" width="14" height="14" aria-hidden="true" data-ui-context-ring={bounded}>
    <circle className={styles.contextRingTrack} cx="7" cy="7" r="5.5" />
    <circle
      className={styles.contextRingValue}
      cx="7"
      cy="7"
      r="5.5"
      pathLength={circumference}
      strokeDasharray={`${circumference * bounded / 100} ${circumference}`}
      transform="rotate(-90 7 7)"
    />
  </svg>;
}

function ContextCompositionBar({ context, percent }: {
  readonly context: ContextUsage;
  readonly percent: number;
}): ReactNode {
  const total = Math.max(1, context.systemPromptTokens + context.toolDefinitionTokens + context.conversationTokens);
  const boundedPercent = Math.max(0, Math.min(100, percent));
  const segments = ([
    ["system", context.systemPromptTokens],
    ["tools", context.toolDefinitionTokens],
    ["messages", context.conversationTokens],
  ] as const)
    .map(([kind, tokens]) => ({ kind, width: boundedPercent * tokens / total }))
    .filter(({ width }) => width > 0);
  return <div className={styles.contextBar} aria-hidden="true" data-ui-context-composition>
    {segments.map(({ kind, width }) => <span
      key={kind}
      className={classes(`${styles.contextBarSegment} ${contextTone(kind)}`)}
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
