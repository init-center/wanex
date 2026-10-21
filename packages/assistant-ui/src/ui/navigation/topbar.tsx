import { useAppTranslation } from "../../i18n/provider.js";
import {
  CircleAlert,
  LoaderCircle,
  PanelLeft,
  UsersRound,
} from "lucide-react";
import type { ReactNode } from "react";
import type { Snapshot } from "../../application/model.js";
import { classes } from "../classes.js";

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
  // Model readiness is shown where it is fixed (the composer's model control);
  // the header only exposes it as a machine-readable state.
  return (
    <header
      className={classes("topbar")}
      data-ui-topbar
      data-ui-provider-state={state.providerRunGate.state}
      inert={inactive ? true : undefined}
    >
      <div className={classes("topbar-title")}>
        <button
          type="button"
          className={classes("icon-button mobile-nav-button")}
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
          className={classes("icon-button desktop-sidebar-toggle")}
          data-ui-action="toggle-sidebar"
          aria-label={t(sidebarCollapsed ? "showSidebar" : "hideSidebar")}
          title={t(sidebarCollapsed ? "showSidebar" : "hideSidebar")}
          aria-controls="conversation-navigation"
          aria-expanded={!sidebarCollapsed}
          onClick={toggleSidebar}
        >
          <PanelLeft size={16} aria-hidden="true" />
        </button>
        <h1 data-ui-selected-session-title>
          {state.titleMessage === "newConversation" ? t("newConversation") : state.title}
        </h1>
      </div>
      <div className={classes("top-actions")}>
        {streamAvailable ? null : (
          <button
            type="button"
            className={classes("stream-state")}
            data-ui-action="reconnect-live-updates"
            disabled={streamReconnecting}
            onClick={reconnectStream}
            aria-label={t("reconnectUpdates")}
            title={t("reconnectUpdates")}
          >
            {streamReconnecting
              ? <LoaderCircle size={13} className={classes("is-running")} />
              : <CircleAlert size={13} />}
            <span>{t(streamReconnecting ? "reconnecting" : "paused")}</span>
            <span className={classes("sr-only")}>{t("updatesPaused")}</span>
          </button>
        )}
        {actions}
        {toggleGroupDetails === undefined ? null : (
          <button
            type="button"
            className={classes(`icon-button ${groupDetailsOpen === true ? "is-active" : ""}`)}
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
