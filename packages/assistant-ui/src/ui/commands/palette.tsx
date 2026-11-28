import { Dialog } from "@base-ui/react/dialog";
import { isAssistantLibrary, summarizeAssistant, type AssistantSummary } from "@wanex/assistant/assistants";
import { usePortalContainer } from "../primitives/portal.js";
import { resolveReturnFocus } from "../shared/active-layer.js";
import type {
  ChannelAccountView,
  Client,
  NavigationSearchHit,
  NavigationSession,
  NavigationTeam,
  SessionNavigation,
} from "../../client/contracts.js";
import commandsStyles from "./styles.module.css";
import { useAppTranslation } from "../../i18n/provider.js";
import { commandTitle } from "./presentation.js";
import { Archive, ArrowLeft, MessageCircle, Sliders, X } from "../icons/index.js";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import type {
  CommandPaletteItem,
  ConversationSearchHit,
  Snapshot,
} from "../../application/model.js";
import type { DispatchAction } from "../shared/action.js";
import {
  createCommandInputDraft,
  type CommandInputDraft,
} from "./input.js";
import { CommandCatalog, conversationChoices, filterCommands, type ConversationChoice, type Shortcut } from "./catalog.js";
import { CommandInput, CommandReview, CommandResult, CommandPending } from "./flow.js";
import {
  buildSearchConversationRequest,
  countActiveSearchFilters,
  DEFAULT_SEARCH_FILTERS,
  formatSearchHitDate,
  parseSearchTerms,
  SearchFilterBar,
  type SearchFilterState,
} from "./search-filters.js";

type CommandStage = "catalog" | "input" | "previewing" | "review" | "executing" | "result";

export interface ArchivedPreviewTarget {
  readonly sequence?: number;
  readonly query?: string;
}

