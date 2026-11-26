import type { UsageSummary } from "../../application/model.js";

export type UsageModelBreakdown = UsageSummary["byModel"][number];

export interface ModelReferencePricing {
  /** USD per 1,000,000 uncached input tokens. */
  readonly inputPerMillionUsd: number;
  /** USD per 1,000,000 output tokens (including reasoning tokens). */
  readonly outputPerMillionUsd: number;
  /** USD per 1,000,000 cached input read tokens. */
  readonly cacheReadPerMillionUsd?: number;
  /** USD per 1,000,000 cache creation write tokens. */
  readonly cacheWritePerMillionUsd?: number;
}

interface PricingRule {
  readonly match: (modelId: string) => boolean;
  readonly pricing: ModelReferencePricing;
}

const LOCAL_PROVIDER_IDS = new Set(["ollama", "lmstudio", "vllm", "local", "llamacpp"]);

/**
 * Bundled reference USD-per-1M-token rates for major hosted model families.
 * Ordered from most specific to most general so narrower variants match first.
 * Unknown, custom, and local models deliberately return `undefined` rather than
 * inventing a price.
 */
const REFERENCE_PRICING_RULES: readonly PricingRule[] = [
  // OpenAI GPT-5 / o-series / GPT-4.1 / GPT-4o
  { match: (m) => m.startsWith("gpt-5-nano"), pricing: { inputPerMillionUsd: 0.05, outputPerMillionUsd: 0.4, cacheReadPerMillionUsd: 0.005 } },
  { match: (m) => m.startsWith("gpt-5-mini"), pricing: { inputPerMillionUsd: 0.25, outputPerMillionUsd: 2.0, cacheReadPerMillionUsd: 0.025 } },
  { match: (m) => m.startsWith("gpt-5"), pricing: { inputPerMillionUsd: 1.25, outputPerMillionUsd: 10.0, cacheReadPerMillionUsd: 0.125 } },
  { match: (m) => m.startsWith("gpt-4.1-nano"), pricing: { inputPerMillionUsd: 0.1, outputPerMillionUsd: 0.4, cacheReadPerMillionUsd: 0.025 } },
  { match: (m) => m.startsWith("gpt-4.1-mini"), pricing: { inputPerMillionUsd: 0.4, outputPerMillionUsd: 1.6, cacheReadPerMillionUsd: 0.1 } },
  { match: (m) => m.startsWith("gpt-4.1"), pricing: { inputPerMillionUsd: 2.0, outputPerMillionUsd: 8.0, cacheReadPerMillionUsd: 0.5 } },
  { match: (m) => m.startsWith("gpt-4o-mini"), pricing: { inputPerMillionUsd: 0.15, outputPerMillionUsd: 0.6, cacheReadPerMillionUsd: 0.075 } },
  { match: (m) => m.startsWith("gpt-4o"), pricing: { inputPerMillionUsd: 2.5, outputPerMillionUsd: 10.0, cacheReadPerMillionUsd: 1.25 } },
  { match: (m) => m.startsWith("o4-mini") || m.startsWith("o3-mini"), pricing: { inputPerMillionUsd: 1.1, outputPerMillionUsd: 4.4, cacheReadPerMillionUsd: 0.275 } },
  { match: (m) => m === "o3" || m.startsWith("o3-20"), pricing: { inputPerMillionUsd: 2.0, outputPerMillionUsd: 8.0, cacheReadPerMillionUsd: 0.5 } },
  { match: (m) => m === "o1" || m.startsWith("o1-20"), pricing: { inputPerMillionUsd: 15.0, outputPerMillionUsd: 60.0, cacheReadPerMillionUsd: 7.5 } },

  // Anthropic Claude 4 / 3.7 / 3.5
  { match: (m) => m.includes("claude-opus-4"), pricing: { inputPerMillionUsd: 15.0, outputPerMillionUsd: 75.0, cacheReadPerMillionUsd: 1.5, cacheWritePerMillionUsd: 18.75 } },
  { match: (m) => m.includes("claude-sonnet-4") || m.includes("claude-3-7-sonnet") || m.includes("claude-3.7-sonnet") || m.includes("claude-3-5-sonnet") || m.includes("claude-3.5-sonnet"), pricing: { inputPerMillionUsd: 3.0, outputPerMillionUsd: 15.0, cacheReadPerMillionUsd: 0.3, cacheWritePerMillionUsd: 3.75 } },
  { match: (m) => m.includes("claude-haiku-4") || m.includes("claude-3-5-haiku") || m.includes("claude-3.5-haiku"), pricing: { inputPerMillionUsd: 0.8, outputPerMillionUsd: 4.0, cacheReadPerMillionUsd: 0.08, cacheWritePerMillionUsd: 1.0 } },

  // Google Gemini 2.5 / 2.0
  { match: (m) => m.includes("gemini-2.5-pro"), pricing: { inputPerMillionUsd: 1.25, outputPerMillionUsd: 10.0, cacheReadPerMillionUsd: 0.3125 } },
  { match: (m) => m.includes("gemini-2.5-flash-lite"), pricing: { inputPerMillionUsd: 0.1, outputPerMillionUsd: 0.4, cacheReadPerMillionUsd: 0.025 } },
  { match: (m) => m.includes("gemini-2.5-flash"), pricing: { inputPerMillionUsd: 0.3, outputPerMillionUsd: 2.5, cacheReadPerMillionUsd: 0.075 } },
  { match: (m) => m.includes("gemini-2.0-flash"), pricing: { inputPerMillionUsd: 0.1, outputPerMillionUsd: 0.4, cacheReadPerMillionUsd: 0.025 } },

  // DeepSeek
  { match: (m) => m.includes("deepseek-reasoner") || m.includes("deepseek-r1"), pricing: { inputPerMillionUsd: 0.55, outputPerMillionUsd: 2.19, cacheReadPerMillionUsd: 0.14 } },
  { match: (m) => m.includes("deepseek-chat") || m.includes("deepseek-v3"), pricing: { inputPerMillionUsd: 0.27, outputPerMillionUsd: 1.1, cacheReadPerMillionUsd: 0.07 } },
];

