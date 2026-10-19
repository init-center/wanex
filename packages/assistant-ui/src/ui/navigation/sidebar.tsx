import { useAppTranslation } from "../../i18n/provider.js";
import {
  Check,
  ChevronDown,
  Crown,
  MessagesSquare,
  Plus,
  Search,
  Settings,
  SquarePen,
  UsersRound,
  X,
} from "lucide-react";
import {
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import type {
  Action,
  RecentSessionRow,
  Snapshot,
} from "../../application/model.js";
import { classes } from "../classes.js";
import { groupByRecency } from "./recency.js";
import type { DispatchAction } from "../shared/action.js";
import { SessionRow } from "./session-row.js";

export function Sidebar({
  snapshot,
  dispatch,
  pendingActionTypes,
  drawerOpen,
  navigationRef,
  onKeyDown,
  onNavigate,
  onGroupCreated,
  openSettings,
  footer,
}: {
  readonly snapshot: Snapshot;
  readonly dispatch: DispatchAction;
  readonly pendingActionTypes: ReadonlySet<Action["type"]>;
  readonly drawerOpen: boolean;
  readonly navigationRef: RefObject<HTMLElement | null>;
  readonly onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
  readonly onNavigate: () => void;
  readonly onGroupCreated: (mode: "discussion" | "coordinated") => void;
  readonly openSettings: () => void;
  readonly footer?: ReactNode;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const state = snapshot.view;
  const [search, setSearch] = useState("");
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [groupTitle, setGroupTitle] = useState("");
  const [groupMode, setGroupMode] = useState<"discussion" | "coordinated">("coordinated");
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [openMenuSessionId, setOpenMenuSessionId] = useState<string | undefined>();
  const [editingSessionId, setEditingSessionId] = useState<string | undefined>();
  const normalizedSearch = search.trim().toLocaleLowerCase();
  const activeSessions = matchingSessions(state.recentSessions, normalizedSearch);
  const recencyGroups = groupByRecency(activeSessions);
  const archivedSessions = matchingSessions(state.archivedSessions, normalizedSearch);
  const groups = snapshot.team.conversations.filter((conversation) =>
    normalizedSearch.length === 0 ||
    conversation.title.toLocaleLowerCase().includes(normalizedSearch),
  );
  const searching = normalizedSearch.length > 0;
  const matchCount = activeSessions.length + archivedSessions.length + groups.length;
  const archivedSectionOpen = searching
    ? archivedSessions.length > 0
    : archivedOpen;
  const canCreateDiscussion =
    snapshot.team.availability?.capabilities.canCreateDiscussion === true;
  const canCreateCoordinated =
    snapshot.team.availability?.capabilities.canCreateCoordinated === true;

  function setSessionMenu(sessionId: string, open: boolean): void {
    setOpenMenuSessionId(open ? sessionId : undefined);
    if (open) setEditingSessionId(undefined);
  }

  async function createGroup(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const title = groupTitle.trim();
    if (title.length === 0 || pendingActionTypes.has("create-team-conversation")) return;
    const created = await dispatch({
      type: "create-team-conversation",
      input: {
        mode: groupMode,
        title,
        idempotencyKey: `team-create:${createRequestId()}`,
      },
    });
    if (!created) return;
    setGroupTitle("");
    setCreatingGroup(false);
    onNavigate();
    onGroupCreated(groupMode);
  }

  return (
    <aside
      ref={navigationRef}
      id="conversation-navigation"
      className={classes("sidebar")}
      aria-label={t("navigation")}
      role={drawerOpen ? "dialog" : undefined}
      aria-modal={drawerOpen ? "true" : undefined}
      data-ui-session-drawer
      data-ui-drawer-open={drawerOpen ? "true" : "false"}
      onKeyDown={onKeyDown}
    >
      <button
        type="button"
        className={classes("new-button")}
        data-ui-initial-focus
        onClick={() => {
          onNavigate();
          void dispatch({ type: "start-new-conversation" });
        }}
      >
        <SquarePen size={17} /> {t("newConversation")}
      </button>
      <label className={classes("session-search")}>
        <Search size={17} aria-hidden="true" />
        <span className={classes("sr-only")}>{t("searchConversations")}</span>
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t("search")}
          aria-label={t("searchConversations")}
        />
      </label>
      <hr className={classes("sidebar-divider")} />
      <div className={classes("session-library")} data-ui-session-list>
        {groups.length === 0 && !creatingGroup && !searching && !(canCreateDiscussion || canCreateCoordinated) ? null : (
        <section aria-labelledby="groups-heading" data-ui-team-list>
          {groups.length === 0 && !creatingGroup && !searching ? (
            <button
              type="button"
              id="groups-heading"
              className={classes("quiet-row")}
              aria-label={t("newGroup")}
              title={t("newGroup")}
              onClick={() => {
                setGroupMode(canCreateCoordinated ? "coordinated" : "discussion");
                setCreatingGroup(true);
              }}
            >
              <UsersRound size={14} aria-hidden="true" /> {t("newGroup")}
            </button>
          ) : (
          <div className={classes("sidebar-heading")} id="groups-heading">
            <span>{t("groups")}</span>
            <span className={classes("sidebar-heading-actions")}>
              <span>{groups.length}</span>
              {canCreateDiscussion || canCreateCoordinated ? (
                <button
                  type="button"
                  aria-label={t("newGroup")}
                  title={t("newGroup")}
                  onClick={() => {
                    setGroupMode(canCreateCoordinated ? "coordinated" : "discussion");
                    setCreatingGroup(true);
                  }}
                >
                  <Plus size={13} />
                </button>
              ) : null}
            </span>
          </div>
          )}
          {creatingGroup ? (
            <form className={classes("group-create")} onSubmit={(event) => void createGroup(event)}>
              <div className={classes("group-create-row")}>
                {groupMode === "coordinated"
                  ? <Crown size={14} aria-hidden="true" />
                  : <UsersRound size={14} aria-hidden="true" />}
                <input
                  autoFocus
                  value={groupTitle}
                  onChange={(event) => setGroupTitle(event.target.value)}
                  placeholder={t("groupName")}
                  aria-label={t("groupName")}
                  disabled={pendingActionTypes.has("create-team-conversation")}
                />
                <button
                  type="submit"
                  aria-label={t("createGroup")}
                  title={t("createGroup")}
                  disabled={groupTitle.trim().length === 0 || pendingActionTypes.has("create-team-conversation")}
                >
                  <Check size={13} />
                </button>
                <button
                  type="button"
                  aria-label={t("cancelNewGroup")}
                  title={t("cancel")}
                  onClick={() => {
                    setGroupTitle("");
                    setCreatingGroup(false);
                  }}
                >
                  <X size={13} />
                </button>
              </div>
              <fieldset className={classes("group-mode-selector")} data-ui-team-create-mode>
                <legend className={classes("sr-only")}>{t("groupMode")}</legend>
                <label>
                  <input
                    type="radio"
                    name="group-mode"
                    value="coordinated"
                    checked={groupMode === "coordinated"}
                    disabled={!canCreateCoordinated || pendingActionTypes.has("create-team-conversation")}
                    onChange={() => setGroupMode("coordinated")}
                  />
                  <Crown size={12} aria-hidden="true" />
                  <span>{t("coordinated")}</span>
                </label>
                <label>
                  <input
                    type="radio"
                    name="group-mode"
                    value="discussion"
                    checked={groupMode === "discussion"}
                    disabled={!canCreateDiscussion || pendingActionTypes.has("create-team-conversation")}
                    onChange={() => setGroupMode("discussion")}
                  />
                  <MessagesSquare size={12} aria-hidden="true" />
                  <span>{t("discussion")}</span>
                </label>
              </fieldset>
            </form>
          ) : null}
          <ul className={classes("session-list group-list")} aria-label={t("groups")}>
            {groups.map((conversation) => {
              const selected = state.selection?.kind === "team" &&
                state.selection.conversationId === conversation.conversationId;
              return (
                <li key={conversation.conversationId}>
                  <button
                    type="button"
                    className={classes(`group-row ${selected ? "is-selected" : ""}`)}
                    data-ui-team-row
                    aria-current={selected ? "page" : undefined}
                    onClick={() => {
                      onNavigate();
                      void dispatch({
                        type: "select-team-conversation",
                        conversationId: conversation.conversationId,
                      });
                    }}
                  >
                    {conversation.mode === "coordinated"
                      ? <Crown size={14} aria-label={t("coordinatedGroup")} />
                      : <UsersRound size={14} aria-label={t("discussionGroup")} />}
                    <span>{conversation.title}</span>
                    {conversation.activeRound ? (
                      <span className={classes("group-live-dot")} title={t("agentsResponding")} aria-label={t("agentsResponding")} />
                    ) : (
                      <small>{conversation.activeAgentCount}</small>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
        )}
        <section aria-label={t("activeConversations")} data-ui-recents>
          {activeSessions.length === 0 ? (
            <div className={classes("sidebar-heading")} id="active-conversations-heading">
              <span>{t("recents")}</span>
            </div>
          ) : null}
          {recencyGroups.map(({ group, rows }) => (
            <div key={group} data-ui-recency-group={group}>
              <div className={classes("sidebar-heading")} id={`recency-${group}`}>
                <span>{t(`recency.${group}`)}</span>
              </div>
              <ul className={classes("session-list")} aria-labelledby={`recency-${group}`}>
                {rows.map((session) => (
                  <SessionRow
                    key={session.sessionId}
                    session={session}
                    dispatch={dispatch}
                    pendingActionTypes={pendingActionTypes}
                    menuOpen={openMenuSessionId === session.sessionId}
                    editing={editingSessionId === session.sessionId}
                    setMenuOpen={(open) => setSessionMenu(session.sessionId, open)}
                    beginRename={() => {
                      setOpenMenuSessionId(undefined);
                      setEditingSessionId(session.sessionId);
                    }}
                    finishRename={() => setEditingSessionId(undefined)}
                    onSelect={() => {
                      onNavigate();
                      void dispatch({
                        type: "select-session",
                        sessionId: session.sessionId,
                      });
                    }}
                  />
                ))}
              </ul>
            </div>
          ))}
          {!searching && activeSessions.length === 0 ? (
            <p className={classes("session-empty")} data-ui-session-empty>{t("noConversations")}</p>
          ) : null}
        </section>
        {state.archivedSessions.length > 0 ? (
          <details
            className={classes("archived-sessions")}
            data-ui-archived-sessions
            open={archivedSectionOpen}
            onToggle={(event) => {
              if (!searching) setArchivedOpen(event.currentTarget.open);
            }}
          >
            <summary>
              <span><ChevronDown size={13} aria-hidden="true" /> {t("archived")}</span>
              <span>{archivedSessions.length}</span>
            </summary>
            <ul className={classes("session-list")} aria-label={t("archivedConversations")}>
              {archivedSessions.map((session) => (
                <SessionRow
                  key={session.sessionId}
                  session={session}
                  dispatch={dispatch}
                  pendingActionTypes={pendingActionTypes}
                  menuOpen={openMenuSessionId === session.sessionId}
                  editing={false}
                  setMenuOpen={(open) => setSessionMenu(session.sessionId, open)}
                />
              ))}
            </ul>
          </details>
        ) : null}
        {searching && matchCount === 0 ? (
          <p className={classes("session-empty")} data-ui-session-empty>{t("noMatches")}</p>
        ) : null}
      </div>
      <div className={classes("sidebar-footer")}>
      {footer}
      <button
        type="button"
        className={classes("settings-button")}
        data-ui-action="open-settings"
        aria-label={t("openSettings")}
        onClick={() => {
          onNavigate();
          openSettings();
        }}
      >
        <Settings size={17} /> {t("settings")}
      </button>
      </div>
    </aside>
  );
}

function createRequestId(): string {
  const randomUuid = globalThis.crypto?.randomUUID;
  if (randomUuid === undefined) {
    throw new Error("The browser client requires crypto.randomUUID");
  }
  return randomUuid.call(globalThis.crypto);
}

function matchingSessions(
  sessions: readonly RecentSessionRow[],
  normalizedSearch: string,
): readonly RecentSessionRow[] {
  return normalizedSearch.length === 0
    ? sessions
    : sessions.filter((session) =>
        session.label.toLocaleLowerCase().includes(normalizedSearch),
      );
}
