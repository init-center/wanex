/** Compare calendar dates, not elapsed hours: yesterday can cross a DST change. */
export function messageTime(date: Date, now: Date, locale: string, yesterday: string): string {
  const time = date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false });
  if (date.toDateString() === now.toDateString()) return time;
  const previous = new Date(now);
  previous.setDate(previous.getDate() - 1);
  if (date.toDateString() === previous.toDateString()) return `${yesterday} ${time}`;
  return `${date.toLocaleDateString(locale, { ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" as const }), month: "short", day: "numeric" })} ${time}`;
}
