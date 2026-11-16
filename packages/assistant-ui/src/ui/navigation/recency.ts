export type RecencyGroup = "today" | "yesterday" | "week" | "earlier";

/** Canonical update time, formatted by local calendar days (including DST). */
export function sessionDateLabel(timestamp: number, locale: string, yesterdayLabel: string, now = Date.now()): string | undefined {
  const date = new Date(timestamp);
  if (!Number.isFinite(timestamp) || timestamp < 0 || !Number.isFinite(date.getTime())) return undefined;
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today); yesterday.setDate(yesterday.getDate() - 1);
  if (timestamp >= today.getTime()) return date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false });
  if (timestamp >= yesterday.getTime()) return yesterdayLabel;
  return date.toLocaleDateString(locale, { month: "short", day: "numeric", ...(date.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }) });
}

export function groupSidebarSessions<T extends { readonly updatedAt: number; readonly pinned?: boolean }>(rows: readonly T[], now = Date.now()):
  readonly { readonly group: "pinned" | "today" | "earlier"; readonly rows: readonly T[] }[] {
  const start = new Date(now); start.setHours(0, 0, 0, 0);
  return (["pinned", "today", "earlier"] as const).flatMap(group => {
    const members = rows.filter(row => group === "pinned" ? row.pinned : !row.pinned && (group === "today" ? row.updatedAt >= start.getTime() : row.updatedAt < start.getTime()));
    return members.length ? [{ group, rows: members }] : [];
  });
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
