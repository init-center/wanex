import { useId, type KeyboardEvent, type ReactNode } from "react";
import type { TFunction } from "i18next";
import type { NavigationSession, NavigationTeam } from "../../client/contracts.js";
import type { CommandPaletteItem } from "../../application/model.js";
import { useAppTranslation } from "../../i18n/provider.js";
import type { DispatchAction } from "../shared/action.js";
import { Command, MessageCircle, UsersRound, Search, X } from "../icons/index.js";
import { commandTitle, commandCategory } from "./presentation.js";
import commandsStyles from "./styles.module.css";

interface ConversationChoice {
  readonly key: string;
  readonly title: string;
  readonly subtitle: string;
  readonly icon: ReactNode;
  readonly select: () => void;
}

export function conversationChoices(sessions: readonly NavigationSession[], groups: readonly NavigationTeam[], search: string, dispatch: DispatchAction, close: () => void): readonly ConversationChoice[] {
  const query = search.trim().toLocaleLowerCase();
  const matches = (title: string, location?: string) => !query || `${title} ${location ?? ""}`.toLocaleLowerCase().includes(query);
  return [
    ...sessions.filter(row => matches(row.label, row.navigation?.locationLabel)).map(row => ({
      key: `session:${row.navigation?.key ?? row.sessionId}`, title: row.label,
      subtitle: row.navigation?.locationLabel ?? "", icon: <MessageCircle size={16}/>,
      select: () => { close(); if (row.navigation) row.navigation.select(); else void dispatch({ type: "select-session", sessionId: row.sessionId }); },
    })),
    ...groups.filter(row => matches(row.title, row.navigation?.locationLabel)).map(row => ({
      key: `group:${row.navigation?.key ?? row.conversationId}`, title: row.title,
      subtitle: row.navigation?.locationLabel ?? "", icon: <UsersRound size={16}/>,
      select: () => { close(); if (row.navigation) row.navigation.select(); else void dispatch({ type: "select-team-conversation", conversationId: row.conversationId }); },
    })),
  ].slice(0, 60);
}

export function CommandCatalog({
  commands,
  conversations,
  search,
  activeIndex,
  setSearch,
  setActiveIndex,
  selectCommand,
  onClose,
}: {
  readonly commands: readonly CommandPaletteItem[];
  readonly conversations: readonly ConversationChoice[];
  readonly onClose: () => void;
  readonly search: string;
  readonly activeIndex: number;
  readonly setSearch: (value: string) => void;
  readonly setActiveIndex: (value: number) => void;
  readonly selectCommand: (command: CommandPaletteItem) => void;
}): ReactNode {
  const { t } = useAppTranslation("commands");
  const listId = useId();
  const titles = commands.map(command => commandTitle(command, t));
  const titleCounts = new Map<string, number>();
  for (const title of titles) titleCounts.set(title, (titleCounts.get(title) ?? 0) + 1);
  const items = [...commands.map((command, index) => ({ key: `command:${command.id}`, title: titles[index]!,
    subtitle: titleCounts.get(titles[index]!)! > 1 ? `/${command.name}` : "",
    icon: <Command size={16}/>, select: () => selectCommand(command) })), ...conversations];
  const index = Math.min(activeIndex, Math.max(0, items.length - 1));
  function navigate(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % Math.max(1, items.length));
    } else if (event.key === "Enter" && items[index]) {
      event.preventDefault(); items[index]!.select();
    }
  }
  return (
    <div className={commandsStyles["command-catalog"]}>
      <div className={commandsStyles["command-search"]}>
        <Search size={18} />
        <input
          data-ui-command-search
          aria-label={t("searchConversationsAndCommands")}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={items.length > 0}
          aria-controls={items.length === 0 ? undefined : listId}
          aria-activedescendant={items[index] === undefined ? undefined : `${listId}-${index}`}
          value={search}
          placeholder={t("searchConversationsAndCommands")}
          autoComplete="off"
          onChange={(event) => {
            setSearch(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={navigate}
        />
        <button className={commandsStyles["command-close"]} type="button" aria-label={t("closeCommands")} onClick={onClose}><X size={18}/></button>
      </div>
      {items.length === 0 ? <p className={commandsStyles["command-empty"]} role="status">{t("noMatchingCommands")}</p> : <ul id={listId} role="listbox" aria-label={t("searchConversationsAndCommands")}>
        {items.map((item, at) => <li key={item.key} role="presentation">
          {at === 0 || at === commands.length ? <div className={commandsStyles["command-group"]} aria-hidden="true">{t(at < commands.length ? "commands" : "conversations")}</div> : null}
          <button type="button" role="option" id={`${listId}-${at}`} tabIndex={-1} aria-selected={at === index} ref={node => { if (at === index) node?.scrollIntoView?.({ block: "nearest" }); }}
          data-ui-search-result={item.key} data-ui-command={item.key.startsWith("command:") ? item.key.slice(8) : undefined}
          onPointerMove={() => setActiveIndex(at)} onClick={item.select}>{item.icon}<span className={commandsStyles["command-title"]}>{item.title}</span>{item.subtitle ? <small>{item.subtitle}</small> : null}</button></li>)}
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
