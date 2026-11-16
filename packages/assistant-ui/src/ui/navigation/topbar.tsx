import navigationStyles from "./styles.module.css";
import sharedStyles from "../shared/styles.module.css";
import { useAppTranslation } from "../../i18n/provider.js";
import {
  LoaderCircle,
  PanelLeft,
  UsersRound,
  WifiOff,
} from "../icons/index.js";
import type { ReactNode } from "react";
import type { Snapshot } from "../../application/model.js";
import { cx } from "../cx.js";
import { AssistantAvatar } from "../assistant-avatar/index.js";

export function Topbar({
  snapshot,
  streamAvailable,
  streamReconnecting,
  sessionsOpen,
  sidebarCollapsed,
  inactive,
  openSessions,
  toggleSidebar,
  reconnectStream,
  groupDetailsOpen,
  toggleGroupDetails,
  actions,
}: {
  readonly snapshot: Snapshot;
  readonly streamAvailable: boolean;
  readonly streamReconnecting: boolean;
  readonly sessionsOpen: boolean;
  readonly sidebarCollapsed: boolean;
  readonly inactive: boolean;
  readonly openSessions: () => void;
  readonly toggleSidebar: () => void;
  readonly reconnectStream: () => void;
  readonly groupDetailsOpen?: boolean;
  /** Present only for group conversations: their members and coordinator live in a drawer. */
  readonly toggleGroupDetails?: () => void;
  readonly actions?: ReactNode;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  const state = snapshot.view;
  const groupMembers = state.selection?.kind === "team" &&
    snapshot.team.page?.conversation.conversationId === state.selection.conversationId
    ? snapshot.team.page.participants.filter(member => member.kind === "agent" && member.state !== "left")
    : [];
  // Model readiness is shown where it is fixed (the composer's model control);
  // the header only exposes it as a machine-readable state.
  return (
    <header
      className={navigationStyles["topbar"]}
      data-ui-topbar
      data-ui-provider-state={state.providerRunGate.state}
      inert={inactive ? true : undefined}
    >
      <div className={navigationStyles["topbar-title"]}>
        <button
          type="button"
          className={cx(sharedStyles["icon-button"], navigationStyles["mobile-nav-button"])} data-ui-icon-button
          data-ui-action="open-conversations"
          aria-label={t("openConversations")}
          aria-controls="conversation-navigation"
          aria-expanded={sessionsOpen}
          onClick={openSessions}
        >
          <PanelLeft size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={cx(sharedStyles["icon-button"], navigationStyles["desktop-sidebar-toggle"])} data-ui-icon-button
          data-ui-action="toggle-sidebar"
          aria-label={t(sidebarCollapsed ? "showSidebar" : "hideSidebar")}
          title={t(sidebarCollapsed ? "showSidebar" : "hideSidebar")}
          aria-controls="conversation-navigation"
          aria-expanded={!sidebarCollapsed}
          onClick={toggleSidebar}
        >
          <PanelLeft size={16} aria-hidden="true" />
        </button>
        {groupMembers.length ? <span className={navigationStyles["title-avatars"]} data-ui-title-avatars aria-hidden="true">
          {groupMembers.map(member => <AssistantAvatar key={member.participantId}
            identity={member.assistant?.id ?? member.participantId} avatarId={member.avatarId} size={24} />)}
        </span> : null}
        <h1 data-ui-selected-session-title>
          {state.titleMessage === "newConversation" ? t("newConversation") : state.title}
        </h1>
      </div>
      <div className={navigationStyles["top-actions"]}>
        {streamAvailable ? null : (
          <button
            type="button"
            className={navigationStyles["stream-state"]}
            data-ui-action="reconnect-live-updates"
            disabled={streamReconnecting}
            onClick={reconnectStream}
            aria-label={t("reconnectUpdates")}
            title={t("reconnectUpdates")}
          >
            {streamReconnecting
              ? <LoaderCircle size={13} />
              : <WifiOff size={13} />}
            <span>{t(streamReconnecting ? "reconnecting" : "paused")}</span>
            <span className={sharedStyles["sr-only"]}>{t("updatesPaused")}</span>
          </button>
        )}
        {actions}
        {toggleGroupDetails === undefined ? null : (
          <button
            type="button"
            className={cx(sharedStyles["icon-button"], groupDetailsOpen === true && sharedStyles["is-active"])} data-ui-icon-button
            data-ui-action="toggle-group-details"
            aria-label={t("groupDetails")}
            title={t("groupDetails")}
            aria-pressed={groupDetailsOpen === true}
            onClick={toggleGroupDetails}
          >
            <UsersRound size={16} />
          </button>
        )}
      </div>
    </header>
  );
}
