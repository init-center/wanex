import {
  isA2uiMediaType,
  isHtmlArtifactResource,
  isMcpAppMediaType,
} from "@wanex/assistant/ui-cards";
import { A2uiCard } from "../cards/a2ui-card.js";
import { usePopoutCard } from "../cards/card-context.js";
import { HtmlArtifactCard } from "../cards/html-artifact-card.js";
import { McpAppCard } from "../cards/mcp-app-card.js";
import { readActiveShellAppearance } from "../cards/sandbox-theme.js";
import {
  ResultReaderContext,
  changedResultFiles,
  retainOpenResultHistory,
  type ResultEntry,
} from "./results.js";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Snapshot } from "../../application/model.js";
import type { Client } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import {
  ArrowLeft,
  ChevronRight,
  ExternalLink,
  FileCode,
  FilePenLine,
  FileX2,
  FolderOpen,
  X,
} from "../icons/index.js";
import { WorkspaceChangeGroupDetails } from "../conversation/workspace-change-group.js";
import { groupFilePaths } from "../conversation/workspace-change-groups.js";
import { WorkspaceChangeCard } from "../conversation/workspace-change.js";
import { useFocusBoundary } from "../shared/focus-boundary.js";
import { FilePaper, resourceFormat } from "./presentation.js";
import { formatResourceSize } from "./card.js";
import { ResourceCard } from "./card.js";
import { ResourceText, canReadText } from "./text.js";
import { WorkbenchEmpty } from "../workbench/empty.js";
import { usePaneMotion } from "../workbench/use-pane-motion.js";
import shared from "../shared/styles.module.css";
import styles from "./reader.module.css";

