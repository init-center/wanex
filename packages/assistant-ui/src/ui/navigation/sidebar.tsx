import { useAppTranslation } from "../../i18n/provider.js";
import {
  Check,
  ChevronDown,
  Crown,
  MessagesSquare,
  Plus,
  Search,
  Settings2,
  UsersRound,
  X,
} from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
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
import { groupSidebarSessions } from "./recency.js";
import type { DispatchAction } from "../shared/action.js";
import { SessionRow } from "./session-row.js";
import { useSidebarHover } from "./use-sidebar-hover.js";

export function Sidebar({
  snapshot,
  dispatch,
  pendingActionTypes,
  drawerOpen,
  collapsed,
  expandSidebar,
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
  readonly collapsed: boolean;
  readonly expandSidebar: () => void;
  readonly navigationRef: RefObject<HTMLElement | null>;
  readonly onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
  readonly onNavigate: () => void;
  readonly onGroupCreated: (mode: "discussion" | "coordinated") => void;
  readonly openSettings: () => void;
  readonly footer?: ReactNode;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const state = snapshot.view;
  const searchInput = useRef<HTMLInputElement | null>(null);
  const createDialog = useRef<HTMLDialogElement | null>(null);
  const groupTitleInput = useRef<HTMLInputElement | null>(null);
  const searchRequested = useRef(false);
  const hover = useSidebarHover();
  const [search, setSearch] = useState("");
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [groupsExpanded, setGroupsExpanded] = useState(true);
  const [groupTitle, setGroupTitle] = useState("");
  const [groupMode, setGroupMode] = useState<"discussion" | "coordinated">("coordinated");
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [openMenuSessionId, setOpenMenuSessionId] = useState<string | undefined>();
  const [editingSessionId, setEditingSessionId] = useState<string | undefined>();
  const normalizedSearch = search.trim().toLocaleLowerCase();
  const activeSessions = matchingSessions(state.recentSessions, normalizedSearch);
  const recencyGroups = groupSidebarSessions(activeSessions);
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

  useLayoutEffect(() => {
    if (collapsed || !searchRequested.current) return;
    searchRequested.current = false;
    searchInput.current?.focus({ preventScroll: true });
  }, [collapsed]);

  useEffect(() => {
    const dialog = createDialog.current;
    if (dialog === null) return;
    if (creatingGroup && !dialog.open) {
      dialog.showModal();
      queueMicrotask(() => groupTitleInput.current?.focus());
    } else if (!creatingGroup && dialog.open) {
      dialog.close();
    }
  }, [creatingGroup]);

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
    setGroupsExpanded(true);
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
      {collapsed ? <nav className={classes('sidebar-rail')} data-ui-sidebar-rail aria-label={t('navigation')} hidden={drawerOpen}>
        <button type="button" className={classes('rail-action')} aria-label={t('newConversation')} title={t('newConversation')}
          onClick={() => { onNavigate(); void dispatch({ type: 'start-new-conversation' }); }}>
          <Plus size={18} aria-hidden="true" /><span className={classes('rail-tooltip')}>{t('newConversation')}</span>
        </button>
        <button type="button" className={classes('rail-action')} data-ui-action="expand-sidebar-search" aria-label={t('searchConversations')} title={t('searchConversations')}
          onClick={() => { searchRequested.current = true; expandSidebar(); }}>
          <Search size={18} aria-hidden="true" /><span className={classes('rail-tooltip')}>{t('search')}</span>
        </button>
        <button type="button" className={classes('rail-action rail-settings')} aria-label={t('openSettings')} title={t('openSettings')}
          onClick={() => { onNavigate(); openSettings(); }}>
          <Settings2 size={18} aria-hidden="true" /><span className={classes('rail-tooltip')}>{t('settings')}</span>
        </button>
      </nav> : null}
      <div className={classes('sidebar-full')}>
      <button
        type="button"
        className={classes("new-button")}
        data-ui-initial-focus
        onClick={() => {
          onNavigate();
          void dispatch({ type: "start-new-conversation" });
        }}
      >
        <Plus size={18} aria-hidden="true" /> {t("newConversation")}
      </button>
      <label className={classes("session-search")}>
        <Search size={16} aria-hidden="true" />
        <span className={classes("sr-only")}>{t("searchConversations")}</span>
        <input
          type="search"
          ref={searchInput}
          data-ui-session-search=""
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t("search")}
          aria-label={t("searchConversations")}
        />
      </label>
      <hr className={classes("sidebar-divider")} />
      <div className={classes("session-library")} data-ui-session-list ref={hover.libraryRef}
        onPointerMove={hover.onPointerMove} onPointerLeave={hover.clear} onScroll={hover.clear} onFocusCapture={hover.clear}>
        <div className={classes('sidebar-hover')} ref={hover.highlightRef} aria-hidden="true" />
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
                setGroupsExpanded(true);
                setCreatingGroup(true);
              }}
            >
              <Plus size={16} aria-hidden="true" /> {t("newGroup")}
            </button>
          ) : (
          <div className={classes("group-heading")} id="groups-heading">
            <button type="button" className={classes("group-disclosure")} data-ui-action="toggle-groups"
              aria-label={t("groups")} aria-expanded={searching || groupsExpanded} aria-controls="sidebar-group-list"
              onClick={() => setGroupsExpanded(previous => !previous)}>
              <ChevronDown size={12} aria-hidden="true" /><span>{t("groups")}</span><small>{groups.length}</small>
            </button>
              {canCreateDiscussion || canCreateCoordinated ? (
                <button
                  type="button"
                  className={classes("group-add")}
                  aria-label={t("newGroup")}
                  title={t("newGroup")}
                  onClick={() => {
                    setGroupMode(canCreateCoordinated ? "coordinated" : "discussion");
                    setGroupsExpanded(true);
                    setCreatingGroup(true);
                  }}
                >
                  <Plus size={14} aria-hidden="true" />
                </button>
              ) : null}
          </div>
          )}
          <ul id="sidebar-group-list" className={classes("session-list group-list")} aria-label={t("groups")} hidden={!searching && !groupsExpanded}>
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
                    <UsersRound size={15} aria-label={t(conversation.mode === "coordinated" ? "coordinatedGroup" : "discussionGroup")} />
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
        {activeSessions.length > 0 && <section aria-label={t("activeConversations")} data-ui-recents>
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
        </section>}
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
      <dialog
        ref={createDialog}
        className={classes("group-create-dialog")}
        data-ui-team-create-dialog
        aria-labelledby="group-create-title"
        onCancel={(event) => {
          if (pendingActionTypes.has("create-team-conversation")) { event.preventDefault(); return; }
          setCreatingGroup(false);
        }}
        onClose={() => setCreatingGroup(false)}
        onClick={(event) => {
          if (event.target === event.currentTarget && !pendingActionTypes.has("create-team-conversation")) setCreatingGroup(false);
        }}
      >
        <form onSubmit={(event) => void createGroup(event)}>
          <header>
            <h2 id="group-create-title">{t("newGroup")}</h2>
            <button type="button" aria-label={t("cancel")} title={t("cancel")} disabled={pendingActionTypes.has("create-team-conversation")} onClick={() => { setGroupTitle(""); setCreatingGroup(false); }}><X size={16} /></button>
          </header>
          <label className={classes("group-create-field")}>
            <span>{t("groupName")}</span>
            <input
              ref={groupTitleInput}
              value={groupTitle}
              onChange={(event) => setGroupTitle(event.target.value)}
              disabled={pendingActionTypes.has("create-team-conversation")}
            />
          </label>
          <fieldset className={classes("group-create-field")} data-ui-team-create-mode>
            <legend>{t("groupMode")}</legend>
            <div className={classes("group-mode-selector")}>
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
            </div>
          </fieldset>
          <footer>
            <button type="button" disabled={pendingActionTypes.has("create-team-conversation")} onClick={() => { setGroupTitle(""); setCreatingGroup(false); }}>{t("cancel")}</button>
            <button type="submit" disabled={groupTitle.trim().length === 0 || pendingActionTypes.has("create-team-conversation")}><Check size={14} aria-hidden="true" />{t("createGroup")}</button>
          </footer>
        </form>
      </dialog>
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
        <Settings2 size={16} aria-hidden="true" /> {t("settings")}
      </button>
      </div>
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
