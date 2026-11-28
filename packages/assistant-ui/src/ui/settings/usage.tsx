import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { Snapshot, UsageSummary } from "../../application/model.js";
import type { Client } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { Download, Gauge, RefreshCw } from "../icons/index.js";
import { Segmented } from "../primitives/segmented.js";
import { StatusToast } from "../primitives/toast.js";
import type { DispatchAction } from "../shared/action.js";
import { rendererPreferences } from "../shared/renderer-preferences.js";
import { SettingsHeading } from "./heading.js";
import settingsStyles from "./styles.module.css";
import styles from "./usage.module.css";
import {
  downloadUsageCsv,
  estimateModelCostUsd,
  estimateSummaryCost,
  evaluateMonthlyBudget,
  formatCompactTokens,
  formatUsageSummaryCsv,
  formatUsd,
} from "./usage-pricing.js";

export type UsageRange = "today" | "7d" | "30d" | "all";

const DAY_MS = 86_400_000;

function computeSinceMs(range: UsageRange, nowMs: number): number | undefined {
  if (range === "all") return undefined;
  if (range === "today") {
    const now = new Date(nowMs);
    return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  }
  if (range === "7d") return nowMs - 7 * DAY_MS;
  return nowMs - 30 * DAY_MS;
}

function computeMonthStartMs(nowMs: number): number {
  const now = new Date(nowMs);
  return new Date(now.getFullYear(), now.getMonth(), 1).getTime();
}