export function ResultsReader({
  entries,
  selectedKey,
  select,
  close,
  narrow,
  embedded = false,
  client,
  onSnapshot,
  onError,
}: {
  readonly entries: readonly ResultEntry[];
  readonly selectedKey: string | undefined;
  readonly select: (key: string | undefined) => void;
  readonly close: () => void;
  readonly narrow: boolean;
  readonly embedded?: boolean;
  readonly client: Client;
  readonly onSnapshot: (snapshot: Snapshot) => void;
  readonly onError: (message: string) => void;
}): ReactNode {
  const { t, i18n } = useAppTranslation("resources");
  const { t: changes } = useAppTranslation("changes");
  const { t: controls } = useAppTranslation("controls");
  const popout = usePopoutCard();
  const previousSelection = useRef<ResultEntry | undefined>(undefined);
  const selected = retainOpenResultHistory(
    entries.find((entry) => entry.key === selectedKey),
    previousSelection.current,
    entries,
  );
  const selectedCardProtocol =
    selected && "resource" in selected
      ? isA2uiMediaType(selected.resource.mediaType)
        ? ("a2ui" as const)
        : isMcpAppMediaType(selected.resource.mediaType)
          ? ("mcp-app" as const)
          : isHtmlArtifactResource(selected.resource)
            ? ("html-artifact" as const)
            : undefined
      : undefined;
  useLayoutEffect(() => {
    previousSelection.current = selected;
  }, [selected]);
  const changedFiles = changedResultFiles(entries);
  const container = useRef<HTMLElement>(null);
  usePaneMotion(container, selected?.key ?? "list", {
    from: selected ? 28 : -28,
    animateInitial: false,
  });
  const body = useRef<HTMLDivElement>(null);
  const [textActions, setTextActions] = useState<HTMLSpanElement | null>(null);
  const listPosition = useRef(0);
  const returnRow = useRef<string | undefined>(undefined);
  const focusIntent = useRef<"detail" | "list" | undefined>(undefined);
  const returnFocus = useRef<HTMLElement | null>(null);
  const boundary = useFocusBoundary({
    active: narrow,
    containerRef: container,
    returnFocusRef: returnFocus,
    initialFocusSelector: '[data-ui-action="close-results"]',
  });
  const title = (entry: ResultEntry) =>
    "changeGroup" in entry
      ? groupFilePaths(entry.changeGroup).length === 1
        ? groupFilePaths(entry.changeGroup)[0]
        : changes("changed")
      : "change" in entry
        ? (entry.change.title ?? entry.change.files[0]?.path ?? controls("resourceKind.patch"))
        : (entry.resource.label ?? controls(`resourceKind.${entry.resource.kind}`));
  useLayoutEffect(() => {
    if (!embedded)
      container.current
        ?.querySelector<HTMLButtonElement>('[data-ui-action="close-results"]')
        ?.focus();
  }, [embedded]);
  useLayoutEffect(() => {
    if (!focusIntent.current) return;
    if (selected && focusIntent.current === "detail") {
      container.current
        ?.querySelector<HTMLButtonElement>('[data-ui-action="all-results"]')
        ?.focus({ preventScroll: true });
    } else if (!selected && focusIntent.current === "list") {
      if (body.current) body.current.scrollTop = listPosition.current;
      const row = [
        ...(body.current?.querySelectorAll<HTMLButtonElement>("[data-ui-result-row]") ?? []),
      ].find((node) => node.dataset.uiResultRow === returnRow.current);
      (row ?? container.current)?.focus({ preventScroll: true });
    } else return;
    focusIntent.current = undefined;
  }, [selected?.key]);
  return (
    <aside
      ref={container}
      tabIndex={-1}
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
      {!embedded || selected ? (
        <header className={styles.header}>
          {selected ? (
            <button
              type="button"
              className={shared["icon-button"]}
              data-ui-action="all-results"
              aria-label={t("allResults")}
              onClick={() => {
                focusIntent.current = "list";
                select(undefined);
              }}
            >
              <ArrowLeft size={18} aria-hidden="true" />
            </button>
          ) : (
            <FolderOpen size={17} aria-hidden="true" />
          )}
          <strong title={selected ? title(selected) : undefined}>
            {selected ? title(selected) : t("results")}
          </strong>
          {selected && "resource" in selected && selectedCardProtocol && popout ? (
            <button
              type="button"
              className={shared["icon-button"]}
              data-ui-action="popout-result"
              aria-label={t("popoutCard")}
              title={t("popoutCard")}
              onClick={() => {
                const appearance = readActiveShellAppearance();
                void popout.openCardPopout({
                  protocol: selectedCardProtocol,
                  sessionId: selected.sessionId,
                  resourceId: selected.resource.resourceId,
                  sha256: selected.resource.sha256,
                  sizeBytes: selected.resource.sizeBytes,
                  kind: selected.resource.kind,
                  ...(selected.resource.mediaType === undefined
                    ? {}
                    : { mediaType: selected.resource.mediaType }),
                  title: title(selected) ?? t("results"),
                  theme: appearance.theme,
                  palette: appearance.palette,
                });
              }}
            >
              <ExternalLink size={16} aria-hidden="true" />
            </button>
          ) : null}
          {selected &&
          "resource" in selected &&
          !selectedCardProtocol &&
          canReadText(selected.resource) ? (
            <span ref={setTextActions} className={styles.actions} />
          ) : null}
          {!embedded ? (
            <button
              type="button"
              className={shared["icon-button"]}
              data-ui-action="close-results"
              aria-label={t("closeResults")}
              onClick={close}
            >
              <X size={17} aria-hidden="true" />
            </button>
          ) : null}
        </header>
      ) : null}
      <div
        ref={body}
        className={styles.body}
        data-ui-result-detail={selected ? true : undefined}
        data-ui-result-card={selectedCardProtocol}
        key={selected?.key ?? "list"}
      >
        {!selected && entries.length === 0 ? (
          <WorkbenchEmpty icon={<FolderOpen size={20} />} title={t("emptyTitle")}>
            {t("emptyDescription")}
          </WorkbenchEmpty>
        ) : !selected ? (
          <>
            {(["deliveries", "changes"] as const).map((kind) => {
              const members =
                kind === "deliveries"
                  ? entries
                      .filter((entry) => "resource" in entry)
                      .map((entry) => ({
                        entry,
                        path: undefined,
                        kind: undefined,
                        folder: undefined,
                        attention: false,
                      }))
                  : changedFiles.files;
              if (!members.length) return null;
              return (
                <section key={kind} data-ui-result-section={kind} className={styles.section}>
                  <h3>
                    {t(kind)}
                    {kind === "deliveries" || changedFiles.complete ? (
                      <span>{kind === "deliveries" ? members.length : changedFiles.fileCount}</span>
                    ) : null}
                  </h3>
                  <ul className={styles.list}>
                    {members.map(({ entry, path, kind: fileKind, folder, attention }, index) => (
                      <li key={JSON.stringify([entry.key, folder, path, attention])}>
                        <button
                          type="button"
                          onClick={() => {
                            listPosition.current = body.current?.scrollTop ?? 0;
                            returnRow.current = JSON.stringify([
                              kind,
                              entry.key,
                              folder,
                              path,
                              attention,
                            ]);
                            focusIntent.current = "detail";
                            select(entry.key);
                          }}
                          data-ui-result-row={JSON.stringify([
                            kind,
                            entry.key,
                            folder,
                            path,
                            attention,
                          ])}
                          data-ui-result-entry={entry.key}
                          data-ui-result-folder={folder}
                          data-ui-result-attention={attention || undefined}
                        >
                          {"resource" in entry ? (
                            <FilePaper resource={entry.resource} />
                          ) : fileKind === "create" ? (
                            <FileCode size={16} aria-hidden="true" />
                          ) : fileKind === "delete" ? (
                            <FileX2 size={17} aria-hidden="true" />
                          ) : (
                            <FilePenLine size={16} aria-hidden="true" />
                          )}
                          <span className={styles.copy}>
                            <strong data-file-path={path === undefined ? undefined : true}>
                              {attention && "change" in entry
                                ? changes(`statuses.${entry.change.status}`)
                                : (path ?? title(entry))}
                            </strong>
                            {"resource" in entry ? (
                              <small>
                                {t(`format.${resourceFormat(entry.resource)}`)} ·{" "}
                                {formatResourceSize(
                                  entry.resource.sizeBytes,
                                  i18n.language === "zh-CN" ? "zh-CN" : "en",
                                )}
                              </small>
                            ) : (folder &&
                                new Set(changedFiles.files.map((file) => file.folder)).size > 1) ||
                              attention ? (
                              <small>
                                {folder}
                                {attention && "change" in entry && entry.change.title
                                  ? ` · ${entry.change.title}`
                                  : ""}
                              </small>
                            ) : null}
                          </span>
                          {"resource" in entry ? (
                            <ChevronRight size={16} aria-hidden="true" />
                          ) : null}
                          <span className={shared["sr-only"]}>{index + 1}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </>
        ) : (
          <ResultReaderContext.Provider value={undefined}>
            {"changeGroup" in selected ? (
              <WorkspaceChangeGroupDetails
                group={selected.changeGroup}
                sessionId={selected.sessionId}
                client={client}
                onSnapshot={onSnapshot}
                onError={onError}
              />
            ) : "change" in selected ? (
              <WorkspaceChangeCard
                change={selected.change}
                sessionId={selected.sessionId}
                client={client}
                onSnapshot={onSnapshot}
                onError={onError}
                initiallyExpanded
              />
            ) : isA2uiMediaType(selected.resource.mediaType) ? (
              <A2uiCard
                client={client}
                resource={selected.resource}
                sessionId={selected.sessionId}
                expanded
                detached
              />
            ) : isMcpAppMediaType(selected.resource.mediaType) ? (
              <McpAppCard
                client={client}
                resource={selected.resource}
                sessionId={selected.sessionId}
                expanded
                detached
              />
            ) : isHtmlArtifactResource(selected.resource) ? (
              <HtmlArtifactCard
                client={client}
                resource={selected.resource}
                sessionId={selected.sessionId}
                expanded
                detached
              />
            ) : canReadText(selected.resource) ? (
              <ResourceText
                client={client}
                resource={selected.resource}
                sessionId={selected.sessionId}
                actions={textActions}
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
    if (target?.scope === scope && target.element.isConnected && !target.element.closest("[inert]"))
      target.element.focus({ preventScroll: true });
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
      restore.current =
        state.open &&
        (active === document.body ||
          (active instanceof Element && active.closest("[data-ui-results-reader]") !== null));
      setState({ scope, open: false });
    },
  };
}
