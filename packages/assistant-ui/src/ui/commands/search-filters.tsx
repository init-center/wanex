import { Fragment, useMemo, type ReactNode } from "react";
import type { AssistantSummary } from "@wanex/assistant/assistants";
import type { ChannelAccountView } from "../../client/contracts.js";
import type { ConversationSearchRequest } from "../../application/model.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { Select, type SelectOption } from "../primitives/select.js";
import commandsStyles from "./styles.module.css";

const MAX_QUERY_TERMS = 8;

export type SearchStatusFilter = "all" | "active" | "archived";
export type SearchTimeFilter = "any" | "today" | "7d" | "30d";
export type SearchRoleFilter = "any" | "user" | "assistant";
export type SearchSourceFilter = "any" | "desktop" | "channel" | `channel:${string}`;
export type SearchAssistantFilter = "any" | "default" | string;

export interface SearchFilterState {
  readonly status: SearchStatusFilter;
  readonly time: SearchTimeFilter;
  readonly role: SearchRoleFilter;
  readonly source: SearchSourceFilter;
  readonly assistantId: SearchAssistantFilter;
}

export const DEFAULT_SEARCH_FILTERS: SearchFilterState = {
  status: "all",
  time: "any",
  role: "any",
  source: "any",
  assistantId: "any",
};

export function countActiveSearchFilters(filters: SearchFilterState): number {
  let count = 0;
  if (filters.status !== "all") count += 1;
  if (filters.time !== "any") count += 1;
  if (filters.role !== "any") count += 1;
  if (filters.source !== "any") count += 1;
  if (filters.assistantId !== "any") count += 1;
  return count;
}

export function buildSearchConversationRequest(
  rawQuery: string,
  filters: SearchFilterState,
  nowMs = Date.now(),
  limit = 20,
): ConversationSearchRequest | undefined {
  const query = rawQuery.trim();
  const hasServerFilter =
    filters.status === "archived" ||
    filters.time !== "any" ||
    filters.role !== "any" ||
    filters.source !== "any" ||
    filters.assistantId !== "any";

  if (query.length === 0 && !hasServerFilter) {
    return undefined;
  }

  let sinceMs: number | undefined;
  if (filters.time === "today") {
    const today = new Date(nowMs);
    sinceMs = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  } else if (filters.time === "7d") {
    sinceMs = nowMs - 7 * 86_400_000;
  } else if (filters.time === "30d") {
    sinceMs = nowMs - 30 * 86_400_000;
  }

  const sourceKind =
    filters.source === "desktop"
      ? ("desktop" as const)
      : filters.source === "channel" || filters.source.startsWith("channel:")
        ? ("channel" as const)
        : undefined;
  const channelId = filters.source.startsWith("channel:")
    ? filters.source.slice("channel:".length)
    : undefined;

  return {
    query,
    includeArchived: filters.status !== "active",
    ...(filters.status === "archived" ? { archivedOnly: true } : {}),
    limit,
    ...(filters.role === "any" ? {} : { role: filters.role }),
    ...(sinceMs === undefined ? {} : { sinceMs }),
    ...(filters.assistantId === "any" ? {} : { assistantId: filters.assistantId }),
    ...(sourceKind === undefined ? {} : { sourceKind }),
    ...(channelId === undefined ? {} : { channelId }),
  };
}

/** Splits a search query into deduplicated phrases and tokens matching the SQLite FTS5 parser. */
export function parseSearchTerms(query: string): readonly string[] {
  const trimmed = query.trim();
  if (trimmed.length === 0) return [];
  const terms: string[] = [];
  const seen = new Set<string>();
  const chars = [...trimmed];
  let idx = 0;

  const pushTerm = (raw: string): void => {
    const cleaned = raw.trim();
    if (cleaned.length === 0 || terms.length >= MAX_QUERY_TERMS) return;
    const lower = cleaned.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      terms.push(cleaned);
    }
  };

  while (idx < chars.length && terms.length < MAX_QUERY_TERMS) {
    while (idx < chars.length && /\s/u.test(chars[idx]!)) idx += 1;
    if (idx >= chars.length) break;
    if (chars[idx] === '"') {
      const end = chars.indexOf('"', idx + 1);
      if (end > idx) {
        pushTerm(chars.slice(idx + 1, end).join(""));
        idx = end + 1;
        continue;
      }
    }
    const start = idx;
    while (idx < chars.length && !/\s/u.test(chars[idx]!)) idx += 1;
    pushTerm(chars.slice(start, idx).join(""));
  }

  if (terms.length === 0) terms.push(trimmed);
  return terms;
}

export interface TextSegment {
  readonly text: string;
  readonly match: boolean;
}

export function splitHighlightSegments(
  text: string,
  terms: readonly string[],
): readonly TextSegment[] {
  if (text.length === 0 || terms.length === 0) {
    return [{ text, match: false }];
  }
  const needles = [...terms]
    .map((term) => term.toLowerCase())
    .filter((term) => term.length > 0)
    .sort((a, b) => b.length - a.length);
  if (needles.length === 0) {
    return [{ text, match: false }];
  }
  const lower = text.toLowerCase();
  const segments: TextSegment[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    let bestIndex = -1;
    let bestLength = 0;
    for (const needle of needles) {
      const found = lower.indexOf(needle, cursor);
      if (found < 0) continue;
      if (bestIndex < 0 || found < bestIndex || (found === bestIndex && needle.length > bestLength)) {
        bestIndex = found;
        bestLength = needle.length;
      }
    }
    if (bestIndex < 0 || bestLength === 0) {
      segments.push({ text: text.slice(cursor), match: false });
      break;
    }
    if (bestIndex > cursor) {
      segments.push({ text: text.slice(cursor, bestIndex), match: false });
    }
    segments.push({ text: text.slice(bestIndex, bestIndex + bestLength), match: true });
    cursor = bestIndex + bestLength;
  }
  return segments;
}

