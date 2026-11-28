export function formatCompactTokens(
  tokens: number,
  variant: "compact" | "usage" = "compact",
): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "0";
  if (tokens >= 1_000_000_000) return `${(tokens / 1_000_000_000).toFixed(2)}B`;
  if (tokens >= 1_000_000) {
    return variant === "usage"
      ? `${(tokens / 1_000_000).toFixed(2)}M`
      : `${Number((tokens / 1_000_000).toFixed(2))}M`;
  }
  if (tokens >= 1_000) {
    const k = tokens / 1_000;
    if (variant === "usage") {
      return tokens >= 10_000 ? `${k.toFixed(1)}K` : `${k.toFixed(2)}K`;
    }
    return `${k >= 100 ? Math.round(k) : Number(k.toFixed(1))}k`;
  }
  return variant === "usage" ? Math.round(tokens).toLocaleString() : String(Math.round(tokens));
}
