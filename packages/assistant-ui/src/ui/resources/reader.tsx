import { ResultReaderContext, type ResultEntry } from "./results.js";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Snapshot } from "../../application/model.js";
import type { Client } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { ArrowLeft, ChevronRight, FileText, FolderOpen, X } from "../icons/index.js";
import { WorkspaceChangeGroupDetails } from "../conversation/workspace-change-group.js";
import { groupFilePaths } from "../conversation/workspace-change-groups.js";
import { WorkspaceChangeCard } from "../conversation/workspace-change.js";
import { useFocusBoundary } from "../shared/focus-boundary.js";
import { ResourceCard } from "./card.js";
import { ResourceText, canReadText } from "./text.js";
import shared from "../shared/styles.module.css";
import styles from "./reader.module.css";

export function ResultsReader({
  entries,
  selectedKey,
  select,
  close,
  narrow,
  client,
  onSnapshot,
  onError,
}: {
  readonly entries: readonly ResultEntry[];
  readonly selectedKey: string | undefined;
  readonly select: (key: string | undefined) => void;
  readonly close: () => void;
  readonly narrow: boolean;
  readonly client: Client;
  readonly onSnapshot: (snapshot: Snapshot) => void;
  readonly onError: (message: string) => void;
}): ReactNode {
  const { t } = useAppTranslation("resources");
  const { t: changes } = useAppTranslation("changes");
  const { t: controls } = useAppTranslation("controls");
  const selected = entries.find((entry) => entry.key === selectedKey);
  const container = useRef<HTMLElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const boundary = useFocusBoundary({
    active: narrow,
    containerRef: container,
    returnFocusRef: returnFocus,
    initialFocusSelector: '[data-ui-action="close-results"]',
  });
  const title = (entry: ResultEntry) =>
    "changeGroup" in entry ? (groupFilePaths(entry.changeGroup).length === 1 ? groupFilePaths(entry.changeGroup)[0] : changes("changed")) : "change" in entry
      ? (entry.change.title ?? entry.change.files[0]?.path ?? controls("resourceKind.patch"))
      : entry.resource.label ?? controls(`resourceKind.${entry.resource.kind}`);
  useLayoutEffect(() => {
    container.current?.querySelector<HTMLButtonElement>('[data-ui-action="close-results"]')?.focus();
  }, []);
  return (
    <aside
      ref={container}
      className={styles.panel}
      data-ui-context-panel
      data-ui-results-reader
      role={narrow ? "dialog" : "region"}
      aria-modal={narrow ? true : undefined}
      aria-label={t("results")}
      onKeyDown={(event) => {
        boundary.handleKeyDown(event);
        if (
          event.key === "Escape" &&
          !event.defaultPrevented &&
          !(
            event.target instanceof Element &&
            event.target.closest('dialog[open], [role="menu"], [role="listbox"]')
          )
        ) {
          event.preventDefault();
          close();
        }
      }}
    >
      <header className={styles.header}>
        {selected && entries.length > 1 ? (
          <button
            type="button"
            className={shared["icon-button"]}
            aria-label={t("allResults")}
            onClick={() => select(undefined)}
          >
            <ArrowLeft size={16} aria-hidden="true" />
          </button>
        ) : (
          <FolderOpen size={17} aria-hidden="true" />
        )}
        <strong>{selected ? title(selected) : t("results")}</strong>
        <button
          type="button"
          className={shared["icon-button"]}
          data-ui-action="close-results"
          aria-label={t("closeResults")}
          onClick={close}
        >
          <X size={17} aria-hidden="true" />
        </button>
      </header>
      <div className={styles.body} key={selected?.key ?? "list"}>
        {!selected ? (
          <ul className={styles.list}>
            {entries.map((entry, index) => (
              <li key={entry.key}>
                <button type="button" onClick={() => select(entry.key)}>
                  <FileText size={17} aria-hidden="true" />
                  <span>{title(entry)}</span>
                  <small>
                    {"resource" in entry ? entry.resource.mediaType : "changeGroup" in entry ? entry.changeGroup.changes[0]?.folder : entry.change.folder}
                  </small>
                  <ChevronRight size={15} aria-hidden="true" />
                  <span className={shared["sr-only"]}>{index + 1}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <ResultReaderContext.Provider value={undefined}>
            {"changeGroup" in selected ? (
              <WorkspaceChangeGroupDetails group={selected.changeGroup} sessionId={selected.sessionId}
                client={client} onSnapshot={onSnapshot} onError={onError} />
            ) : "change" in selected ? (
              <WorkspaceChangeCard
                change={selected.change}
                sessionId={selected.sessionId}
                client={client}
                onSnapshot={onSnapshot}
                onError={onError}
                initiallyExpanded
              />
            ) : canReadText(selected.resource) ? (
              <ResourceText
                client={client}
                resource={selected.resource}
                sessionId={selected.sessionId}
              />
            ) : (
              <ResourceCard
                client={client}
                resource={selected.resource}
                sessionId={selected.sessionId}
              />
            )}
          </ResultReaderContext.Provider>
        )}
      </div>
    </aside>
  );
}

export function useResultsSelection(scope: string) {
  const opener = useRef<{ scope: string; element: HTMLElement } | undefined>(undefined);
  const restore = useRef(false);
  const [state, setState] = useState<{
    scope: string;
    key?: string;
    entry?: ResultEntry;
    open: boolean;
  }>({ scope, open: false });
  useLayoutEffect(() => {
    if (state.open || !restore.current) return;
    restore.current = false;
    const target = opener.current;
    opener.current = undefined;
    if (target?.scope === scope && target.element.isConnected && !target.element.closest("[inert]")) target.element.focus({ preventScroll: true });
  }, [state.open, scope]);
  // A new session cannot display even one frame of the previous session's result.
  if (state.scope !== scope) setState({ scope, open: false });
  return {
    open: state.scope === scope && state.open,
    selected: state.scope === scope ? state.key : undefined,
    entry: state.scope === scope ? state.entry : undefined,
    show: (key?: string, entry?: ResultEntry) => {
      if (!state.open || state.scope !== scope) {
        const element = document.activeElement;
        opener.current = element instanceof HTMLElement ? { scope, element } : undefined;
      }
      restore.current = false;
      setState({
        scope,
        open: true,
        ...(key === undefined ? {} : { key }),
        ...(entry === undefined || entry.key !== key ? {} : { entry }),
      });
    },
    close: () => {
      const active = document.activeElement;
      restore.current = state.open && (active === document.body || (active instanceof Element && active.closest("[data-ui-results-reader]") !== null));
      setState({ scope, open: false });
    },
  };
}
