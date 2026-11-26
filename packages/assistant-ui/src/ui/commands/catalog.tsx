import { useId, useLayoutEffect, type KeyboardEvent, type ReactNode } from "react";
import type { TFunction } from "i18next";
import type { NavigationSession, NavigationTeam } from "../../client/contracts.js";
import type { CommandPaletteItem } from "../../application/model.js";
import { useAppTranslation } from "../../i18n/provider.js";
import type { DispatchAction } from "../shared/action.js";
import { Command, MessageCircle, UsersRound, Search, X } from "../icons/index.js";
import { cx } from "../cx.js";
import { commandTitle, commandCategory } from "./presentation.js";
import { HighlightedText } from "./search-filters.js";
import commandsStyles from "./styles.module.css";

export interface ConversationChoice {
  readonly key: string;
  readonly title: string;
  readonly subtitle: string;
  readonly snippet?: string;
  readonly badge?: string;
  readonly badges?: readonly string[];
  readonly icon: ReactNode;
  readonly select: () => void;
}

export interface Shortcut {
  readonly id: string;
  readonly title: string;
  readonly icon: ReactNode;
  readonly select: () => void;
  readonly slash?: string;
  readonly hotkey?: string;
}

export function conversationChoices(sessions: readonly NavigationSession[], groups: readonly NavigationTeam[], search: string, dispatch: DispatchAction, close: () => void, byRecency: boolean): readonly ConversationChoice[] {
  const query = search.trim().toLocaleLowerCase();
  const matches = (title: string, location?: string) => !query || `${title} ${location ?? ""}`.toLocaleLowerCase().includes(query);
  const choices = [
    ...sessions.filter(row => matches(row.label, row.navigation?.locationLabel)).map(row => ({
      key: `session:${row.navigation?.key ?? row.sessionId}`, title: row.label,
      updatedAt: row.updatedAt,
      subtitle: row.navigation?.locationLabel ?? "", icon: <MessageCircle size={16}/>,
      select: () => { close(); if (row.navigation) row.navigation.select(); else void dispatch({ type: "select-session", sessionId: row.sessionId }); },
    })),
    ...groups.filter(row => matches(row.title, row.navigation?.locationLabel)).map(row => ({
      key: `group:${row.navigation?.key ?? row.conversationId}`, title: row.title,
      updatedAt: row.updatedAt,
      subtitle: row.navigation?.locationLabel ?? "", icon: <UsersRound size={16}/>,
      select: () => { close(); if (row.navigation) row.navigation.select(); else void dispatch({ type: "select-team-conversation", conversationId: row.conversationId }); },
    })),
  ];
  if (byRecency) choices.sort((first, second) => second.updatedAt - first.updatedAt);
  return choices.slice(0, 60);
}

