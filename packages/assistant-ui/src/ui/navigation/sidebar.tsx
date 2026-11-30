import { roundNeedsRecovery } from "../team/round-activity.js";
import { ConfirmDialog } from "../primitives/confirm-dialog.js";
import { MoonMark } from "../primitives/moon.js";
import type { SessionNavigation, NavigationSession, NavigationTeam } from "../../client/contracts.js";
import navigationStyles from "./styles.module.css";
import sharedStyles from "../shared/styles.module.css";
import { useAppTranslation } from "../../i18n/provider.js";
import {
  ChevronDown,
  Plus,
  Search,
  Settings2,
  PanelLeft,
} from "../icons/index.js";
import {
  Suspense,
  lazy,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";

const LazyTeamCreateDialog = lazy(() =>
  import("../team/create.js").then((mod) => ({ default: mod.TeamCreateDialog })),
);
import type {
  Action,
  Snapshot,
} from "../../application/model.js";
import { cx } from "../cx.js";
import { groupSidebarSessions } from "./recency.js";
import type { DispatchAction, DispatchActionResult } from "../shared/action.js";
import { GroupRow } from "./group-row.js";
import { SessionRow } from "./session-row.js";
import { useNavigationShortcuts, formatShortcut } from "./shortcuts.js";
import { useSidebarLayout } from "./use-sidebar-layout.js";
import { ThemeIcon } from "./theme-icon.js";

export function Sidebar({
  inactive = false,
  navigation,
  snapshot,
  dispatch,
  dispatchResult,
  pendingActionTypes,
  drawerOpen,
  collapsed,
  navigationRef,
  onKeyDown,
  onNavigate,
  onCloseNavigation,
  onGroupCreated,
  onForkSession,
  openSettings,
  openSearch,
  startNew,
  toggleSidebar,
  toggleWorkbench,
  openFind,
  openShortcuts,
  navigateBack,
  navigateForward,
  toggleTheme,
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
  readonly navigationRef: RefObject<HTMLElement | null>;
  readonly onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
  readonly onNavigate: () => void;
  readonly onCloseNavigation: () => void;
  readonly onGroupCreated: (mode: "discussion" | "coordinated") => void;
  readonly onForkSession?: (session: NavigationSession) => void;
  readonly openSettings: () => void;
  readonly openSearch: () => void;
  readonly startNew: () => void;
  readonly toggleSidebar?: () => void;
  readonly toggleWorkbench?: () => void;
  readonly openFind?: () => void;
  readonly openShortcuts?: () => void;
  readonly navigateBack?: () => void;
  readonly navigateForward?: () => void;
  readonly toggleTheme: () => void;
  readonly footer?: ReactNode;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const state = snapshot.view;
  const layout = useSidebarLayout();
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [pinsExpanded, setPinsExpanded] = useState(true);
  const [groupsAll, setGroupsAll] = useState(false);
  const [groupsExpanded, setGroupsExpanded] = useState(true);
  const [openMenuSessionId, setOpenMenuSessionId] = useState<string | undefined>();
  const [editingSessionId, setEditingSessionId] = useState<string | undefined>();
  const [openMenuGroupId, setOpenMenuGroupId] = useState<string | undefined>();
  const [editingGroupId, setEditingGroupId] = useState<string | undefined>();
  const [closingGroup, setClosingGroup] = useState<NavigationTeam | undefined>();
  const recencyGroups = groupSidebarSessions<NavigationSession>(navigation?.sessions ?? state.recentSessions);
  const pinnedGroupIds = new Set(
    snapshot.status.ok ? (snapshot.status.value?.state?.preferences?.pinnedGroups ?? []) : [],
  );
  const rawGroups: readonly NavigationTeam[] = navigation?.groups ?? snapshot.team.conversations;
  const isGroupPinned = (group: NavigationTeam): boolean =>
    group.pinned ?? pinnedGroupIds.has(group.conversationId);
  const groups: readonly NavigationTeam[] = [
    ...rawGroups.filter(isGroupPinned),
    ...rawGroups.filter((group) => !isGroupPinned(group)),
  ];
  const visibleGroups = groupsAll ? groups : groups.slice(0, 4);
  const selectedTeamPage = snapshot.team.state === "ready" ? snapshot.team.page : undefined;
  const needsRecovery = selectedTeamPage?.rounds.some((round) =>
    roundNeedsRecovery(round, selectedTeamPage.deliveries, snapshot.team.work, selectedTeamPage.messages)
  ) === true;
  const recoveryOnly = needsRecovery && !selectedTeamPage?.rounds.some((round) =>
    round.status === "running" && !roundNeedsRecovery(round, selectedTeamPage.deliveries, snapshot.team.work, selectedTeamPage.messages)
  );
  const groupIsWorking = (group: NavigationTeam) =>
    group.activeRound && !(recoveryOnly && group.conversationId === selectedTeamPage?.conversation.conversationId);
  const groupWorking = groups.some(groupIsWorking);
  const groupAttention = groupWorking || groups.some(group => group.attention);
  useNavigationShortcuts({
    navigationRef,
    inactive,
    openSearch,
    startNew,
    openSettings,
    ...(toggleSidebar ? { toggleSidebar } : {}),
    ...(toggleWorkbench ? { toggleWorkbench } : {}),
    ...(openFind ? { openFind } : {}),
    ...(openShortcuts ? { openShortcuts } : {}),
    ...(navigateBack ? { navigateBack } : {}),
    ...(navigateForward ? { navigateForward } : {}),
  });
  const newShortcut = formatShortcut("N");
  const searchShortcut = formatShortcut("K");
  const canCreateDiscussion =
    snapshot.team.availability?.capabilities.canCreateDiscussion === true;
  const canCreateCoordinated =
    snapshot.team.availability?.capabilities.canCreateCoordinated === true;

  function setSessionMenu(sessionId: string, open: boolean): void {
    setOpenMenuSessionId(open ? sessionId : undefined);
    if (open) {
      setEditingSessionId(undefined);
      setOpenMenuGroupId(undefined);
    }
  }

  function setGroupMenu(groupKey: string, open: boolean): void {
    setOpenMenuGroupId(open ? groupKey : undefined);
    if (open) {
      setEditingGroupId(undefined);
      setOpenMenuSessionId(undefined);
    }
  }

  const renderSessionGroup = ({ group, rows }: (typeof recencyGroups)[number]): ReactNode[] => [
              <li role="presentation" key={`heading:${group}`} data-ui-recency-group={group} className={navigationStyles["sidebar-heading"]} id={`recency-${group}`}>
                {group === "pinned" ? <button type="button" className={navigationStyles["group-disclosure"]} aria-expanded={pinsExpanded} onClick={() => setPinsExpanded(value => !value)}><ChevronDown size={12}/><span>{t("pinned")}</span><small>{rows.length}</small>{!pinsExpanded && rows.some(row => row.attention) ? <MoonMark size={8} state="waiting" label={t("attention.review")}/> : null}</button> : <span>{t(`recency.${group}`)}</span>}
              </li>,
                ...rows.map((session) => (
                  <SessionRow
                    key={session.navigation?.key ?? session.sessionId}
                    session={session}
                    hidden={group === "pinned" && !pinsExpanded}
                    onPin={() => {
                      if (session.navigation?.setPinned) { void session.navigation.setPinned(!session.pinned); return; }
                      if (!snapshot.status.ok) return;
                      const ids = snapshot.status.value.state.preferences.pinnedSessions ?? [];
                      if (!session.pinned && ids.length >= 256) return;
                      void dispatch({ type: "update-preferences", input: { preferences: { pinnedSessions: session.pinned ? ids.filter(id => id !== session.sessionId) : [...new Set([...ids, session.sessionId])] } } });
                    }}
                    {...(onForkSession && !session.archived && !session.navigation?.unavailable ? { onFork: () => onForkSession(session) } : {})}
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
                )),
  ];


  return (
    <aside
      ref={navigationRef}
      id="conversation-navigation"
      className={navigationStyles["sidebar"]}
      aria-label={t("navigation")}
      inert={inactive || (collapsed && !drawerOpen) ? true : undefined}
      role={drawerOpen ? "dialog" : undefined}
      aria-modal={drawerOpen ? "true" : undefined}
      data-ui-session-drawer
      data-ui-drawer-open={drawerOpen ? "true" : "false"}
      onKeyDown={onKeyDown}
    >
      <button type="button" className={navigationStyles["drawer-close"]} data-ui-action="close-conversations" aria-label={t("hideSidebar")} onClick={onCloseNavigation}><PanelLeft size={18}/></button>
      <div className={navigationStyles["sidebar-full"]} data-ui-sidebar-full>
      <button
        type="button"
        className={navigationStyles["new-button"]}
        data-ui-action="new-conversation"
        data-ui-initial-focus
        onClick={startNew}
      >
        <Plus size={18} aria-hidden="true" /> {t("newConversation")}<kbd>{newShortcut}</kbd>
      </button>
      <button type="button" className={navigationStyles["nav-action"]} data-ui-session-search onClick={openSearch}>
        <Search size={16} aria-hidden="true"/><span>{t("search")}</span><kbd>{searchShortcut}</kbd>
      </button>
      <ul className={navigationStyles["session-library"]} data-ui-session-list aria-label={t("navigation")} ref={layout.libraryRef}>
        <li role="presentation" className={navigationStyles["sidebar-hover"]} ref={layout.highlightRef} aria-hidden="true" />
        {[
        ...recencyGroups.filter(group => group.group === "pinned").flatMap(renderSessionGroup),
        groups.length === 0 && !creatingGroup && !(canCreateDiscussion || canCreateCoordinated) ? null : (
        <li key="groups" className={navigationStyles["group-section"]}><section aria-labelledby="groups-heading" data-ui-team-list>
          {groups.length === 0 && !creatingGroup ? (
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
              aria-label={t("groups")} aria-expanded={groupsExpanded} aria-controls="sidebar-group-list"
              onClick={() => setGroupsExpanded(previous => !previous)}>
              <ChevronDown size={12} aria-hidden="true" /><span>{t("groups")}</span><small>{groups.length}</small>{!groupsExpanded && groupAttention ? <MoonMark state={groupWorking ? "working" : "waiting"} size={8} label={t("agentsResponding")}/> : null}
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
          <ul id="sidebar-group-list" className={cx(navigationStyles["session-list"], navigationStyles["group-list"])} aria-label={t("groups")} hidden={!groupsExpanded}>
            {visibleGroups.map((conversation) => {
              const groupKey = conversation.navigation?.key ?? conversation.conversationId;
              const selected = conversation.navigation?.selected ?? (state.selection?.kind === "team" &&
                state.selection.conversationId === conversation.conversationId);
              const pinned = isGroupPinned(conversation);
              return (
                <GroupRow
                  key={groupKey}
                  conversation={conversation}
                  selected={selected}
                  pinned={pinned}
                  working={groupIsWorking(conversation)}
                  dispatch={conversation.navigation?.dispatch ?? dispatch}
                  pendingActionTypes={pendingActionTypes}
                  menuOpen={openMenuGroupId === groupKey}
                  editing={editingGroupId === groupKey}
                  setMenuOpen={(open) => setGroupMenu(groupKey, open)}
                  beginRename={() => {
                    setOpenMenuGroupId(undefined);
                    setEditingGroupId(groupKey);
                  }}
                  finishRename={() => setEditingGroupId(undefined)}
                  onPin={() => {
                    if (conversation.navigation?.setPinned) {
                      void conversation.navigation.setPinned(!pinned);
                      return;
                    }
                    if (!snapshot.status.ok) return;
                    const ids = snapshot.status.value?.state?.preferences?.pinnedGroups ?? [];
                    if (!pinned && ids.length >= 256) return;
                    void dispatch({
                      type: "update-preferences",
                      input: {
                        preferences: {
                          pinnedGroups: pinned
                            ? ids.filter((id) => id !== conversation.conversationId)
                            : [...new Set([...ids, conversation.conversationId])],
                        },
                      },
                    });
                  }}
                  onRequestClose={() => setClosingGroup(conversation)}
                  onSelect={() => {
                    onNavigate();
                    if (conversation.navigation !== undefined) { conversation.navigation.select(); return; }
                    void dispatch({
                      type: "select-team-conversation",
                      conversationId: conversation.conversationId,
                    });
                  }}
                />
              );
            })}
          </ul>
          {groupsExpanded && groups.length > 4 ? <button type="button" className={navigationStyles["show-more"]} onClick={() => setGroupsAll(value => !value)}><ChevronDown size={12}/>{t(groupsAll ? "showLess" : "showAllGroups", { count: groups.length })}</button> : null}
        </section></li>
        ),
        ...recencyGroups.filter(group => group.group !== "pinned").flatMap(renderSessionGroup),
        ]}
        {navigation?.status === undefined ? null : <li role="presentation">{navigation.status}</li>}

      </ul>
      {creatingGroup ? (
        <Suspense fallback={null}>
          <LazyTeamCreateDialog snapshot={snapshot} dispatch={dispatchResult} onClose={() => setCreatingGroup(false)} onCreated={mode => { setCreatingGroup(false); setGroupsExpanded(true); onNavigate(); onGroupCreated(mode); }} />
        </Suspense>
      ) : null}
      <ConfirmDialog
        open={closingGroup !== undefined}
        title={t("closeGroup")}
        description={t("closeGroupConfirmation")}
        confirmLabel={t("closeGroup")}
        cancelLabel={t("keepOpen")}
        busy={pendingActionTypes.has("close-team-conversation")}
        onCancel={() => setClosingGroup(undefined)}
        onConfirm={() => {
          if (closingGroup === undefined) return;
          const target = closingGroup;
          const targetDispatch = target.navigation?.dispatch ?? dispatch;
          void targetDispatch({
            type: "close-team-conversation",
            input: { conversationId: target.conversationId },
          }).then((ok) => {
            if (ok) setClosingGroup(undefined);
          });
        }}
      />
      <div className={navigationStyles["sidebar-footer"]}>
      {footer}
      <div className={navigationStyles["sidebar-footer-actions"]}>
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
      <button
        type="button"
        className={cx(sharedStyles["icon-button"], navigationStyles["theme-toggle"])}
        data-ui-action="toggle-theme"
        data-ui-icon-button
        aria-label={t("toggleTheme")}
        title={t("toggleTheme")}
        aria-disabled={pendingActionTypes.has("update-preferences")}
        onClick={toggleTheme}
      >
        <ThemeIcon theme={state.theme} motion={state.motion} inactive={inactive || (collapsed && !drawerOpen)} />
      </button>
      </div>
      </div>
      </div>
    </aside>
  );
}
