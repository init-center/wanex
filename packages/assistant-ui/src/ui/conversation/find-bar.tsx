import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import type {
  TeamMessageReadModel,
  TeamParticipantReadModel,
} from "@wanex/assistant/surface";
import type { ConversationHistoryRow } from "../../application/model.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { ChevronDown, ChevronUp, Search, X } from "../icons/index.js";
import { parseSearchTerms } from "../commands/search-filters.js";
import styles from "./find-bar.module.css";

const MAX_HIGHLIGHT_RANGES = 400;
const HIGHLIGHT_ALL = "wanex-find-match";
const HIGHLIGHT_ACTIVE = "wanex-find-active";

/** Tracks which mounted hook instance currently owns the global CSS.highlights entries. */
let activeHighlightOwner: symbol | undefined;

export function findConversationMatches(
  rows: readonly ConversationHistoryRow[],
  query: string,
): readonly string[] {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return [];
  const matches: string[] = [];
  for (const row of rows) {
    if (row.superseded) continue;
    let combined = "";
    for (const part of row.parts) {
      if (part.type === "text" && part.text.length > 0) {
        combined += (combined.length > 0 ? "\n" : "") + part.text;
      }
    }
    if (combined.length > 0 && combined.toLowerCase().includes(needle)) {
      matches.push(row.id);
    }
  }
  return matches;
}

export function findTeamMatches(
  messages: readonly TeamMessageReadModel[],
  participants: ReadonlyMap<string, TeamParticipantReadModel>,
  query: string,
): readonly string[] {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return [];
  const matches: string[] = [];
  for (const message of messages) {
    if (message.continuesDeliveryId !== undefined) continue;
    let combined =
      message.authorSnapshot?.name ??
      participants.get(message.authorParticipantId)?.displayName ??
      "";
    for (const part of message.content) {
      if (part.type === "text" && part.text.length > 0) {
        combined += (combined.length > 0 ? "\n" : "") + part.text;
      }
    }
    if (combined.length > 0 && combined.toLowerCase().includes(needle)) {
      matches.push(message.messageId);
    }
  }
  return matches;
}

export function useFindTextHighlights(
  containerRef: RefObject<HTMLElement | null>,
  query: string,
  activeRowId: string | undefined,
  revision: string,
  options?: {
    readonly tokenize?: boolean;
    readonly restrictToActiveRow?: boolean;
    readonly rowAttribute?: "uiConversationRow" | "uiArchivedRow" | "uiTeamMessageId";
  },
): void {
  const tokenize = options?.tokenize === true;
  const restrictToActiveRow = options?.restrictToActiveRow === true;
  const rowAttribute = options?.rowAttribute ?? "uiConversationRow";
  const rowSelector =
    rowAttribute === "uiArchivedRow"
      ? "[data-ui-archived-row]"
      : rowAttribute === "uiTeamMessageId"
        ? "[data-ui-team-message-id]"
        : "[data-ui-conversation-row]";

  const ownerRef = useRef<symbol | undefined>(undefined);
  if (ownerRef.current === undefined) ownerRef.current = Symbol("wanex-find-highlights");

  useEffect(() => {
    const cssApi = (globalThis as { CSS?: { highlights?: Map<string, unknown> } }).CSS;
    const HighlightCtor = (globalThis as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
    const highlights = cssApi?.highlights;
    if (!highlights || !HighlightCtor) return;
    const owner = ownerRef.current!;

    const clearOwned = () => {
      if (activeHighlightOwner !== owner) return;
      activeHighlightOwner = undefined;
      highlights.delete(HIGHLIGHT_ALL);
      highlights.delete(HIGHLIGHT_ACTIVE);
    };

    const trimmed = query.trim();
    const root = containerRef.current;
    if (trimmed.length === 0 || root === null || (restrictToActiveRow && activeRowId === undefined)) {
      clearOwned();
      return clearOwned;
    }

    const needles = (tokenize ? parseSearchTerms(trimmed) : [trimmed])
      .map((term) => term.toLowerCase())
      .filter((term) => term.length > 0);
    if (needles.length === 0) {
      clearOwned();
      return clearOwned;
    }

    const allRanges: Range[] = [];
    const activeRanges: Range[] = [];
    const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node !== null && allRanges.length + activeRanges.length < MAX_HIGHLIGHT_RANGES) {
      const parent = node.parentElement;
      const rowEl = parent?.closest<HTMLElement>(rowSelector);
      if (rowEl && !parent?.closest("[data-ui-message-actions]")) {
        const rowId = rowEl.dataset[rowAttribute];
        const isActiveRow = activeRowId !== undefined && rowId === activeRowId;
        if (!restrictToActiveRow || isActiveRow) {
          const text = node.nodeValue ?? "";
          const lower = text.toLowerCase();
          for (const needle of needles) {
            let offset = 0;
            while (offset < lower.length && allRanges.length + activeRanges.length < MAX_HIGHLIGHT_RANGES) {
              const hit = lower.indexOf(needle, offset);
              if (hit < 0) break;
              const range = root.ownerDocument.createRange();
              range.setStart(node, hit);
              range.setEnd(node, hit + needle.length);
              if (isActiveRow) activeRanges.push(range);
              else allRanges.push(range);
              offset = hit + needle.length;
            }
          }
        }
      }
      node = walker.nextNode();
    }

    activeHighlightOwner = owner;
    if (allRanges.length > 0) highlights.set(HIGHLIGHT_ALL, new HighlightCtor(...allRanges));
    else highlights.delete(HIGHLIGHT_ALL);
    if (activeRanges.length > 0) highlights.set(HIGHLIGHT_ACTIVE, new HighlightCtor(...activeRanges));
    else highlights.delete(HIGHLIGHT_ACTIVE);

    return clearOwned;
  }, [containerRef, query, activeRowId, revision, tokenize, restrictToActiveRow, rowAttribute, rowSelector]);
}