export function CommandCatalog({
  commands,
  conversations,
  messageMatches = [],
  searchingMessages = false,
  highlightTerms = [],
  hasActiveFilters = false,
  filterTrigger,
  filterBar,
  shortcuts,
  search,
  activeKey,
  setSearch,
  setActiveKey,
  selectCommand,
  onClose,
}: {
  readonly commands: readonly CommandPaletteItem[];
  readonly conversations: readonly ConversationChoice[];
  readonly messageMatches?: readonly ConversationChoice[];
  readonly searchingMessages?: boolean;
  readonly highlightTerms?: readonly string[];
  readonly hasActiveFilters?: boolean;
  readonly filterTrigger?: ReactNode;
  readonly filterBar?: ReactNode;
  readonly shortcuts?: readonly Shortcut[];
  readonly onClose: () => void;
  readonly search: string;
  readonly activeKey: string | undefined;
  readonly setSearch: (value: string) => void;
  readonly setActiveKey: (value: string | undefined) => void;
  readonly selectCommand: (command: CommandPaletteItem) => void;
}): ReactNode {
  const { t } = useAppTranslation("commands");
  const listId = useId();
  const titles = commands.map(command => commandTitle(command, t));
  const titleCounts = new Map<string, number>();
  for (const title of titles) titleCounts.set(title, (titleCounts.get(title) ?? 0) + 1);
  const commandItems = commands.map((command, index) => ({ key: `command:${command.id}`, title: titles[index]!,
    subtitle: titleCounts.get(titles[index]!)! > 1 ? `/${command.name}` : "",
    snippet: undefined as string | undefined,
    badge: undefined as string | undefined,
    badges: undefined as readonly string[] | undefined,
    hotkey: undefined as string | undefined,
    highlight: false,
    icon: <Command size={16}/>, select: () => selectCommand(command) }));
  const query = search.trim().toLocaleLowerCase();
  const shortcutItems = (shortcuts ?? [])
    .filter(item => item.title.toLocaleLowerCase().includes(query) || item.slash?.includes(query))
    .map(item => ({ key: `shortcut:${item.id}`, title: item.title, subtitle: "", snippet: undefined as string | undefined, badge: undefined as string | undefined, badges: undefined as readonly string[] | undefined, hotkey: item.hotkey, highlight: false, icon: item.icon,
      select: () => { onClose(); item.select(); } }));
  const conversationItems = conversations.map(item => ({ ...item, hotkey: undefined as string | undefined, highlight: highlightTerms.length > 0 }));
  const messageItems = messageMatches.map(item => ({ ...item, hotkey: undefined as string | undefined, highlight: highlightTerms.length > 0 }));
  const messageSectionLabel = hasActiveFilters && !query ? ("filteredResults" as const) : ("messageMatches" as const);
  const sections = hasActiveFilters
    ? (messageItems.length > 0 ? [{ label: messageSectionLabel, items: messageItems }] : [])
    : shortcuts === undefined
      ? [
        { label: "commands" as const, items: commandItems },
        { label: "conversations" as const, items: conversationItems },
        ...(messageItems.length > 0 ? [{ label: "messageMatches" as const, items: messageItems }] : []),
      ]
      : [
        { label: "conversations" as const, items: query ? conversationItems : conversationItems.slice(0, 5) },
        ...(query && messageItems.length > 0 ? [{ label: "messageMatches" as const, items: messageItems }] : []),
        { label: "commands" as const, items: [...shortcutItems, ...commandItems] },
      ];
  const items = sections.flatMap(section => section.items.map((item, index) => ({
    ...item, heading: index === 0 ? section.label : undefined,
  })));
  const index = Math.max(0, items.findIndex(item => item.key === activeKey));
  const active = items[index];
  useLayoutEffect(() => {
    if (activeKey !== active?.key) setActiveKey(active?.key);
  }, [active?.key, activeKey, setActiveKey]);
  function navigate(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (items.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      const next = (index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      setActiveKey(items[next]!.key);
    } else if (event.key === "Enter" && active) {
      event.preventDefault(); active.select();
    }
  }
  return (
    <div className={commandsStyles["command-catalog"]}>
      <div className={cx(commandsStyles["command-search"], filterTrigger !== undefined && commandsStyles["command-search-with-filter"])}>
        <Search size={18} />
        <input
          data-ui-command-search
          aria-label={t("searchConversationsAndCommands")}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={items.length > 0}
          aria-controls={items.length === 0 ? undefined : listId}
          aria-activedescendant={active === undefined ? undefined : `${listId}-${index}`}
          value={search}
          placeholder={t("searchConversationsAndCommands")}
          autoComplete="off"
          onChange={(event) => {
            setSearch(event.target.value);
            setActiveKey(undefined);
          }}
          onKeyDown={navigate}
        />
        {filterTrigger}
        <button className={commandsStyles["command-close"]} type="button" aria-label={t("closeCommands")} onClick={onClose}><X size={18}/></button>
      </div>
      {filterBar}
      {items.length === 0 ? <p className={commandsStyles["command-empty"]} role="status">{searchingMessages ? t("searchingMessages") : t("noMatchingCommands")}</p> : <ul id={listId} role="listbox" aria-label={t("searchConversationsAndCommands")}>
        {items.map((item, at) => {
          const allBadges = item.badges && item.badges.length > 0
            ? item.badges
            : item.badge
              ? [item.badge]
              : [];
          return <li key={item.key} role="presentation">
          {item.heading ? <div className={commandsStyles["command-group"]} aria-hidden="true">{t(item.heading)}</div> : null}
          <button type="button" role="option" id={`${listId}-${at}`} tabIndex={-1} aria-selected={at === index} ref={node => { if (at === index) node?.scrollIntoView?.({ block: "nearest" }); }}
          data-ui-search-result={item.key} data-ui-command={item.key.startsWith("command:") ? item.key.slice(8) : undefined}
          onPointerMove={() => setActiveKey(item.key)} onClick={item.select}>
            {item.icon}
            <span className={commandsStyles["command-copy"]}>
              <span className={commandsStyles["command-title-row"]}>
                <span className={commandsStyles["command-title"]}>
                  {item.highlight ? <HighlightedText text={item.title} terms={highlightTerms} /> : item.title}
                </span>
                {allBadges.map((badge, badgeIndex) => (
                  <span key={`${badge}:${badgeIndex}`} className={commandsStyles["command-badge"]}>{badge}</span>
                ))}
              </span>
              {item.snippet ? (
                <span className={commandsStyles["command-snippet"]}>
                  {item.highlight ? <HighlightedText text={item.snippet} terms={highlightTerms} /> : item.snippet}
                </span>
              ) : null}
            </span>
            {item.subtitle ? <small>{item.subtitle}</small> : null}
            {item.hotkey ? <kbd className={commandsStyles["command-kbd"]}>{item.hotkey}</kbd> : null}
          </button></li>;
        })}
      </ul>}

    </div>
  );
}

export function filterCommands(
  commands: readonly CommandPaletteItem[],
  search: string,
  t: TFunction<"commands">,
): readonly CommandPaletteItem[] {
  const query = search.trim().toLocaleLowerCase();
  if (query.length === 0) return commands;
  return commands.filter((command) => [
    command.title,
    commandTitle(command, t),
    command.name,
    `/${command.name}`,
    command.category ?? "",
    commandCategory(command, t) ?? "",
  ].some((value) => value.toLocaleLowerCase().includes(query)));
}
