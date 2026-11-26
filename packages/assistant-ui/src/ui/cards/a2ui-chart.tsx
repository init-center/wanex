import type { ReactNode } from "react";
import type { A2uiChartDatum, A2uiTone } from "@wanex/assistant/ui-cards";
import styles from "./a2ui-card.module.css";

const TONE_COLORS: Readonly<Record<A2uiTone, string>> = {
  neutral: "var(--text-2)",
  accent: "var(--accent)",
  positive: "var(--ok)",
  warning: "var(--warn)",
  danger: "var(--bad)",
};

const PIE_PALETTE = [
  "var(--accent)",
  "var(--ok)",
  "var(--warn)",
  "var(--bad)",
  "var(--text-2)",
  "var(--text-3)",
] as const;

export function A2uiChart({
  chartType,
  title,
  points,
  unit,
  height = 180,
}: {
  readonly chartType: "bar" | "line" | "pie";
  readonly title?: string;
  readonly points: readonly A2uiChartDatum[];
  readonly unit?: string;
  readonly height?: number;
}): ReactNode {
  if (points.length === 0) {
    return (
      <div className={styles["chart-empty"]} data-ui-a2ui-chart={chartType}>
        {title ? <div className={styles["chart-title"]}>{title}</div> : null}
        <span>—</span>
      </div>
    );
  }

  if (chartType === "pie") {
    const positivePoints = points.filter((p) => p.value > 0);
    const total = positivePoints.reduce((acc, p) => acc + p.value, 0);
    const cx = 64;
    const cy = 64;
    const r = 52;
    let angle = -Math.PI / 2;
    const slices = positivePoints.map((point, index) => {
      const share = total > 0 ? point.value / total : 0;
      const sweep = share * Math.PI * 2;
      const start = angle;
      const end = angle + sweep;
      angle = end;
      const color = point.tone ? TONE_COLORS[point.tone] : PIE_PALETTE[index % PIE_PALETTE.length]!;
      if (share >= 0.9999) {
        return {
          key: `${point.label}:${index}`,
          point,
          share,
          color,
          fullCircle: true as const,
        };
      }
      const x1 = cx + r * Math.cos(start);
      const y1 = cy + r * Math.sin(start);
      const x2 = cx + r * Math.cos(end);
      const y2 = cy + r * Math.sin(end);
      const largeArc = sweep > Math.PI ? 1 : 0;
      const d = `M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
      return { key: `${point.label}:${index}`, point, share, color, fullCircle: false as const, d };
    });

    return (
      <div className={styles["chart-wrap"]} data-ui-a2ui-chart="pie">
        {title ? <div className={styles["chart-title"]}>{title}</div> : null}
        <div className={styles["pie-layout"]}>
          <svg
            viewBox="0 0 128 128"
            width={128}
            height={128}
            role="img"
            aria-label={title ?? "Pie chart"}
            className={styles["pie-svg"]}
          >
            {slices.map((slice) =>
              slice.fullCircle ? (
                <circle key={slice.key} cx={cx} cy={cy} r={r} fill={slice.color} />
              ) : (
                <path key={slice.key} d={slice.d} fill={slice.color} stroke="var(--card)" strokeWidth={1.5} />
              ),
            )}
          </svg>
          <ul className={styles["pie-legend"]}>
            {slices.map((slice) => (
              <li key={slice.key} className={styles["pie-legend-item"]}>
                <span className={styles["pie-dot"]} style={{ background: slice.color }} aria-hidden="true" />
                <span className={styles["pie-label"]}>{slice.point.label}</span>
                <span className={styles["pie-value"]}>
                  {formatNumber(slice.point.value)}
                  {unit ? ` ${unit}` : ""} ({Math.round(slice.share * 100)}%)
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    );
  }

  const width = 420;
  const padLeft = 40;
  const padRight = 16;
  const padTop = 16;
  const padBottom = 30;
  const plotW = width - padLeft - padRight;
  const plotH = Math.max(60, height - padTop - padBottom);
  const maxVal = Math.max(...points.map((p) => p.value), 0);
  const minVal = Math.min(...points.map((p) => p.value), 0);
  const span = maxVal - minVal || 1;
  const yFor = (value: number) => padTop + ((maxVal - value) / span) * plotH;
  const zeroY = yFor(0);

  if (chartType === "line") {
    const stepX = points.length > 1 ? plotW / (points.length - 1) : 0;
    const coords = points.map((p, idx) => ({
      point: p,
      x: padLeft + (points.length === 1 ? plotW / 2 : idx * stepX),
      y: yFor(p.value),
    }));
    const polyline = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
    return (
      <div className={styles["chart-wrap"]} data-ui-a2ui-chart="line">
        {title ? <div className={styles["chart-title"]}>{title}</div> : null}
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={title ?? "Line chart"}
          className={styles["chart-svg"]}
        >
          <line x1={padLeft} y1={padTop} x2={width - padRight} y2={padTop} stroke="var(--line)" />
          <line x1={padLeft} y1={zeroY} x2={width - padRight} y2={zeroY} stroke="var(--line-strong)" />
          <text x={padLeft - 6} y={padTop + 4} textAnchor="end" className={styles["chart-axis"]}>
            {formatNumber(maxVal)}
          </text>
          <text x={padLeft - 6} y={padTop + plotH + 4} textAnchor="end" className={styles["chart-axis"]}>
            {formatNumber(minVal)}
          </text>
          {coords.length > 1 ? (
            <polyline
              fill="none"
              stroke="var(--accent)"
              strokeWidth={2.2}
              strokeLinejoin="round"
              strokeLinecap="round"
              points={polyline}
            />
          ) : null}
          {coords.map((c, idx) => (
            <g key={`${c.point.label}:${idx}`}>
              <circle
                cx={c.x}
                cy={c.y}
                r={3.5}
                fill={c.point.tone ? TONE_COLORS[c.point.tone] : "var(--accent)"}
              >
                <title>
                  {c.point.label}: {formatNumber(c.point.value)}
                  {unit ? ` ${unit}` : ""}
                </title>
              </circle>
              <text x={c.x} y={height - 8} textAnchor="middle" className={styles["chart-axis"]}>
                {truncate(c.point.label, 12)}
              </text>
            </g>
          ))}
        </svg>
      </div>
    );
  }

  // Bar chart
  const slotW = plotW / points.length;
  const barW = Math.max(8, Math.min(42, slotW * 0.62));
  return (
    <div className={styles["chart-wrap"]} data-ui-a2ui-chart="bar">
      {title ? <div className={styles["chart-title"]}>{title}</div> : null}
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={title ?? "Bar chart"}
        className={styles["chart-svg"]}
      >
        <line x1={padLeft} y1={padTop} x2={width - padRight} y2={padTop} stroke="var(--line)" />
        <line x1={padLeft} y1={zeroY} x2={width - padRight} y2={zeroY} stroke="var(--line-strong)" />
        <text x={padLeft - 6} y={padTop + 4} textAnchor="end" className={styles["chart-axis"]}>
          {formatNumber(maxVal)}
        </text>
        <text x={padLeft - 6} y={padTop + plotH + 4} textAnchor="end" className={styles["chart-axis"]}>
          {formatNumber(minVal)}
        </text>
        {points.map((point, idx) => {
          const cx = padLeft + idx * slotW + slotW / 2;
          const x = cx - barW / 2;
          const valY = yFor(point.value);
          const y = Math.min(valY, zeroY);
          const h = Math.max(2, Math.abs(zeroY - valY));
          const fill = point.tone ? TONE_COLORS[point.tone] : "var(--accent)";
          return (
            <g key={`${point.label}:${idx}`}>
              <rect x={x} y={y} width={barW} height={h} rx={4} fill={fill}>
                <title>
                  {point.label}: {formatNumber(point.value)}
                  {unit ? ` ${unit}` : ""}
                </title>
              </rect>
              <text x={cx} y={y - 4} textAnchor="middle" className={styles["chart-value"]}>
                {formatNumber(point.value)}
              </text>
              <text x={cx} y={height - 8} textAnchor="middle" className={styles["chart-axis"]}>
                {truncate(point.label, 12)}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function formatNumber(value: number): string {
  if (Math.abs(value) >= 1000 && Number.isInteger(value)) {
    return value.toLocaleString("en-US");
  }
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