export function CommandPalette({
  client,
  snapshot,
  navigation,
  shortcuts,
  open,
  busy,
  dispatch,
  returnFocusRef,
  onClose,
  onPreviewArchived,
  onSelectSearchHit,
}: {
  readonly client?: Client;
  readonly snapshot: Snapshot;
  readonly navigation?: SessionNavigation;
  readonly shortcuts?: readonly Shortcut[];
  readonly open: boolean;
  readonly busy: boolean;
  readonly dispatch: DispatchAction;
  readonly returnFocusRef: RefObject<HTMLElement | null>;
  readonly onClose: () => void;
  readonly onPreviewArchived?: (session: NavigationSession, target?: ArchivedPreviewTarget) => void;
  readonly onSelectSearchHit?: (hit: ConversationSearchHit, query: string) => void;
}): ReactNode {
  const { t, i18n } = useAppTranslation("commands");
  const { t: controlsT } = useAppTranslation("controls");
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [stage, setStage] = useState<CommandStage>("catalog");
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<SearchFilterState>(DEFAULT_SEARCH_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [assistants, setAssistants] = useState<readonly AssistantSummary[]>([]);
  const [channels, setChannels] = useState<readonly ChannelAccountView[]>([]);
  const metadataStatusRef = useRef<"idle" | "loading" | "loaded">("idle");
  const metadataEpochRef = useRef(0);
  const [searchHits, setSearchHits] = useState<readonly NavigationSearchHit[]>([]);
  const [searchingMessages, setSearchingMessages] = useState(false);
  const [activeKey, setActiveKey] = useState<string>();
  const [selectedId, setSelectedId] = useState<string>();
  const [input, setInput] = useState<CommandInputDraft>();
  const drafts = useRef(new Map<string, { readonly schema: string; readonly value: CommandInputDraft }>());
  const scope = snapshot.conversation.sessionId ?? "new";
  const epoch = useRef(0);
  const selectedDefinition = useRef<string | undefined>(undefined);
  const [submittedInput, setSubmittedInput] = useState<unknown>();
  const [previewBaseline, setPreviewBaseline] = useState<number>();
  const [executionBaseline, setExecutionBaseline] = useState<number>();
  const [requestError, setRequestError] = useState<"previewFailed" | "executeFailed">();
  const operation = useRef<symbol | undefined>(undefined);
  const focusRequested = useRef(false);
  const dismissed = useRef(false);
  const portal = usePortalContainer();
  const navigationSearchRef = useRef(navigation?.searchConversations);
  navigationSearchRef.current = navigation?.searchConversations;
  const hasNavigationSearch = navigation?.searchConversations !== undefined;
  const canSearchMessages = hasNavigationSearch || client?.searchConversations !== undefined;
  const sessions: readonly NavigationSession[] = navigation?.sessions ?? snapshot.view.recentSessions;
  const groups: readonly NavigationTeam[] = navigation?.groups ?? snapshot.team.conversations;
  const commands = snapshot.view.commandPalette.rows;
  const filtered = useMemo(() => filterCommands(commands, search, t), [commands, search, t]);
  const selected = commands.find((command) => command.id === selectedId);
  const preview = snapshot.view.commandPreview;
  const execution = snapshot.view.commandExecution;
  const currentPreview = preview.commandId === selectedId &&
      preview.updatedAt !== previewBaseline
    ? preview
    : undefined;
  const currentExecution = execution.commandId === selectedId &&
      execution.updatedAt !== executionBaseline
    ? execution
    : undefined;
  const activeFilterCount = countActiveSearchFilters(filters);
  const highlightTerms = useMemo(() => parseSearchTerms(search), [search]);

  useLayoutEffect(() => {
    epoch.current++;
    dismissed.current = !open;
    if (!open) return;
    focusRequested.current = true;
    selectedDefinition.current = undefined;
    setStage("catalog");
    setSearch("");
    setFilters(DEFAULT_SEARCH_FILTERS);
    setFiltersOpen(false);
    setSearchHits([]);
    setSearchingMessages(false);
    setActiveKey(undefined);
    setSelectedId(undefined);
    setInput(undefined);
    setSubmittedInput(undefined);
    setPreviewBaseline(undefined);
    setExecutionBaseline(undefined);
    setRequestError(undefined);
  }, [open]);

  useEffect(() => {
    metadataEpochRef.current += 1;
    metadataStatusRef.current = "idle";
    setAssistants([]);
    setChannels([]);
  }, [client]);

  useEffect(() => () => {
    epoch.current++;
    metadataEpochRef.current += 1;
    operation.current = undefined;
  }, []);

  const needsMetadata =
    open &&
    (filtersOpen || searchHits.some((hit) => hit.assistantId !== undefined || hit.channelId !== undefined));

  useEffect(() => {
    if (!needsMetadata || !client || metadataStatusRef.current !== "idle") return;
    const requestEpoch = metadataEpochRef.current;
    metadataStatusRef.current = "loading";
    let anyFailed = false;
    const loadAssistants = typeof client.dispatchAction === "function"
      ? client
          .dispatchAction({ type: "list-assistants" })
          .then((result) => {
            if (metadataEpochRef.current !== requestEpoch) return;
            if (!result?.ok) {
              anyFailed = true;
              return;
            }
            if (
              result.output?.kind !== "web.assistant-library" ||
              !isAssistantLibrary(result.output.result)
            ) {
              return;
            }
            setAssistants(
              result.output.result.assistants
                .filter((profile) => !profile.archived)
                .map(summarizeAssistant),
            );
          })
          .catch(() => {
            anyFailed = true;
          })
      : Promise.resolve();
    const loadChannels = client.channelSettings?.listChannels
      ? client.channelSettings
          .listChannels()
          .then((items) => {
            if (metadataEpochRef.current === requestEpoch) setChannels(items);
          })
          .catch(() => {
            anyFailed = true;
          })
      : Promise.resolve();
    void Promise.all([loadAssistants, loadChannels]).finally(() => {
      if (metadataEpochRef.current === requestEpoch) {
        metadataStatusRef.current = anyFailed ? "idle" : "loaded";
      }
    });
  }, [client, needsMetadata]);

  useEffect(() => {
    const request = buildSearchConversationRequest(search, filters);
    if (!open || stage !== "catalog" || !request || !canSearchMessages) {
      setSearchHits([]);
      setSearchingMessages(false);
      return;
    }
    const controller = new AbortController();
    setSearchingMessages(true);
    const runSearch = () => {
      const navSearch = navigationSearchRef.current;
      const promise = navSearch
        ? navSearch(request, { signal: controller.signal })
        : client!.searchConversations!(request, { signal: controller.signal }).then(
            (result) => result.hits,
          );
      void promise.then(
        (hits) => {
          if (controller.signal.aborted) return;
          setSearchHits(hits);
          setSearchingMessages(false);
        },
        () => {
          if (controller.signal.aborted) return;
          setSearchHits([]);
          setSearchingMessages(false);
        },
      );
    };
    const timer = setTimeout(runSearch, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    canSearchMessages,
    client,
    filters,
    hasNavigationSearch,
    open,
    search,
    stage,
  ]);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!open || panel === null) return;
    const active = document.activeElement;
    if (!focusRequested.current && active instanceof HTMLElement && panel.contains(active) &&
      active.matches('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled)')) return;
    focusRequested.current = false;
    const target = panel.querySelector<HTMLElement>(stage === "catalog" ? '[data-ui-command-search]' : stage === "input"
      ? '[data-ui-command-input] input:not([type="hidden"]):not(:disabled), [data-ui-command-input] button:not(:disabled)'
      : '[data-ui-command-preview] button:not(:disabled), [data-ui-command-execution] button:not(:disabled), [data-ui-command-pending]');
    (target ?? panel).focus({ preventScroll: true });
  }, [open, stage, selectedId, currentPreview !== undefined, currentExecution !== undefined]);

  useLayoutEffect(() => {
    if (selectedId === undefined || selectedDefinition.current === JSON.stringify([scope, selected?.id, selected?.input])) return;
    epoch.current++;
    selectedDefinition.current = undefined;
    focusRequested.current = true;
    setRequestError(undefined);
    setStage("catalog"); setSelectedId(undefined); setInput(undefined); setSubmittedInput(undefined);
  }, [scope, selectedId, selected]);

  function closeFromKeyboard(event: KeyboardEvent<HTMLElement>): void {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (stage !== "catalog" && !busy && operation.current === undefined) {
        backToCatalog();
        return;
      }
      dismiss();
      return;
    }
  }

  function dismiss(): void {
    if (dismissed.current) return;
    dismissed.current = true;
    epoch.current++;
    onClose();
  }

  function selectCommand(command: CommandPaletteItem): void {
    if (!open || dismissed.current || busy || operation.current !== undefined) return;
    epoch.current++;
    selectedDefinition.current = JSON.stringify([scope, command.id, command.input]);
    setSelectedId(command.id);
    setPreviewBaseline(snapshot.view.commandPreview.updatedAt);
    setExecutionBaseline(snapshot.view.commandExecution.updatedAt);
    setRequestError(undefined);
    focusRequested.current = true;
    if (command.input.mode === "generated") {
      const saved = drafts.current.get(JSON.stringify([scope, command.id]));
      setInput(saved?.schema === JSON.stringify(command.input) ? saved.value : createCommandInputDraft(command.input.root));
      setStage("input");
      return;
    }
    if (command.input.mode === "unsupported") {
      setStage("input");
      return;
    }
    void previewCommand(command, undefined);
  }

  async function previewCommand(command: CommandPaletteItem, commandInput: unknown): Promise<void> {
    if (!open || dismissed.current || busy || operation.current !== undefined) return;
    const request = Symbol(); operation.current = request;
    const requestEpoch = epoch.current;
    setRequestError(undefined);
    setSubmittedInput(commandInput);
    setPreviewBaseline(snapshot.view.commandPreview.updatedAt);
    setStage("previewing");
    let accepted = false;
    try { accepted = await dispatch({
      type: "preview-command",
      input: {
        commandId: command.id,
        ...(commandInput === undefined ? {} : { input: commandInput }),
      },
    }); } catch { /* The palette reports its own safe feedback; no automatic retry. */ }
    finally { if (operation.current === request) operation.current = undefined; }
    if (requestEpoch === epoch.current) {
      setRequestError(accepted ? undefined : "previewFailed");
      setStage(accepted ? "review" : command.input.mode === "generated" ? "input" : "catalog");
    }
  }

  async function executeCommand(): Promise<void> {
    if (!open || dismissed.current || busy || operation.current !== undefined || selected === undefined || currentPreview?.state !== "runnable") return;
    const request = Symbol(); operation.current = request;
    const requestEpoch = epoch.current;
    setExecutionBaseline(snapshot.view.commandExecution.updatedAt);
    setStage("executing");
    setRequestError(undefined);
    let accepted = false;
    try { accepted = await dispatch({
      type: "execute-command",
      input: {
        commandId: selected.id,
        ...(submittedInput === undefined ? {} : { input: submittedInput }),
      },
    }); } catch { /* A failed acknowledgement never becomes an implicit replay. */ }
    finally { if (operation.current === request) operation.current = undefined; }
    if (requestEpoch === epoch.current) {
      setRequestError(accepted ? undefined : "executeFailed");
      setStage(accepted ? "result" : "review");
    }
  }

  function backToCatalog(): void {
    if (!open || dismissed.current || busy || operation.current !== undefined) return;
    epoch.current++;
    selectedDefinition.current = undefined;
    setStage("catalog");
    setSelectedId(undefined);
    setInput(undefined);
    setSubmittedInput(undefined);
    setRequestError(undefined);
    focusRequested.current = true;
  }

  const assistantNames = useMemo(
    () => new Map(assistants.map((item) => [item.id, item.name])),
    [assistants],
  );
  const channelNames = useMemo(
    () => new Map(channels.map((item) => [item.channelId, item.label])),
    [channels],
  );

  return (
    <Dialog.Root open={open} onOpenChange={(value, detail) => {
      const event = detail.event;
      if (('isComposing' in event && event.isComposing === true) || ('keyCode' in event && event.keyCode === 229)) { detail.cancel(); return; }
      if (!value) dismiss();
    }}><Dialog.Portal container={portal}>
    <Dialog.Backdrop className={commandsStyles.backdrop}/>
    <Dialog.Popup render={<section/>}
      initialFocus={() => panelRef.current?.querySelector<HTMLInputElement>("[data-ui-command-search]") ?? false}
      finalFocus={() => resolveReturnFocus(returnFocusRef.current, { requireInteractive: false })}
      ref={panelRef}
      className={commandsStyles["command-palette"]}
      role="dialog"
      aria-modal="true"
      aria-label={t("commands")}
      data-ui-command-palette
      inert={!open}
      aria-busy={busy || stage === "previewing" || stage === "executing"}
      onKeyDown={closeFromKeyboard}
    >
      {stage !== "catalog" ? <header className={commandsStyles["command-header"]}>
        <button type="button" aria-label={t("backToCommands")} title={t("back")} disabled={busy || stage === "previewing" || stage === "executing"} onClick={backToCatalog}>
          <ArrowLeft size={18} />
        </button>
        <strong>{selected ? commandTitle(selected, t) : t("command")}</strong>
        <button type="button" aria-label={t("closeCommands")} title={t("close")} onClick={dismiss}>
          <X size={18} />
        </button>
      </header> : null}
      {stage === "catalog" ? (() => {
        const localConversations = conversationChoices(sessions, groups, search, dispatch, dismiss, shortcuts !== undefined);
        const localActiveIds = new Set(sessions.map((row) => row.sessionId));
        const archivedRows: readonly NavigationSession[] = navigation?.archived ?? snapshot.view.archivedSessions;
        const trimmedSearch = search.trim();
        const messageChoices: ConversationChoice[] = searchHits
          .filter((hit) => {
            if (hit.status === "archived") return onPreviewArchived !== undefined;
            if (activeFilterCount === 0 && hit.matchedIn === "title" && localActiveIds.has(hit.sessionId)) return false;
            return true;
          })
          .map((hit) => {
            const title = hit.title.trim() || controlsT("newConversation");
            const badges: string[] = [];
            if (hit.status === "archived") badges.push(t("archivedBadge"));
            if (hit.messageRole === "user") badges.push(t("youBadge"));
            else if (hit.messageRole === "assistant") badges.push(t("assistantBadge"));
            if (hit.sourceKind === "channel") {
              badges.push((hit.channelId && channelNames.get(hit.channelId)) || t("channelBadge"));
            }
            if (hit.assistantId) {
              const name = assistantNames.get(hit.assistantId);
              if (name) badges.push(name);
            }
            if (hit.matchCount !== undefined && hit.matchCount > 1) {
              badges.push(t("matchCount", { count: hit.matchCount }));
            }
            const dateLabel = formatSearchHitDate(hit.messageCreatedAt ?? hit.updatedAt, i18n.language);

            if (hit.status === "archived") {
              const archivedRow: NavigationSession = archivedRows.find((row) =>
                row.sessionId === hit.sessionId &&
                (hit.navigation === undefined || row.navigation?.key === hit.navigation.key)
              ) ?? {
                sessionId: hit.sessionId,
                label: title,
                kind: "agent",
                status: "archived",
                revision: hit.revision,
                createdAt: hit.updatedAt,
                updatedAt: hit.updatedAt,
                selected: false,
                archived: true,
                ...(hit.navigation === undefined ? {} : { navigation: hit.navigation }),
              };
              const location = hit.navigation?.locationLabel ?? archivedRow.navigation?.locationLabel;
              const subtitle = [location, dateLabel].filter(Boolean).join(" · ");
              return {
                key: hit.navigation ? `search-archived:${hit.navigation.key}` : `search-archived:${hit.sessionId}`,
                title,
                subtitle,
                badges,
                ...(hit.snippet === undefined ? {} : { snippet: hit.snippet }),
                icon: <Archive size={16} />,
                select: () => {
                  dismiss();
                  const target: ArchivedPreviewTarget | undefined =
                    hit.messageSequence !== undefined || trimmedSearch.length > 0
                      ? {
                          ...(hit.messageSequence === undefined ? {} : { sequence: hit.messageSequence }),
                          ...(trimmedSearch.length === 0 ? {} : { query: trimmedSearch }),
                        }
                      : undefined;
                  if (target !== undefined) onPreviewArchived?.(archivedRow, target);
                  else onPreviewArchived?.(archivedRow);
                },
              };
            }
            const known = sessions.find((row) =>
              row.sessionId === hit.sessionId &&
              (hit.navigation === undefined || row.navigation?.key === hit.navigation.key)
            );
            const location = hit.navigation?.locationLabel ?? known?.navigation?.locationLabel;
            const subtitle = [location, dateLabel].filter(Boolean).join(" · ");
            return {
              key: hit.navigation ? `search-message:${hit.navigation.key}` : `search-message:${hit.sessionId}`,
              title: known?.label ?? title,
              subtitle,
              badges,
              ...(hit.snippet === undefined ? {} : { snippet: hit.snippet }),
              icon: <MessageCircle size={16} />,
              select: () => {
                dismiss();
                if (hit.messageSequence !== undefined) {
                  onSelectSearchHit?.(hit, trimmedSearch);
                }
                if (hit.navigation) hit.navigation.select();
                else if (known?.navigation) known.navigation.select();
                else void dispatch({ type: "select-session", sessionId: hit.sessionId });
              },
            };
          });
        const filterTrigger = canSearchMessages ? (
          <button
            type="button"
            className={commandsStyles["command-filter-toggle"]}
            data-ui-search-filter-toggle
            data-active={filtersOpen || activeFilterCount > 0 ? "true" : undefined}
            aria-label={t("searchFilters")}
            aria-expanded={filtersOpen}
            title={t("searchFilters")}
            onClick={() => setFiltersOpen((current) => !current)}
          >
            <Sliders size={15} aria-hidden="true" />
            {activeFilterCount > 0 ? (
              <span className={commandsStyles["command-filter-count"]}>{activeFilterCount}</span>
            ) : null}
          </button>
        ) : undefined;
        const filterBar = canSearchMessages && filtersOpen ? (
          <SearchFilterBar
            filters={filters}
            assistants={assistants}
            channels={channels}
            onChange={(next) => {
              setFilters(next);
              setActiveKey(undefined);
            }}
            onReset={() => {
              setFilters(DEFAULT_SEARCH_FILTERS);
              setActiveKey(undefined);
            }}
          />
        ) : undefined;
        return (
          <CommandCatalog
            commands={filtered}
            conversations={localConversations}
            messageMatches={messageChoices}
            searchingMessages={searchingMessages}
            highlightTerms={highlightTerms}
            hasActiveFilters={activeFilterCount > 0}
            {...(filterTrigger === undefined ? {} : { filterTrigger })}
            {...(filterBar === undefined ? {} : { filterBar })}
            {...(shortcuts === undefined ? {} : { shortcuts })}
            onClose={dismiss}
            search={search}
            activeKey={activeKey}
            setSearch={setSearch}
            setActiveKey={setActiveKey}
            selectCommand={selectCommand}
          />
        );
      })() : selected === undefined ? null : stage === "input" ? (
        <CommandInput
          command={selected}
          value={input}
          busy={busy}
          onChange={value => {
            drafts.current.set(JSON.stringify([scope, selected.id]), { schema: JSON.stringify(selected.input), value });
            setInput(value);
          }}
          onSubmit={(value) => void previewCommand(selected, value)}
        />
      ) : stage === "previewing" ? (
        <CommandPending label={t("reviewingCommand")} />
      ) : stage === "review" ? (
        <CommandReview
          preview={currentPreview}
          busy={busy}
          execute={() => void executeCommand()}
          retry={() => void previewCommand(selected, submittedInput)}
        />
      ) : stage === "executing" ? (
        <CommandPending label={t("runningCommand")} />
      ) : (
        <CommandResult
          execution={currentExecution}
          activity={snapshot.view.executionActivity}
          busy={busy}
          retry={() => void executeCommand()}
          close={dismiss}
        />
      )}
      {requestError ? <p className={commandsStyles["command-error"]} role="alert" data-ui-command-error>{t(requestError)}</p> : null}
    </Dialog.Popup></Dialog.Portal></Dialog.Root>
  );
}