function normalizeModelId(modelId: string): string {
  const lower = modelId.trim().toLowerCase();
  const slash = lower.lastIndexOf("/");
  return slash >= 0 ? lower.slice(slash + 1) : lower;
}

export function findModelReferencePricing(providerId: string, modelId: string): ModelReferencePricing | undefined {
  if (LOCAL_PROVIDER_IDS.has(providerId.trim().toLowerCase())) return undefined;
  const normalized = normalizeModelId(modelId);
  if (!normalized) return undefined;
  for (const rule of REFERENCE_PRICING_RULES) {
    if (rule.match(normalized)) return rule.pricing;
  }
  return undefined;
}

export function estimateModelCostUsd(entry: UsageModelBreakdown): number | undefined {
  const pricing = findModelReferencePricing(entry.providerId, entry.modelId);
  if (!pricing) return undefined;
  const uncachedInput = Math.max(0, entry.inputTokens - entry.cacheReadTokens);
  const cacheReadRate = pricing.cacheReadPerMillionUsd ?? pricing.inputPerMillionUsd;
  const cacheWriteRate = pricing.cacheWritePerMillionUsd ?? pricing.inputPerMillionUsd;
  const usd =
    (uncachedInput * pricing.inputPerMillionUsd +
      entry.cacheReadTokens * cacheReadRate +
      entry.cacheWriteTokens * cacheWriteRate +
      entry.outputTokens * pricing.outputPerMillionUsd) /
    1_000_000;
  return Number.isFinite(usd) && usd >= 0 ? usd : undefined;
}

export interface UsageCostSummary {
  readonly totalUsd: number;
  readonly pricedModels: number;
  readonly unpricedModels: number;
  readonly hasEstimate: boolean;
}

export function estimateSummaryCost(byModel: readonly UsageModelBreakdown[]): UsageCostSummary {
  let totalUsd = 0;
  let pricedModels = 0;
  let unpricedModels = 0;
  for (const row of byModel) {
    const cost = estimateModelCostUsd(row);
    if (cost === undefined) {
      unpricedModels += 1;
    } else {
      totalUsd += cost;
      pricedModels += 1;
    }
  }
  return {
    totalUsd,
    pricedModels,
    unpricedModels,
    hasEstimate: pricedModels > 0,
  };
}

export interface MonthlyBudgetEvaluation {
  readonly percent: number;
  readonly clampedPercent: number;
  readonly tone: "normal" | "warn" | "exceeded";
}

export function evaluateMonthlyBudget(
  spentUsd: number,
  budgetUsd: number | null | undefined,
): MonthlyBudgetEvaluation | undefined {
  if (typeof budgetUsd !== "number" || !Number.isFinite(budgetUsd) || budgetUsd <= 0) {
    return undefined;
  }
  const safeSpent = Number.isFinite(spentUsd) && spentUsd > 0 ? spentUsd : 0;
  const rawPercent = (safeSpent / budgetUsd) * 100;
  const percent = Math.round(rawPercent);
  const clampedPercent = Math.min(100, Math.max(0, rawPercent));
  const tone = rawPercent >= 100 ? "exceeded" : rawPercent >= 80 ? "warn" : "normal";
  return { percent, clampedPercent, tone };
}

export function formatCompactTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "0";
  if (tokens >= 1_000_000_000) return `${(tokens / 1_000_000_000).toFixed(2)}B`;
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(2)}M`;
  if (tokens >= 10_000) return `${(tokens / 1_000).toFixed(1)}K`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(2)}K`;
  return Math.round(tokens).toLocaleString();
}

export function formatUsd(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return "$0.00";
  if (usd < 0.01) return "<$0.01";
  if (usd < 10) return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
}

function csvCell(value: string | number): string {
  const text = String(value);
  if (/[",\r\n]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

/** Format usage summary (model breakdown + daily totals) as RFC 4180 CSV with UTF-8 BOM. */
export function formatUsageSummaryCsv(summary: UsageSummary): string {
  const lines: string[] = [
    ["section", "key", "provider", "requests", "input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens", "reasoning_tokens", "total_tokens", "estimated_usd"].join(","),
  ];
  for (const row of summary.byModel) {
    const cost = estimateModelCostUsd(row);
    lines.push([
      "model",
      row.modelId,
      row.providerId,
      row.requests,
      row.inputTokens,
      row.outputTokens,
      row.cacheReadTokens,
      row.cacheWriteTokens,
      row.reasoningTokens,
      row.totalTokens,
      cost === undefined ? "" : cost.toFixed(6),
    ].map(csvCell).join(","));
  }
  for (const day of summary.byDay) {
    lines.push([
      "day",
      day.day,
      "",
      day.requests,
      day.inputTokens,
      day.outputTokens,
      "",
      "",
      "",
      day.totalTokens,
      "",
    ].map(csvCell).join(","));
  }
  return `\uFEFF${lines.join("\n")}\n`;
}

export function downloadUsageCsv(range: string, csv: string): void {
  if (typeof document === "undefined" || typeof URL.createObjectURL !== "function") return;
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `wanex-usage-${range}.csv`;
  anchor.rel = "noopener";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
