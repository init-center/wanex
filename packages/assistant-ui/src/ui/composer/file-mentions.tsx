import { CSPProvider } from "@base-ui/react/csp-provider";
import { Popover } from "@base-ui/react/popover";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import type { WorkspaceFileSearchHit } from "../../application/model.js";
import type { Client } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { FileCode, FileText } from "../icons/index.js";
import { usePortalContainer } from "../primitives/portal.js";
import commandStyles from "../commands/styles.module.css";
import styles from "./styles.module.css";

export interface AtFileToken {
  readonly start: number;
  readonly end: number;
  readonly query: string;
}

/**
 * Detect a whitespace-delimited `@<query>` mention token at the caret.
 * Emails (non-whitespace before `@`) and mid-word edits are left untouched.
 */
export function atFileToken(text: string, caret: number): AtFileToken | undefined {
  const safeCaret = Math.max(0, Math.min(caret, text.length));
  const before = text.slice(0, safeCaret);
  const match = /(?:^|\s)(@[^\s@]*)$/u.exec(before);
  if (!match) return undefined;
  const afterChar = text[safeCaret];
  if (afterChar !== undefined && !/\s/u.test(afterChar)) return undefined;
  const raw = match[1]!;
  return {
    start: safeCaret - raw.length,
    end: safeCaret,
    query: raw.slice(1),
  };
}

export function applyAtFileMention(
  text: string,
  token: AtFileToken,
  insertPath: string,
): { readonly nextText: string; readonly nextCaret: number } {
  const after = text.slice(token.end);
  const needsSpace = after.length === 0 || !/^\s/u.test(after);
  const inserted = needsSpace ? `@${insertPath} ` : `@${insertPath}`;
  const nextText = text.slice(0, token.start) + inserted + after;
  const nextCaret = token.start + inserted.length;
  return { nextText, nextCaret };
}

export function useComposerFileMentions({
  client,
  sessionId,
  token,
  enabled,
}: {
  readonly client: Client;
  readonly sessionId: string | undefined;
  readonly token: AtFileToken | undefined;
  readonly enabled: boolean;
}) {
  const listId = useId();
  const [hits, setHits] = useState<readonly WorkspaceFileSearchHit[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const reqSeq = useRef(0);
  const query = token?.query;

  useEffect(() => {
    setDismissed(false);
    setActiveIndex(0);
  }, [query, token?.start]);

  useEffect(() => {
    const search = client.searchWorkspaceFiles;
    if (!enabled || dismissed || token === undefined || search === undefined) {
      reqSeq.current += 1;
      setHits([]);
      return;
    }
    const seq = ++reqSeq.current;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void search(
        {
          query: token.query,
          ...(sessionId === undefined ? {} : { sessionId }),
          limit: 16,
        },
        { signal: controller.signal },
      )
        .then((result) => {
          if (reqSeq.current !== seq || controller.signal.aborted) return;
          setHits(result.hits);
          setActiveIndex(0);
        })
        .catch(() => {
          if (reqSeq.current !== seq || controller.signal.aborted) return;
          setHits([]);
        });
    }, 120);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [client.searchWorkspaceFiles, dismissed, enabled, sessionId, token?.query, token?.start]);

  const visibleHits = enabled && !dismissed && token !== undefined ? hits : [];
  const clampedIndex = visibleHits.length === 0 ? 0 : Math.min(activeIndex, visibleHits.length - 1);

  return {
    listId,
    hits: visibleHits,
    activeIndex: clampedIndex,
    setActiveIndex,
    dismiss: () => setDismissed(true),
    reset: () => {
      setDismissed(false);
      setActiveIndex(0);
    },
  };
}

export function navigateComposerFileMentions(
  event: KeyboardEvent<HTMLTextAreaElement>,
  hits: readonly WorkspaceFileSearchHit[],
  state: Pick<ReturnType<typeof useComposerFileMentions>, "setActiveIndex" | "dismiss">,
  index: number,
  select: (hit: WorkspaceFileSearchHit) => void,
): boolean {
  if (!hits.length || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
  switch (event.key) {
    case "ArrowUp":
    case "ArrowDown":
      state.setActiveIndex((index + (event.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length);
      break;
    case "Escape":
      event.stopPropagation();
      state.dismiss();
      break;
    case "Enter":
    case "Tab":
      select(hits[index]!);
      break;
    default:
      return false;
  }
  event.preventDefault();
  return true;
}

export function ComposerFileMentionList({
  anchor,
  hits,
  listId,
  index,
  onHover,
  onDismiss,
  onSelect,
}: {
  readonly anchor: RefObject<HTMLTextAreaElement | null>;
  readonly hits: readonly WorkspaceFileSearchHit[];
  readonly listId: string;
  readonly index: number;
  readonly onHover: (index: number) => void;
  readonly onDismiss: () => void;
  readonly onSelect: (hit: WorkspaceFileSearchHit) => void;
}): ReactNode {
  const { t } = useAppTranslation("commands");
  const portal = usePortalContainer();
  useEffect(() => {
    if (hits.length) document.getElementById(`${listId}-${index}`)?.scrollIntoView?.({ block: "nearest" });
  }, [index, hits.length, listId]);
  if (hits.length === 0) return null;
  const captionId = `${listId}-workspace-files`;
  return (
    <CSPProvider disableStyleElements>
      <Popover.Root open modal={false} onOpenChange={(open) => { if (!open) onDismiss(); }}>
        <Popover.Portal container={portal}>
          <Popover.Positioner
            anchor={anchor}
            side="top"
            align="start"
            sideOffset={12}
            collisionPadding={12}
            className={styles["slash-positioner"]}
          >
            <Popover.Popup role="presentation" initialFocus={false} finalFocus={false} className={styles["slash-popup"]}>
              <div id={listId} role="listbox" aria-label={t("workspaceFiles")} data-ui-composer-file-mentions>
                <div role="group" aria-labelledby={captionId}>
                  <div id={captionId} className={commandStyles["command-group"]}>{t("workspaceFiles")}</div>
                  {hits.map((hit, at) => (
                    <button
                      key={`${hit.folderName}:${hit.relativePath}`}
                      type="button"
                      id={`${listId}-${at}`}
                      tabIndex={-1}
                      role="option"
                      aria-selected={at === index}
                      data-ui-file-mention={hit.insertPath}
                      onPointerMove={(event) => { if (event.pointerType === "mouse") onHover(at); }}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => onSelect(hit)}
                    >
                      {hit.name.endsWith(".md") || hit.name.endsWith(".txt") ? (
                        <FileText size={15} aria-hidden="true" />
                      ) : (
                        <FileCode size={15} aria-hidden="true" />
                      )}
                      <span>{hit.name}</span>
                      <small>{hit.insertPath}</small>
                    </button>
                  ))}
                </div>
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </CSPProvider>
  );
}
