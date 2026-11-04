import { TeamCreateDialog } from "../team/create.js";
import { TeamPortraits } from "../team/portraits.js";
import type { SessionNavigation, NavigationSession, NavigationTeam } from "../../client/contracts.js";
import navigationStyles from "./styles.module.css";
import sharedStyles from "../shared/styles.module.css";
import { useAppTranslation } from "../../i18n/provider.js";
import {
  ChevronDown,
  Plus,
  Search,
  Settings2,
} from "../icons/index.js";
import {
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import type {
  Action,
  Snapshot,
} from "../../application/model.js";
import { cx } from "../cx.js";
import { groupSidebarSessions } from "./recency.js";
import type { DispatchAction, DispatchActionResult } from "../shared/action.js";
import { SessionRow } from "./session-row.js";
import { useSidebarHover } from "./use-sidebar-hover.js";

export function Sidebar({
  inactive = false,
  navigation,
  snapshot,
  dispatch,
  dispatchResult,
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
  readonly navigation?: SessionNavigation;
  readonly snapshot: Snapshot;
  readonly dispatch: DispatchAction;
  readonly dispatchResult: DispatchActionResult;
  readonly pendingActionTypes: ReadonlySet<Action["type"]>;
  readonly inactive?: boolean;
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
  const searchRequested = useRef(false);
  const hover = useSidebarHover();
  const [search, setSearch] = useState("");
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [groupsExpanded, setGroupsExpanded] = useState(true);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [openMenuSessionId, setOpenMenuSessionId] = useState<string | undefined>();
  const [editingSessionId, setEditingSessionId] = useState<string | undefined>();
  const normalizedSearch = search.trim().toLocaleLowerCase();
  const activeSessions = matchingSessions(navigation?.sessions ?? state.recentSessions, normalizedSearch);
  const recencyGroups = groupSidebarSessions(activeSessions);
  const archivedSessions = matchingSessions(navigation?.archived ?? state.archivedSessions, normalizedSearch);
  const groups: readonly NavigationTeam[] = (navigation?.groups ?? snapshot.team.conversations).filter((conversation) =>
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


  function setSessionMenu(sessionId: string, open: boolean): void {
    setOpenMenuSessionId(open ? sessionId : undefined);
    if (open) setEditingSessionId(undefined);
  }


  return (
    <aside
      ref={navigationRef}
      id="conversation-navigation"
      className={navigationStyles["sidebar"]}
      aria-label={t("navigation")}
      inert={inactive ? true : undefined}
      role={drawerOpen ? "dialog" : undefined}
      aria-modal={drawerOpen ? "true" : undefined}
      data-ui-session-drawer
      data-ui-drawer-open={drawerOpen ? "true" : "false"}
      onKeyDown={onKeyDown}
    >
      {collapsed ? <nav className={navigationStyles["sidebar-rail"]} data-ui-sidebar-rail aria-label={t('navigation')} hidden={drawerOpen}>
        <button type="button" className={navigationStyles["rail-action"]} aria-label={t('newConversation')} title={t('newConversation')}
          onClick={() => { onNavigate(); if (navigation !== undefined) navigation.startNew(); else void dispatch({ type: 'start-new-conversation' }); }}>
          <Plus size={18} aria-hidden="true" /><span className={navigationStyles["rail-tooltip"]}>{t('newConversation')}</span>
        </button>
        <button type="button" className={navigationStyles["rail-action"]} data-ui-action="expand-sidebar-search" aria-label={t('searchConversations')} title={t('searchConversations')}
          onClick={() => { searchRequested.current = true; expandSidebar(); }}>
          <Search size={18} aria-hidden="true" /><span className={navigationStyles["rail-tooltip"]}>{t('search')}</span>
        </button>
        <button type="button" className={cx(navigationStyles["rail-action"], navigationStyles["rail-settings"])} aria-label={t('openSettings')} title={t('openSettings')}
          onClick={() => { onNavigate(); openSettings(); }}>
          <Settings2 size={18} aria-hidden="true" /><span className={navigationStyles["rail-tooltip"]}>{t('settings')}</span>
        </button>
      </nav> : null}
      <div className={navigationStyles["sidebar-full"]} data-ui-sidebar-full>
      <button
        type="button"
        className={navigationStyles["new-button"]}
        data-ui-action="new-conversation"
        data-ui-initial-focus
        onClick={() => {
          onNavigate();
          if (navigation !== undefined) navigation.startNew();
          else void dispatch({ type: "start-new-conversation" });
        }}
      >
        <Plus size={18} aria-hidden="true" /> {t("newConversation")}
      </button>
      <label className={navigationStyles["session-search"]} data-ui-field-container>
        <Search size={16} aria-hidden="true" />
        <span className={sharedStyles["sr-only"]}>{t("searchConversations")}</span>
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
      <hr className={navigationStyles["sidebar-divider"]} />
      <div className={navigationStyles["session-library"]} data-ui-session-list ref={hover.libraryRef}
        onPointerMove={hover.onPointerMove} onPointerLeave={hover.clear} onScroll={hover.clear} onFocusCapture={hover.clear}>
        <div className={navigationStyles["sidebar-hover"]} ref={hover.highlightRef} aria-hidden="true" />
        {groups.length === 0 && !creatingGroup && !searching && !(canCreateDiscussion || canCreateCoordinated) ? null : (
        <section aria-labelledby="groups-heading" data-ui-team-list>
          {groups.length === 0 && !creatingGroup && !searching ? (
            <button
              type="button"
              id="groups-heading"
              className={navigationStyles["quiet-row"]}
              aria-label={t("newGroup")}
              title={t("newGroup")}
              onClick={() => {
                setGroupsExpanded(true);
                setCreatingGroup(true);
              }}
            >
              <Plus size={16} aria-hidden="true" /> {t("newGroup")}
            </button>
          ) : (
          <div className={navigationStyles["group-heading"]} id="groups-heading">
            <button type="button" className={navigationStyles["group-disclosure"]} data-ui-action="toggle-groups"
              aria-label={t("groups")} aria-expanded={searching || groupsExpanded} aria-controls="sidebar-group-list"
              onClick={() => setGroupsExpanded(previous => !previous)}>
              <ChevronDown size={12} aria-hidden="true" /><span>{t("groups")}</span><small>{groups.length}</small>
            </button>
              {canCreateDiscussion || canCreateCoordinated ? (
                <button
                  type="button"
                  className={navigationStyles["group-add"]}
                  aria-label={t("newGroup")}
                  title={t("newGroup")}
                  onClick={() => {
                        setGroupsExpanded(true);
                    setCreatingGroup(true);
                  }}
                >
                  <Plus size={14} aria-hidden="true" />
                </button>
              ) : null}
          </div>
          )}
          <ul id="sidebar-group-list" className={cx(navigationStyles["session-list"], navigationStyles["group-list"])} aria-label={t("groups")} hidden={!searching && !groupsExpanded}>
            {groups.map((conversation) => {
              const selected = conversation.navigation?.selected ?? (state.selection?.kind === "team" &&
                state.selection.conversationId === conversation.conversationId);
              return (
                <li key={conversation.navigation?.key ?? conversation.conversationId}>
                  <button
                    type="button"
                    className={cx(navigationStyles["group-row"], selected && navigationStyles["is-selected"])}
                    data-ui-team-row
                    aria-current={selected ? "page" : undefined}
                    onClick={() => {
                      onNavigate();
                      if (conversation.navigation !== undefined) { conversation.navigation.select(); return; }
                      void dispatch({
                        type: "select-team-conversation",
                        conversationId: conversation.conversationId,
                      });
                    }}
                  >
                    <TeamPortraits members={conversation.memberPreviews} />
                    <span>{conversation.title}{conversation.navigation?.locationLabel === undefined ? null : <small className={navigationStyles["group-location"]}>{conversation.navigation.locationLabel}</small>}</span>
                    <small className={navigationStyles["group-mode"]}>
                      {conversation.attention ? <span className={navigationStyles["attention-dot"]} data-ui-attention={conversation.attention} role="img" aria-label={t(`attention.${conversation.attention}`)} title={t(`attention.${conversation.attention}`)} /> : null}
                      {conversation.activeRound ? <span className={navigationStyles["group-live-dot"]} title={t("agentsResponding")} aria-label={t("agentsResponding")} /> : null}
                      {t(conversation.mode === "coordinated" ? "coordinated" : "discussion")}
                    </small>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
        )}
        {navigation?.status}
        {activeSessions.length > 0 && <section aria-label={t("activeConversations")} data-ui-recents>
          {recencyGroups.map(({ group, rows }) => (
            <div key={group} data-ui-recency-group={group}>
              <div className={navigationStyles["sidebar-heading"]} id={`recency-${group}`}>
                <span>{t(`recency.${group}`)}</span>
              </div>
              <ul className={navigationStyles["session-list"]} aria-labelledby={`recency-${group}`}>
                {rows.map((session) => (
                  <SessionRow
                    key={session.navigation?.key ?? session.sessionId}
                    session={session}
                    dispatch={session.navigation?.dispatch ?? dispatch}
                    pendingActionTypes={pendingActionTypes}
                    menuOpen={openMenuSessionId === (session.navigation?.key ?? session.sessionId)}
                    editing={editingSessionId === (session.navigation?.key ?? session.sessionId)}
                    setMenuOpen={(open) => setSessionMenu(session.navigation?.key ?? session.sessionId, open)}
                    beginRename={() => {
                      setOpenMenuSessionId(undefined);
                      setEditingSessionId(session.navigation?.key ?? session.sessionId);
                    }}
                    finishRename={() => setEditingSessionId(undefined)}
                    onSelect={() => {
                      onNavigate();
                      if (session.navigation !== undefined) { session.navigation.select(); return; }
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
        {(navigation?.archived ?? state.archivedSessions).length > 0 ? (
          <details
            className={navigationStyles["archived-sessions"]}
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
            <ul className={navigationStyles["session-list"]} aria-label={t("archivedConversations")}>
              {archivedSessions.map((session) => (
                <SessionRow
                  key={session.navigation?.key ?? session.sessionId}
                  session={session}
                  dispatch={session.navigation?.dispatch ?? dispatch}
                  pendingActionTypes={pendingActionTypes}
                  menuOpen={openMenuSessionId === (session.navigation?.key ?? session.sessionId)}
                  editing={false}
                  setMenuOpen={(open) => setSessionMenu(session.navigation?.key ?? session.sessionId, open)}
                />
              ))}
            </ul>
          </details>
        ) : null}
        {searching && matchCount === 0 ? (
          <p className={navigationStyles["session-empty"]} data-ui-session-empty>{t("noMatches")}</p>
        ) : null}
      </div>
      {creatingGroup ? <TeamCreateDialog snapshot={snapshot} dispatch={dispatchResult} onClose={() => setCreatingGroup(false)} onCreated={mode => { setCreatingGroup(false); setGroupsExpanded(true); onNavigate(); onGroupCreated(mode); }} /> : null}
      <div className={navigationStyles["sidebar-footer"]}>
      {footer}
      <button
        type="button"
        className={navigationStyles["settings-button"]}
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


function matchingSessions(
  sessions: readonly NavigationSession[],
  normalizedSearch: string,
): readonly NavigationSession[] {
  return normalizedSearch.length === 0
    ? sessions
    : sessions.filter((session) =>
        session.label.toLocaleLowerCase().includes(normalizedSearch) || session.navigation?.locationLabel?.toLocaleLowerCase().includes(normalizedSearch) === true,
      );
}
