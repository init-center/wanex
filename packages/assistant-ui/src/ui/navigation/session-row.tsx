import { Menu, MenuTrigger, MenuContent, MenuItem } from "../primitives/menu.js";
import { MoonMark } from "../primitives/moon.js";
import { sessionDateLabel } from "./recency.js";
import type { NavigationSession } from "../../client/contracts.js";
import navigationStyles from "./styles.module.css";
import { useAppTranslation } from "../../i18n/provider.js";
import {
  Archive,
  Check,
  Ellipsis,
  Pencil,
  Pin,
  RotateCcw,
  X,
} from "../icons/index.js";
import {
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type {
  Action,
} from "../../application/model.js";
import { cx } from "../cx.js";
import type { DispatchAction } from "../shared/action.js";

export function SessionRow({
  session,
  dispatch,
  pendingActionTypes,
  menuOpen,
  editing,
  onSelect,
  setMenuOpen,
  beginRename,
  finishRename,
  onPin,
  hidden = false,
}: {
  readonly hidden?: boolean;
  readonly session: NavigationSession;
  readonly dispatch: DispatchAction;
  readonly pendingActionTypes: ReadonlySet<Action["type"]>;
  readonly menuOpen: boolean;
  readonly editing: boolean;
  readonly onSelect?: () => void;
  readonly onPin?: () => void;
  readonly setMenuOpen: (open: boolean) => void;
  readonly beginRename?: () => void;
  readonly finishRename?: () => void;
}): ReactNode {
  const { t, i18n } = useAppTranslation("controls");
  const rowRef = useRef<HTMLLIElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const [title, setTitle] = useState(session.label);

  useEffect(() => {
    if (!editing) {
      setTitle(session.label);
      return;
    }
    renameInputRef.current?.focus();
    renameInputRef.current?.select();
  }, [editing, session.label]);


  async function submitRename(): Promise<void> {
    const normalizedTitle = title.trim();
    if (
      normalizedTitle.length === 0 ||
      pendingActionTypes.has("rename-session")
    ) return;
    if (normalizedTitle === session.label) {
      finishRename?.();
      return;
    }
    const succeeded = await dispatch({
      type: "rename-session",
      input: {
        sessionId: session.sessionId,
        title: normalizedTitle,
        expectedRevision: session.revision,
      },
    });
    if (succeeded) finishRename?.();
  }
  function cancelRename(): void {
    setTitle(session.label);
    finishRename?.();
  }

  function handleRenameSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void submitRename();
  }

  function handleRenameKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      cancelRename();
      return;
    }
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      void submitRename();
    }
  }

  function handleRenameBlur(event: FocusEvent<HTMLFormElement>): void {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) {
      return;
    }
    cancelRename();
  }

  const actionBusy = session.archived
    ? pendingActionTypes.has("restore-session")
    : pendingActionTypes.has("archive-session");
  const renameBusy = pendingActionTypes.has("rename-session");
  const marker = session.activity === "approval" ? "approval" : session.activity ?? session.attention;
  const when = sessionDateLabel(session.updatedAt, i18n.language, t("recency.yesterday"));
  const trailing = session.activity ? t(`attention.${session.activity}`) : when;
  const date = when === undefined ? undefined : new Date(session.updatedAt);
  const trailingTime = trailing === undefined ? null : <time className={navigationStyles["session-when"]} data-ui-session-when
    dateTime={date?.toISOString()} title={date?.toLocaleString(i18n.language)}>{trailing}</time>;

  return (
    <li hidden={hidden}
      ref={rowRef}
      className={cx(navigationStyles["session-row"], session.selected && navigationStyles["is-selected"])}
      data-ui-session-state={marker}
      data-ui-session={session.sessionId}
      data-ui-session-reference={session.navigation?.key}
      data-ui-session-archived={session.archived ? "true" : "false"}
    >
      {editing ? (
        <form
          className={navigationStyles["session-rename"]}
          data-ui-session-rename={session.sessionId}
          onSubmit={handleRenameSubmit}
          onBlur={handleRenameBlur}
        >
          <input
            data-ui-field
            ref={renameInputRef}
            value={title}
            disabled={renameBusy}
            aria-label={t("renameSession", { name: session.label })}
            onChange={(event) => setTitle(event.target.value)}
            onKeyDown={handleRenameKeyDown}
          />
          <button
            type="submit"
            className={navigationStyles["session-inline-action"]}
            disabled={renameBusy || title.trim().length === 0}
            aria-label={t("saveConversationName")}
            title={t("save")}
          >
            <Check size={14} />
          </button>
          <button
            type="button"
            className={navigationStyles["session-inline-action"]}
            disabled={renameBusy}
            aria-label={t("cancelRename")}
            title={t("cancel")}
            onClick={cancelRename}
          >
            <X size={14} />
          </button>
        </form>
      ) : (
        <>
          {session.archived ? (
            <div className={cx(navigationStyles["session-primary"], navigationStyles["session-primary-static"])}>
              <span data-ui-session-state={marker ?? ""} data-ui-attention={marker === session.attention ? session.attention : undefined} role={marker ? "img" : undefined} aria-label={marker ? t(`attention.${marker}`) : undefined} title={marker ? t(`attention.${marker}`) : undefined}>{marker ? <MoonMark size={10} state={marker === "running" ? "working" : marker === "completed" ? "done" : marker === "failed" ? "failed" : "waiting"} /> : null}</span>
              <span data-ui-session-title>{session.label}</span>
              {session.navigation?.locationLabel ? <small data-ui-session-location title={session.navigation.locationLabel}>{session.navigation.locationLabel}</small> : null}
              {trailingTime}
            </div>
          ) : (
            <button
              type="button"
              className={navigationStyles["session-primary"]}
              data-ui-session-select={session.sessionId}
              aria-current={session.selected ? "true" : undefined}
              onClick={onSelect}
            >
              <span data-ui-session-state={marker ?? ""} data-ui-attention={marker === session.attention ? session.attention : undefined} role={marker ? "img" : undefined} aria-label={marker ? t(`attention.${marker}`) : undefined} title={marker ? t(`attention.${marker}`) : undefined}>{marker ? <MoonMark size={10} state={marker === "running" ? "working" : marker === "completed" ? "done" : marker === "failed" ? "failed" : "waiting"} /> : null}</span>
              <span data-ui-session-title>{session.label}</span>
              {session.navigation?.locationLabel ? <small data-ui-session-location title={session.navigation.locationLabel}>{session.navigation.locationLabel}</small> : null}
              {trailingTime}
            </button>
          )}
          <Menu open={menuOpen} onOpenChange={setMenuOpen} modal={false}>
            <MenuTrigger>
              <button type="button" className={navigationStyles["session-menu-trigger"]}
                data-ui-session-menu-trigger={session.sessionId} aria-label={t("sessionActions", { name: session.label })}
                disabled={actionBusy || renameBusy || session.navigation?.unavailable}>
                <Ellipsis size={15}/>
              </button>
            </MenuTrigger>
            <MenuContent label={t("sessionActions", { name: session.label })} side="bottom" align="start"
              data-ui-session-menu={session.sessionId}>
              {session.archived ? <MenuItem title={t("restore")} icon={<RotateCcw size={14}/>} disabled={actionBusy} onSelect={() => {
                setMenuOpen(false); void dispatch({ type: "restore-session", input: { sessionId: session.sessionId, expectedRevision: session.revision } });
              }}/> : <>
                <MenuItem title={t("rename")} icon={<Pencil size={16}/>} disabled={renameBusy} onSelect={() => {
                  setMenuOpen(false); beginRename?.();
                }}/>
                {onPin ? <MenuItem title={t(session.pinned ? "unpin" : "pin")} icon={<Pin size={16}/>} disabled={pendingActionTypes.has("update-preferences")} onSelect={() => { setMenuOpen(false); onPin(); }}/> : null}
                <MenuItem title={t("archive")} icon={<Archive size={16}/>} disabled={actionBusy} onSelect={() => {
                  setMenuOpen(false); void dispatch({ type: "archive-session", input: { sessionId: session.sessionId, expectedRevision: session.revision } });
                }}/>
              </>}
            </MenuContent>
          </Menu>
        </>
      )}
    </li>
  );
}
