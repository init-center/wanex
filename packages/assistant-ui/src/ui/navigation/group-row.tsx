import {
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type { Action } from "../../application/model.js";
import type { NavigationTeam } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { cx } from "../cx.js";
import { Archive, Check, Ellipsis, Pencil, Pin, X } from "../icons/index.js";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../primitives/menu.js";
import { MoonMark } from "../primitives/moon.js";
import type { DispatchAction } from "../shared/action.js";
import { TeamPortraits } from "../team/portraits.js";
import navigationStyles from "./styles.module.css";

export function GroupRow({
  conversation,
  selected,
  pinned,
  working,
  dispatch,
  pendingActionTypes,
  menuOpen,
  editing,
  setMenuOpen,
  beginRename,
  finishRename,
  onSelect,
  onPin,
  onRequestClose,
}: {
  readonly conversation: NavigationTeam;
  readonly selected: boolean;
  readonly pinned: boolean;
  readonly working: boolean;
  readonly dispatch: DispatchAction;
  readonly pendingActionTypes: ReadonlySet<Action["type"]>;
  readonly menuOpen: boolean;
  readonly editing: boolean;
  readonly setMenuOpen: (open: boolean) => void;
  readonly beginRename: () => void;
  readonly finishRename: () => void;
  readonly onSelect: () => void;
  readonly onPin: () => void;
  readonly onRequestClose: () => void;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const [title, setTitle] = useState(conversation.title);

  useEffect(() => {
    if (!editing) {
      setTitle(conversation.title);
      return;
    }
    renameInputRef.current?.focus();
    renameInputRef.current?.select();
  }, [editing, conversation.title]);

  const renameBusy = pendingActionTypes.has("rename-team-conversation");
  const closeBusy = pendingActionTypes.has("close-team-conversation");
  const pinBusy = pendingActionTypes.has("update-preferences");

  async function submitRename(): Promise<void> {
    const normalized = title.trim();
    if (normalized.length === 0 || renameBusy) return;
    if (normalized === conversation.title) {
      finishRename();
      return;
    }
    const succeeded = await dispatch({
      type: "rename-team-conversation",
      input: {
        conversationId: conversation.conversationId,
        title: normalized,
      },
    });
    if (succeeded) finishRename();
  }

  function cancelRename(): void {
    setTitle(conversation.title);
    finishRename();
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

  return (
    <li
      className={cx(navigationStyles["group-item"], selected && navigationStyles["is-selected"])}
      data-ui-team-item={conversation.conversationId}
      data-ui-team-pinned={pinned ? "true" : undefined}
    >
      {editing ? (
        <form
          className={navigationStyles["session-rename"]}
          data-ui-team-rename={conversation.conversationId}
          onSubmit={handleRenameSubmit}
          onBlur={handleRenameBlur}
        >
          <input
            data-ui-field
            ref={renameInputRef}
            value={title}
            disabled={renameBusy}
            aria-label={t("renameSession", { name: conversation.title })}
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
          <button
            type="button"
            className={cx(navigationStyles["group-row"], selected && navigationStyles["is-selected"])}
            data-ui-team-row
            aria-current={selected ? "page" : undefined}
            onClick={onSelect}
          >
            <TeamPortraits members={conversation.memberPreviews} />
            <span className={navigationStyles["group-title-wrap"]}>
              {pinned ? (
                <Pin size={11} className={navigationStyles["group-pin-icon"]} aria-hidden="true" />
              ) : null}
              <span className={navigationStyles["group-title-text"]}>{conversation.title}</span>
              {conversation.navigation?.locationLabel === undefined ? null : (
                <small className={navigationStyles["group-location"]}>
                  {conversation.navigation.locationLabel}
                </small>
              )}
            </span>
            <small className={navigationStyles["group-mode"]}>
              {conversation.attention ? (
                <span
                  data-ui-attention={conversation.attention}
                  role="img"
                  aria-label={t(`attention.${conversation.attention}`)}
                  title={t(`attention.${conversation.attention}`)}
                >
                  <MoonMark
                    size={8}
                    state={
                      conversation.attention === "completed"
                        ? "done"
                        : conversation.attention === "failed"
                          ? "failed"
                          : "waiting"
                    }
                  />
                </span>
              ) : null}
              {working ? <MoonMark size={8} label={t("agentsResponding")} /> : null}
              {t(conversation.mode === "coordinated" ? "coordinated" : "discussion")}
            </small>
          </button>
          <Menu open={menuOpen} onOpenChange={setMenuOpen} modal={false}>
            <MenuTrigger>
              <button
                type="button"
                className={navigationStyles["session-menu-trigger"]}
                data-ui-team-menu-trigger={conversation.conversationId}
                aria-label={t("sessionActions", { name: conversation.title })}
                disabled={renameBusy || closeBusy}
              >
                <Ellipsis size={15} />
              </button>
            </MenuTrigger>
            <MenuContent
              label={t("sessionActions", { name: conversation.title })}
              side="bottom"
              align="start"
              data-ui-team-menu={conversation.conversationId}
            >
              <MenuItem
                title={t("rename")}
                icon={<Pencil size={16} />}
                disabled={renameBusy || conversation.state !== "open"}
                onSelect={() => {
                  setMenuOpen(false);
                  beginRename();
                }}
              />
              <MenuItem
                title={t(pinned ? "unpin" : "pin")}
                icon={<Pin size={16} />}
                disabled={pinBusy}
                onSelect={() => {
                  setMenuOpen(false);
                  onPin();
                }}
              />
              <MenuItem
                title={t("closeGroup")}
                icon={<Archive size={16} />}
                disabled={closeBusy || conversation.activeRound || conversation.state !== "open"}
                onSelect={() => {
                  setMenuOpen(false);
                  onRequestClose();
                }}
              />
            </MenuContent>
          </Menu>
        </>
      )}
    </li>
  );
}
