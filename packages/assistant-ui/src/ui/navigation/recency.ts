export type RecencyGroup = "today" | "yesterday" | "week" | "earlier";

export function groupSidebarSessions<T extends { readonly updatedAt: number }>(rows: readonly T[], now = Date.now()):
  readonly { readonly group: RecencyGroup | "recent"; readonly rows: readonly T[] }[] {
  if (rows.length === 0) return [];
  return [{ group: "recent", rows: rows.slice(0, 2) }, ...groupByRecency(rows.slice(2), now)];
}

/** Splits already-ordered rows into calendar-day buckets, keeping order and dropping empty buckets. */
export function groupByRecency<T extends { readonly updatedAt: number }>(
  rows: readonly T[],
  now: number = Date.now(),
): readonly { readonly group: RecencyGroup; readonly rows: readonly T[] }[] {
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const today = startOfToday.getTime();
  const previous = new Date(startOfToday); previous.setDate(previous.getDate() - 1);
  const week = new Date(startOfToday); week.setDate(week.getDate() - 6);
  const buckets = new Map<RecencyGroup, T[]>();
  for (const row of rows) {
    const group: RecencyGroup = row.updatedAt >= today
      ? "today"
      : row.updatedAt >= previous.getTime()
        ? "yesterday"
        : row.updatedAt >= week.getTime()
          ? "week"
          : "earlier";
    const bucket = buckets.get(group);
    if (bucket === undefined) buckets.set(group, [row]);
    else bucket.push(row);
  }
  return (["today", "yesterday", "week", "earlier"] as const)
    .filter((group) => buckets.has(group))
    .map((group) => ({ group, rows: buckets.get(group)! }));
}