export function HighlightedText({
  text,
  terms,
  markClassName,
}: {
  readonly text: string;
  readonly terms?: readonly string[];
  readonly markClassName?: string;
}): ReactNode {
  if (!terms || terms.length === 0) return text;
  const segments = splitHighlightSegments(text, terms);
  if (segments.length === 1 && !segments[0]?.match) return text;
  return (
    <>
      {segments.map((segment, idx) =>
        segment.match ? (
          <mark key={idx} className={markClassName ?? commandsStyles["command-mark"]}>
            {segment.text}
          </mark>
        ) : (
          <Fragment key={idx}>{segment.text}</Fragment>
        ),
      )}
    </>
  );
}

export function formatSearchHitDate(
  timestampMs: number,
  locale: string,
  nowMs = Date.now(),
): string {
  const date = new Date(timestampMs);
  if (!Number.isFinite(date.getTime())) return "";
  const now = new Date(nowMs);
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(date);
  }
  if (date.getFullYear() === now.getFullYear()) {
    return new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(date);
  }
  return new Intl.DateTimeFormat(locale, { year: "numeric", month: "short", day: "numeric" }).format(date);
}

export function SearchFilterBar({
  filters,
  assistants,
  channels,
  onChange,
  onReset,
}: {
  readonly filters: SearchFilterState;
  readonly assistants: readonly AssistantSummary[];
  readonly channels: readonly ChannelAccountView[];
  readonly onChange: (next: SearchFilterState) => void;
  readonly onReset: () => void;
}): ReactNode {
  const { t } = useAppTranslation("commands");
  const activeCount = countActiveSearchFilters(filters);

  const statusOptions = useMemo<readonly SelectOption[]>(
    () => [
      { value: "all", label: t("filterStatusAll") },
      { value: "active", label: t("filterStatusActive") },
      { value: "archived", label: t("filterStatusArchived") },
    ],
    [t],
  );
  const timeOptions = useMemo<readonly SelectOption[]>(
    () => [
      { value: "any", label: t("filterTimeAny") },
      { value: "today", label: t("filterTimeToday") },
      { value: "7d", label: t("filterTime7d") },
      { value: "30d", label: t("filterTime30d") },
    ],
    [t],
  );
  const roleOptions = useMemo<readonly SelectOption[]>(
    () => [
      { value: "any", label: t("filterRoleAny") },
      { value: "user", label: t("filterRoleUser") },
      { value: "assistant", label: t("filterRoleAssistant") },
    ],
    [t],
  );
  const sourceOptions = useMemo<readonly SelectOption[]>(
    () => [
      { value: "any", label: t("filterSourceAny") },
      { value: "desktop", label: t("filterSourceDesktop") },
      { value: "channel", label: t("filterSourceChannel") },
      ...channels.map((channel) => ({
        value: `channel:${channel.channelId}`,
        label: channel.label,
      })),
    ],
    [channels, t],
  );
  const assistantOptions = useMemo<readonly SelectOption[]>(
    () => [
      { value: "any", label: t("filterAssistantAny") },
      { value: "default", label: t("filterAssistantDefault") },
      ...assistants.map((assistant) => ({
        value: assistant.id,
        label: assistant.name,
      })),
    ],
    [assistants, t],
  );

  return (
    <div
      className={commandsStyles["search-filters"]}
      role="group"
      aria-label={t("searchFilters")}
      data-ui-search-filters
    >
      <Select
        variant="pill"
        name="search-filter-status"
        label={t("filterStatusLabel")}
        active={filters.status !== "all"}
        triggerProps={{ "data-ui-search-filter": "status" }}
        value={filters.status}
        options={statusOptions}
        onValueChange={(value) => onChange({ ...filters, status: value as SearchStatusFilter })}
      />

      <Select
        variant="pill"
        name="search-filter-time"
        label={t("filterTimeLabel")}
        active={filters.time !== "any"}
        triggerProps={{ "data-ui-search-filter": "time" }}
        value={filters.time}
        options={timeOptions}
        onValueChange={(value) => onChange({ ...filters, time: value as SearchTimeFilter })}
      />

      <Select
        variant="pill"
        name="search-filter-role"
        label={t("filterRoleLabel")}
        active={filters.role !== "any"}
        triggerProps={{ "data-ui-search-filter": "role" }}
        value={filters.role}
        options={roleOptions}
        onValueChange={(value) => onChange({ ...filters, role: value as SearchRoleFilter })}
      />

      <Select
        variant="pill"
        name="search-filter-source"
        label={t("filterSourceLabel")}
        active={filters.source !== "any"}
        triggerProps={{ "data-ui-search-filter": "source" }}
        value={filters.source}
        options={sourceOptions}
        onValueChange={(value) => onChange({ ...filters, source: value as SearchSourceFilter })}
      />

      <Select
        variant="pill"
        name="search-filter-assistant"
        label={t("filterAssistantLabel")}
        active={filters.assistantId !== "any"}
        triggerProps={{ "data-ui-search-filter": "assistant" }}
        value={filters.assistantId}
        options={assistantOptions}
        onValueChange={(value) => onChange({ ...filters, assistantId: value })}
      />

      {activeCount > 0 ? (
        <button
          type="button"
          className={commandsStyles["search-filter-reset"]}
          data-ui-search-filter-reset
          onClick={onReset}
        >
          {t("resetFilters")}
        </button>
      ) : null}
    </div>
  );
}