export function ConversationFindBar({
  query,
  onQueryChange,
  matchCount,
  activeIndex,
  openNonce,
  onNext,
  onPrev,
  onClose,
}: {
  readonly query: string;
  readonly onQueryChange: (value: string) => void;
  readonly matchCount: number;
  readonly activeIndex: number;
  readonly openNonce: number;
  readonly onNext: () => void;
  readonly onPrev: () => void;
  readonly onClose: () => void;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, [openNonce]);

  const hasQuery = query.trim().length > 0;
  const counterLabel =
    !hasQuery
      ? null
      : matchCount === 0
        ? t("findNoMatches")
        : `${activeIndex + 1} / ${matchCount}`;

  return (
    <div
      className={styles["bar"]}
      role="search"
      aria-label={t("findInConversation")}
      data-ui-find-bar
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <Search size={14} className={styles["icon"]} aria-hidden="true" />
      <input
        ref={inputRef}
        type="search"
        className={styles["input"]}
        value={query}
        placeholder={t("findPlaceholder")}
        aria-label={t("findInConversation")}
        data-ui-find-input
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === "Enter") {
            event.preventDefault();
            if (matchCount === 0) return;
            if (event.shiftKey) onPrev();
            else onNext();
          }
        }}
      />
      {counterLabel !== null ? (
        <span
          className={styles["count"]}
          data-ui-find-count
          data-empty={matchCount === 0 ? "true" : undefined}
          aria-live="polite"
        >
          {counterLabel}
        </span>
      ) : null}
      <span className={styles["divider"]} aria-hidden="true" />
      <button
        type="button"
        className={styles["action"]}
        data-ui-find-prev
        disabled={matchCount === 0}
        aria-label={t("findPrevious")}
        title={t("findPrevious")}
        onClick={onPrev}
      >
        <ChevronUp size={15} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={styles["action"]}
        data-ui-find-next
        disabled={matchCount === 0}
        aria-label={t("findNext")}
        title={t("findNext")}
        onClick={onNext}
      >
        <ChevronDown size={15} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={styles["action"]}
        data-ui-find-close
        aria-label={t("findClose")}
        title={t("findClose")}
        onClick={onClose}
      >
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
