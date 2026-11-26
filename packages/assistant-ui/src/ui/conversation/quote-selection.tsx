import { useEffect, useState, type ReactNode, type RefObject } from "react";
import { useAppTranslation } from "../../i18n/provider.js";
import { CornerDownRight } from "../icons/index.js";
import conversationStyles from "./styles.module.css";

const MAX_QUOTE_CHARS = 4_000;
const MIN_QUOTE_CHARS = 2;

/** Wraps selected passage text as a clean Markdown blockquote ready for composer insertion. */
export function formatQuoteBlock(raw: string): string {
  const normalized = raw.replace(/\r\n?/gu, "\n").trim().slice(0, MAX_QUOTE_CHARS);
  if (normalized.length === 0) return "";
  return normalized
    .split("\n")
    .map((line) => (line.length > 0 ? `> ${line}` : ">"))
    .join("\n");
}

interface QuoteAnchor {
  readonly text: string;
  readonly top: number;
  readonly left: number;
}

/**
 * Quiet floating Lunar pill shown above text selected inside conversation messages.
 * Clicking quotes the passage into the active composer without altering scroll ownership.
 */
export function SelectionQuotePopover({
  viewportRef,
  contentRef,
  onQuote,
}: {
  readonly viewportRef: RefObject<HTMLElement | null>;
  readonly contentRef: RefObject<HTMLElement | null>;
  readonly onQuote: (quoteMarkdown: string) => void;
}): ReactNode {
  const { t } = useAppTranslation("conversation");
  const [anchor, setAnchor] = useState<QuoteAnchor>();

  useEffect(() => {
    function readSelection(): void {
      const content = contentRef.current;
      const viewport = viewportRef.current;
      if (!content || !viewport) {
        setAnchor(undefined);
        return;
      }
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
        setAnchor(undefined);
        return;
      }
      const text = selection.toString().trim();
      if (text.length < MIN_QUOTE_CHARS) {
        setAnchor(undefined);
        return;
      }
      const range = selection.getRangeAt(0);
      const containerNode =
        range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
          ? (range.commonAncestorContainer as Element)
          : range.commonAncestorContainer.parentElement;
      if (!containerNode || !content.contains(containerNode)) {
        setAnchor(undefined);
        return;
      }
      if (
        containerNode.closest(
          'input, textarea, [contenteditable="true"], button, [role="dialog"], [role="alertdialog"]',
        ) !== null
      ) {
        setAnchor(undefined);
        return;
      }
      if (
        containerNode.closest("[data-ui-conversation-row], [data-ui-transient-assistant]") === null
      ) {
        setAnchor(undefined);
        return;
      }
      const rect = range.getBoundingClientRect();
      const viewRect = viewport.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setAnchor(undefined);
        return;
      }
      const top = Math.max(8, Math.min(viewRect.height - 44, rect.top - viewRect.top - 40));
      const left = Math.max(
        72,
        Math.min(viewRect.width - 72, rect.left - viewRect.left + rect.width / 2),
      );
      setAnchor({ text, top, left });
    }

    const clear = () => setAnchor(undefined);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAnchor(undefined);
    };

    document.addEventListener("selectionchange", readSelection);
    document.addEventListener("mouseup", readSelection);
    document.addEventListener("keyup", readSelection);
    document.addEventListener("keydown", onKeyDown);
    const viewport = viewportRef.current;
    viewport?.addEventListener("scroll", clear, { passive: true });
    return () => {
      document.removeEventListener("selectionchange", readSelection);
      document.removeEventListener("mouseup", readSelection);
      document.removeEventListener("keyup", readSelection);
      document.removeEventListener("keydown", onKeyDown);
      viewport?.removeEventListener("scroll", clear);
    };
  }, [contentRef, viewportRef]);

  if (anchor === undefined) return null;

  return (
    <button
      type="button"
      className={conversationStyles["quote-popover"]}
      data-ui-quote-selection
      style={{ top: `${Math.round(anchor.top)}px`, left: `${Math.round(anchor.left)}px` }}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        const formatted = formatQuoteBlock(anchor.text);
        setAnchor(undefined);
        window.getSelection()?.removeAllRanges();
        if (formatted.length > 0) onQuote(formatted);
      }}
    >
      <CornerDownRight size={14} aria-hidden="true" />
      <span>{t("quoteSelection")}</span>
    </button>
  );
}
