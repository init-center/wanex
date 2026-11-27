import { CSPProvider } from "@base-ui/react/csp-provider";
import { Popover } from "@base-ui/react/popover";
import { useId, useEffect, useState, type KeyboardEvent, type RefObject } from "react";
import { useAppTranslation } from "../../i18n/provider.js";
import type { Shortcut } from "../commands/catalog.js";
import { usePortalContainer } from "../primitives/portal.js";
import commandStyles from "../commands/styles.module.css";
import styles from "./styles.module.css";

export interface ComposerCommand extends Shortcut {
  readonly section?: "skills" | "prompts" | "resources";
  readonly label?: string;
  readonly slash: string;
  readonly description: string;
}

export function useComposerCommands(draftKey: string) {
  const listId = useId();
  const [focusedDraft, setFocusedDraft] = useState<string>();
  const [dismissed, setDismissed] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  return {
    listId,
    visible: focusedDraft === draftKey && !dismissed,
    activeIndex,
    setActiveIndex,
    focus: () => setFocusedDraft(draftKey),
    blur: () => setFocusedDraft(undefined),
    dismiss: () => setDismissed(true),
    reset: () => {
      setDismissed(false);
      setActiveIndex(0);
    },
  };
}

/** Only a whitespace-delimited token at the caret opens the menu. Paths remain ordinary text. */
export function slashToken(text: string, caret: number) {
  const before = text.slice(0, caret);
  const match = /(?:^|\s)(\/[\p{L}\p{N}_:.-]*)$/u.exec(before);
  if (!match || (text[caret] && !/\s/u.test(text[caret]!))) return undefined;
  return { start: caret - match[1]!.length, end: caret, token: match[1]! };
}

export function matchingComposerCommands(draft: string, commands: readonly ComposerCommand[]) {
  if (!/^\/[\p{L}\p{N}_:.-]*$/u.test(draft)) return [];
  const query = draft.slice(1).toLocaleLowerCase();
  return commands.filter(command => command.slash.slice(1).toLocaleLowerCase().startsWith(query) ||
    command.title.toLocaleLowerCase().includes(query) ||
    (query.length > 0 && command.description.toLocaleLowerCase().includes(query)));
}

export function navigateComposerCommands(
  event: KeyboardEvent<HTMLTextAreaElement>,
  commands: readonly ComposerCommand[],
  state: ReturnType<typeof useComposerCommands>,
  index: number,
  select: (command: ComposerCommand) => void,
): boolean {
  if (!commands.length || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
  switch (event.key) {
    case "ArrowUp":
    case "ArrowDown":
      state.setActiveIndex((index + (event.key === "ArrowDown" ? 1 : -1) + commands.length) % commands.length);
      break;
    case "Escape":
      event.stopPropagation();
      state.dismiss();
      break;
    case "Enter":
      select(commands[index]!);
      break;
    default:
      return false;
  }
  event.preventDefault();
  return true;
}

export function ComposerCommandList({ anchor, commands, state, index, select }: {
  readonly anchor: RefObject<HTMLTextAreaElement | null>;
  readonly commands: readonly ComposerCommand[];
  readonly state: ReturnType<typeof useComposerCommands>;
  readonly index: number;
  readonly select: (command: ComposerCommand) => void;
}) {
  const { t } = useAppTranslation("commands");
  const portal = usePortalContainer();
  useEffect(() => {
    if (commands.length) document.getElementById(`${state.listId}-${index}`)?.scrollIntoView?.({ block: "nearest" });
  }, [index, commands.length, state.listId]);
  if (commands.length === 0) return null;
  type SectionKey = "commands" | "skills" | "prompts" | "resources";
  const options = commands.map((command, at) => (
    <button key={command.id} type="button" id={`${state.listId}-${at}`} tabIndex={-1} role="option"
      aria-selected={at === index}
      onPointerMove={event => { if (event.pointerType === "mouse") state.setActiveIndex(at); }}
      onMouseDown={event => event.preventDefault()} onClick={() => select(command)}>
      {command.icon}<span>{command.label ?? command.slash}</span><small>{command.description}</small>
    </button>
  ));
  const groups: { key: SectionKey; rows: typeof options }[] = [];
  for (let at = 0; at < commands.length; at += 1) {
    const key: SectionKey = commands[at]!.section ?? "commands";
    const last = groups.at(-1);
    if (last?.key === key) last.rows.push(options[at]!);
    else groups.push({ key, rows: [options[at]!] });
  }
  function section(key: SectionKey, rows: typeof options) {
    const caption = `${state.listId}-${key}`;
    return <div key={key} role="group" aria-labelledby={caption}>
      <div id={caption} className={commandStyles["command-group"]}>{t(key)}</div>
      {rows}
    </div>;
  }
  return (
    <CSPProvider disableStyleElements>
      <Popover.Root open modal={false} onOpenChange={(open) => { if (!open) state.dismiss(); }}>
        <Popover.Portal container={portal}>
          <Popover.Positioner anchor={anchor} side="top" align="start" sideOffset={12}
            collisionPadding={12} className={styles["slash-positioner"]}>
            <Popover.Popup role="presentation" initialFocus={false} finalFocus={false} className={styles["slash-popup"]}>
              <div id={state.listId} role="listbox" aria-label={t("conversationCommands")} data-ui-composer-commands>
                {groups.length > 1
                  ? groups.map(group => section(group.key, group.rows))
                  : options}
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </CSPProvider>
  );
}