export function UsageSection({
  client,
  snapshot,
  dispatch,
}: {
  readonly client: Client;
  readonly snapshot?: Snapshot;
  readonly dispatch?: DispatchAction;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  const tRef = useRef(t);
  tRef.current = t;
  const { t: controlsT } = useAppTranslation("controls");
  const [range, setRange] = useState<UsageRange>("30d");
  const [summary, setSummary] = useState<UsageSummary | undefined>(undefined);
  const [monthSummary, setMonthSummary] = useState<UsageSummary | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | undefined>(undefined);
  const [exported, setExported] = useState(false);
  const [editingBudget, setEditingBudget] = useState(false);
  const [budgetInput, setBudgetInput] = useState("");
  const [budgetError, setBudgetError] = useState<string>();
  const [savingBudget, setSavingBudget] = useState(false);
  const requestSeq = useRef(0);
  const controllerRef = useRef<AbortController | undefined>(undefined);
  const prefs = rendererPreferences(snapshot);
  const monthlyBudgetUsd = typeof prefs?.monthlyBudgetUsd === "number" ? prefs.monthlyBudgetUsd : undefined;

  const load = useCallback(
    async (targetRange: UsageRange) => {
      if (!client.readUsageSummary) {
        setLoading(false);
        return;
      }
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      const id = ++requestSeq.current;
      setLoading(true);
      setError(undefined);
      try {
        const nowMs = Date.now();
        const sinceMs = computeSinceMs(targetRange, nowMs);
        const monthStartMs = computeMonthStartMs(nowMs);
        const [rangeResult, monthResult] = await Promise.all([
          client.readUsageSummary(
            sinceMs === undefined ? {} : { sinceMs },
            { signal: controller.signal },
          ),
          monthlyBudgetUsd !== undefined
            ? client.readUsageSummary({ sinceMs: monthStartMs }, { signal: controller.signal }).catch(() => undefined)
            : Promise.resolve(undefined),
        ]);
        if (requestSeq.current !== id || controller.signal.aborted) return;
        setSummary(rangeResult.summary);
        if (monthResult !== undefined) setMonthSummary(monthResult.summary);
        setLoading(false);
      } catch (err) {
        if (requestSeq.current !== id || controller.signal.aborted) return;
        setError(err instanceof Error && err.message ? err.message : tRef.current("usageLoadFailed"));
        setLoading(false);
      }
    },
    [client, monthlyBudgetUsd],
  );

  useEffect(() => {
    void load(range);
    return () => {
      controllerRef.current?.abort();
    };
  }, [load, range]);

  const rangeOptions = useMemo(
    () => [
      { value: "today" as const, label: t("usageRangeToday") },
      { value: "7d" as const, label: t("usageRange7d") },
      { value: "30d" as const, label: t("usageRange30d") },
      { value: "all" as const, label: t("usageRangeAll") },
    ],
    [t],
  );

  const costSummary = useMemo(
    () => estimateSummaryCost(summary?.byModel ?? []),
    [summary],
  );
  const monthCostSummary = useMemo(
    () => (monthSummary === undefined ? undefined : estimateSummaryCost(monthSummary.byModel)),
    [monthSummary],
  );
  const budgetEval = useMemo(
    () =>
      monthCostSummary === undefined
        ? undefined
        : evaluateMonthlyBudget(monthCostSummary.totalUsd, monthlyBudgetUsd),
    [monthCostSummary, monthlyBudgetUsd],
  );

  async function saveBudget(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!dispatch || savingBudget) return;
    const parsed = Number.parseFloat(budgetInput.trim());
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 100_000) {
      setBudgetError(t("usageBudgetInvalid"));
      return;
    }
    const rounded = Math.round(parsed * 100) / 100;
    setSavingBudget(true);
    setBudgetError(undefined);
    try {
      const ok = await dispatch({
        type: "update-preferences",
        input: { preferences: { monthlyBudgetUsd: rounded } },
      });
      if (ok) setEditingBudget(false);
      else setBudgetError(t("usageBudgetSaveFailed"));
    } finally {
      setSavingBudget(false);
    }
  }

  async function clearBudget(): Promise<void> {
    if (!dispatch || savingBudget) return;
    setSavingBudget(true);
    setBudgetError(undefined);
    try {
      const ok = await dispatch({
        type: "update-preferences",
        input: { preferences: { monthlyBudgetUsd: null } },
      });
      if (ok) {
        setEditingBudget(false);
        setBudgetInput("");
      } else {
        setBudgetError(t("usageBudgetSaveFailed"));
      }
    } finally {
      setSavingBudget(false);
    }
  }

  const cacheHitRate = useMemo(() => {
    if (!summary) return undefined;
    const { inputTokens, cacheReadTokens } = summary.totals;
    if (cacheReadTokens <= 0) return 0;
    const denominator = Math.max(inputTokens, cacheReadTokens);
    if (denominator <= 0) return 0;
    return Math.min(100, Math.round((cacheReadTokens / denominator) * 100));
  }, [summary]);

  const maxDayTokens = useMemo(() => {
    if (!summary || summary.byDay.length === 0) return 0;
    let max = 0;
    for (const day of summary.byDay) {
      if (day.totalTokens > max) max = day.totalTokens;
    }
    return max;
  }, [summary]);

  return (
    <section className={styles["usage-section"]} data-ui-usage-settings>
      <SettingsHeading title={t("usage")} description={t("usageHint")}>
        <div className={styles["usage-heading-actions"]}>
          {summary && summary.totals.requests > 0 ? (
            <button
              type="button"
              className={settingsStyles["settings-quiet-action"]}
              data-ui-usage-export
              disabled={loading}
              onClick={() => {
                downloadUsageCsv(range, formatUsageSummaryCsv(summary));
                setExported(true);
              }}
            >
              <Download size={14} aria-hidden="true" />
              <span>{t("usageExportCsv")}</span>
            </button>
          ) : null}
          <button
            type="button"
            className={settingsStyles["settings-quiet-action"]}
            data-ui-usage-refresh
            disabled={loading}
            onClick={() => void load(range)}
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>{t("usageRefresh")}</span>
          </button>
        </div>
      </SettingsHeading>

      <div className={styles["usage-toolbar"]}>
        <Segmented
          label={t("usageRangeLabel")}
          value={range}
          options={rangeOptions}
          onChange={setRange}
        />
      </div>

      {dispatch ? (
        <div className={styles["usage-tray"]} data-ui-usage-budget data-tone={budgetEval?.tone}>
          <div className={styles["usage-card"]}>
            <div className={styles["usage-budget-head"]}>
              <div className={styles["usage-budget-copy"]}>
                <strong className={styles["usage-budget-title"]}>{t("usageBudgetTitle")}</strong>
                <span className={styles["usage-budget-hint"]}>
                  {budgetEval && monthCostSummary !== undefined && monthlyBudgetUsd !== undefined
                    ? t("usageBudgetProgress", {
                        spent: formatUsd(monthCostSummary.totalUsd),
                        limit: formatUsd(monthlyBudgetUsd),
                        percent: budgetEval.percent,
                      })
                    : t("usageBudgetHint")}
                </span>
              </div>
              {!editingBudget ? (
                <div className={styles["usage-heading-actions"]}>
                  {monthlyBudgetUsd !== undefined ? (
                    <>
                      <button
                        type="button"
                        className={settingsStyles["settings-quiet-action"]}
                        data-ui-usage-budget-edit
                        disabled={savingBudget}
                        onClick={() => {
                          setBudgetInput(String(monthlyBudgetUsd));
                          setBudgetError(undefined);
                          setEditingBudget(true);
                        }}
                      >
                        {t("usageBudgetEdit")}
                      </button>
                      <button
                        type="button"
                        className={settingsStyles["settings-quiet-action"]}
                        data-ui-usage-budget-clear
                        disabled={savingBudget}
                        onClick={() => void clearBudget()}
                      >
                        {t("usageBudgetClear")}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className={settingsStyles["settings-quiet-action"]}
                      data-ui-usage-budget-set
                      onClick={() => {
                        setBudgetInput("");
                        setBudgetError(undefined);
                        setEditingBudget(true);
                      }}
                    >
                      {t("usageBudgetSet")}
                    </button>
                  )}
                </div>
              ) : null}
            </div>

            {editingBudget ? (
              <form className={styles["usage-budget-form"]} onSubmit={(e) => void saveBudget(e)}>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max="100000"
                  className={styles["usage-budget-input"]}
                  value={budgetInput}
                  placeholder={t("usageBudgetPlaceholder")}
                  aria-label={t("usageBudgetTitle")}
                  data-ui-usage-budget-input
                  disabled={savingBudget}
                  onChange={(event) => {
                    setBudgetInput(event.target.value);
                    setBudgetError(undefined);
                  }}
                />
                <button
                  type="submit"
                  className={settingsStyles["settings-quiet-action"]}
                  data-ui-usage-budget-save
                  disabled={savingBudget}
                >
                  {t("usageBudgetSave")}
                </button>
                <button
                  type="button"
                  className={settingsStyles["settings-quiet-action"]}
                  disabled={savingBudget}
                  onClick={() => {
                    setEditingBudget(false);
                    setBudgetError(undefined);
                  }}
                >
                  {controlsT("cancel")}
                </button>
                {budgetError ? (
                  <p className={styles["usage-budget-error"]} role="alert">
                    {budgetError}
                  </p>
                ) : null}
              </form>
            ) : budgetEval ? (
              <div className={styles["usage-budget-meter"]}>
                <div
                  className={styles["usage-budget-track"]}
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.min(100, budgetEval.percent)}
                  aria-label={t("usageBudgetTitle")}
                >
                  <div
                    className={styles["usage-budget-fill"]}
                    data-tone={budgetEval.tone}
                    style={{ width: `${budgetEval.clampedPercent}%` }}
                  />
                </div>
                {budgetEval.tone === "exceeded" ? (
                  <p className={styles["usage-budget-alert"]} data-tone="exceeded" role="status" data-ui-usage-budget-alert>
                    {t("usageBudgetExceeded", { percent: budgetEval.percent })}
                  </p>
                ) : budgetEval.tone === "warn" ? (
                  <p className={styles["usage-budget-alert"]} data-tone="warn" role="status" data-ui-usage-budget-alert>
                    {t("usageBudgetApproaching", { percent: budgetEval.percent })}
                  </p>
                ) : null}
              </div>
            ) : null}
            {!editingBudget && budgetError ? (
              <p className={styles["usage-budget-error"]} role="alert">
                {budgetError}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      {error ? (
        <div className={styles["usage-error-bar"]} role="alert" data-ui-usage-error>
          <span>{t("usageLoadFailed")}</span>
          <button
            type="button"
            className={settingsStyles["settings-quiet-action"]}
            onClick={() => void load(range)}
          >
            {t("retry")}
          </button>
        </div>
      ) : null}

      {loading && summary === undefined ? (
        <div className={styles["usage-empty"]} data-ui-usage-loading>
          <span className={styles["usage-empty-mark"]}>
            <Gauge size={20} aria-hidden="true" />
          </span>
          <p>{t("usageLoading")}</p>
        </div>
      ) : summary !== undefined && summary.totals.requests === 0 ? (
        <div className={styles["usage-empty"]} data-ui-usage-empty>
          <span className={styles["usage-empty-mark"]}>
            <Gauge size={20} aria-hidden="true" />
          </span>
          <strong>{t("usageEmptyTitle")}</strong>
          <p>{t("usageEmptyHint")}</p>
        </div>
      ) : summary !== undefined ? (
        <>
          <div className={styles["usage-kpi-grid"]} data-ui-usage-kpis>
            <div className={styles["usage-kpi-card"]}>
              <span className={styles["usage-kpi-label"]}>{t("usageTotalTokens")}</span>
              <span className={styles["usage-kpi-value"]} data-ui-usage-total-tokens>
                {formatCompactTokens(summary.totals.totalTokens)}
              </span>
              <span className={styles["usage-kpi-sub"]}>
                {t("usageInputOutputSub", {
                  input: formatCompactTokens(summary.totals.inputTokens),
                  output: formatCompactTokens(summary.totals.outputTokens),
                })}
              </span>
            </div>

            <div className={styles["usage-kpi-card"]}>
              <span className={styles["usage-kpi-label"]}>{t("usageRequests")}</span>
              <span className={styles["usage-kpi-value"]} data-ui-usage-requests>
                {summary.totals.requests.toLocaleString()}
              </span>
              <span className={styles["usage-kpi-sub"]}>
                {t("usageSessionsCount", { count: summary.totals.sessions })}
              </span>
            </div>

            <div className={styles["usage-kpi-card"]}>
              <span className={styles["usage-kpi-label"]}>{t("usageCacheHit")}</span>
              <span className={styles["usage-kpi-value"]} data-ui-usage-cache-rate>
                {cacheHitRate === undefined ? "—" : `${cacheHitRate}%`}
              </span>
              <span className={styles["usage-kpi-sub"]}>
                {t("usageCacheReadSub", {
                  tokens: formatCompactTokens(summary.totals.cacheReadTokens),
                })}
              </span>
            </div>

            <div className={styles["usage-kpi-card"]}>
              <span className={styles["usage-kpi-label"]}>{t("usageEstimatedCost")}</span>
              <span className={styles["usage-kpi-value"]} data-ui-usage-estimated-cost>
                {costSummary.hasEstimate ? `~${formatUsd(costSummary.totalUsd)}` : "—"}
              </span>
              <span className={styles["usage-kpi-sub"]}>
                {costSummary.hasEstimate
                  ? costSummary.unpricedModels > 0
                    ? t("usageCostPartialSub", { count: costSummary.unpricedModels })
                    : t("usageCostReferenceSub")
                  : t("usageCostUnavailableSub")}
              </span>
            </div>
          </div>

          {summary.byDay.length > 0 ? (
            <div className={styles["usage-block"]} data-ui-usage-daily>
              <div className={styles["usage-block-head"]}>
                <h3 className={styles["usage-block-title"]}>{t("usageDailyActivity")}</h3>
                <div className={styles["usage-legend"]} aria-hidden="true">
                  <span className={styles["usage-legend-item"]}>
                    <span className={`${styles["usage-legend-dot"]} ${styles["usage-legend-dot-input"]}`} />
                    {t("usageInput")}
                  </span>
                  <span className={styles["usage-legend-item"]}>
                    <span className={`${styles["usage-legend-dot"]} ${styles["usage-legend-dot-output"]}`} />
                    {t("usageOutput")}
                  </span>
                </div>
              </div>
              <div className={styles["usage-tray"]}>
                <div className={styles["usage-card"]}>
                  <div className={styles["usage-chart-bars"]} role="img" aria-label={t("usageDailyActivity")}>
                    {summary.byDay.map((day) => {
                      const totalPct = maxDayTokens > 0 ? Math.max(2, Math.round((day.totalTokens / maxDayTokens) * 100)) : 0;
                      const denom = Math.max(1, day.inputTokens + day.outputTokens);
                      const inputShare = Math.round((day.inputTokens / denom) * 100);
                      const outputShare = 100 - inputShare;
                      return (
                        <div
                          key={day.day}
                          className={styles["usage-chart-col"]}
                          title={`${day.day} · ${formatCompactTokens(day.totalTokens)} (${day.requests})`}
                        >
                          <div className={styles["usage-chart-stack"]} style={{ height: `${totalPct}%` }}>
                            <div className={styles["usage-chart-seg-input"]} style={{ height: `${inputShare}%` }} />
                            <div className={styles["usage-chart-seg-output"]} style={{ height: `${outputShare}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className={styles["usage-chart-axis"]}>
                    <span>{summary.byDay[0]?.day}</span>
                    {summary.byDay.length > 2 ? (
                      <span>{summary.byDay[Math.floor(summary.byDay.length / 2)]?.day}</span>
                    ) : null}
                    {summary.byDay.length > 1 ? (
                      <span>{summary.byDay[summary.byDay.length - 1]?.day}</span>
                    ) : null}
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          <div className={styles["usage-block"]} data-ui-usage-models>
            <div className={styles["usage-block-head"]}>
              <h3 className={styles["usage-block-title"]}>{t("usageByModel")}</h3>
            </div>
            <div className={styles["usage-tray"]}>
              <div className={`${styles["usage-card"]} ${styles["usage-table-wrap"]}`}>
                <table className={styles["usage-table"]}>
                  <thead>
                    <tr>
                      <th scope="col">{t("usageModelCol")}</th>
                      <th scope="col">{t("usageRequestsCol")}</th>
                      <th scope="col">{t("usageInput")}</th>
                      <th scope="col">{t("usageOutput")}</th>
                      <th scope="col">{t("usageCacheRead")}</th>
                      <th scope="col">{t("usageTotal")}</th>
                      <th scope="col">{t("usageEstCostCol")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.byModel.map((row) => {
                      const cost = estimateModelCostUsd(row);
                      return (
                        <tr key={`${row.providerId}:${row.modelId}`}>
                          <td>
                            <div className={styles["usage-model-cell"]}>
                              <span className={styles["usage-model-name"]}>{row.modelId}</span>
                              <span className={styles["usage-provider-badge"]}>{row.providerId}</span>
                            </div>
                          </td>
                          <td>{row.requests.toLocaleString()}</td>
                          <td>{formatCompactTokens(row.inputTokens)}</td>
                          <td>{formatCompactTokens(row.outputTokens)}</td>
                          <td className={row.cacheReadTokens === 0 ? styles["usage-muted"] : undefined}>
                            {row.cacheReadTokens > 0 ? formatCompactTokens(row.cacheReadTokens) : "—"}
                          </td>
                          <td>{formatCompactTokens(row.totalTokens)}</td>
                          <td className={cost === undefined ? styles["usage-muted"] : undefined}>
                            {cost === undefined ? "—" : `~${formatUsd(cost)}`}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <p className={styles["usage-footnote"]}>{t("usageFootnote")}</p>
        </>
      ) : null}
      {exported ? (
        <StatusToast
          message={t("usageExported")}
          onDismiss={() => setExported(false)}
          dataAttr="data-ui-usage-status"
        />
      ) : null}
    </section>
  );
}
