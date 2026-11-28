import { MemoriesSection } from "./memories.js";
import { ArchivedSection } from "./archived.js";
import { SkillsSection } from "./skills.js";
import { AssistantsSection, type SettingsNavigationGuard } from "./assistants.js";
import settingsStyles from "./styles.module.css";
import { useAppTranslation } from "../../i18n/provider.js";
import {
  Assistant,
  Archive,
  ArrowLeft,
  ModelChip,
  Memory,
  MessagesSquare,
  BookOpen,
  Devices,
  Gauge,
  Sliders,
  CalendarClock,
  Palette,
  Puzzle,
  Plug,
  PanelLeft,
} from "../icons/index.js";
import { useRef, useState, useEffect, useLayoutEffect, type KeyboardEvent, type ReactNode, type Ref, type RefObject } from "react";
import { useFocusBoundary } from "../shared/focus-boundary.js";
import sharedStyles from "../shared/styles.module.css";
import type { Snapshot } from "../../application/model.js";
import type { AppProps, Client } from "../../client/contracts.js";
import type { DispatchAction, DispatchActionResult } from "../shared/action.js";
import { AvailabilityNotice } from "../shared/availability.js";
import { GeneralSection } from "./general.js";
import { AppearanceSection } from "./appearance.js";
import { ExtensionsSection } from "./extensions.js";
import { McpSection } from "./mcp.js";
import { ChannelsSection } from "./channels.js";
import { ImageUnderstandingSetting } from "./image-understanding.js";
import { ModelsSection } from "./models.js";
import { SchedulesSection } from "./schedules.js";
import { UsageSection } from "./usage.js";
import { useSectionMotion } from "./use-section-motion.js";

export type SettingsSectionId =
  | "memory"
  | "archived"
  | "usage"
  | "skills"
  | "assistants"
  | "models"
  | "general"
  | "appearance"
  | "schedules"
  | "extensions"
  | "tool-servers"
  | "channels"
  | "connections";

const sectionIcons = {
  memory: Memory,
  archived: Archive,
  usage: Gauge,
  skills: BookOpen,
  assistants: Assistant,
  models: ModelChip,
  general: Sliders,
  appearance: Palette,
  schedules: CalendarClock,
  extensions: Puzzle,
  "tool-servers": Plug,
  channels: MessagesSquare,
  connections: Devices,
} as const;

const sectionLabels = {
  memory: "memory",
  archived: "archived",
  usage: "usage",
  skills: "skills",
  assistants: "assistants",
  models: "models",
  general: "general",
  appearance: "appearance",
  schedules: "schedules",
  extensions: "extensions",
  "tool-servers": "toolServers",
  channels: "channels",
} as const;

/**
 * Settings is a page, not a dialog: it takes over the window with its own
 * section navigation, and "Back to app" returns to the untouched conversation.
 * Navigation belongs to the current Client shell and is independent of model readiness.
 */
export function SettingsPage({
  connectionSettings,
  sessionNavigation,
  selectionRequest,
  selectedSection,
  onSectionChange,
  pageRef,
  closeRequestRef,
  client,
  snapshot,
  dispatch,
  dispatchResult,
  refreshError,
  refreshing,
  retryRefresh,
  onSnapshot,
  onError,
  onClose,
  onKeyDown,
  onStartConversation,
  onOpenSession,
  onUseDraft,
}: {
  readonly sessionNavigation?: AppProps["sessionNavigation"];
  readonly connectionSettings?: AppProps["connectionSettings"];
  readonly selectionRequest?: {
    readonly id: number;
    readonly section: "models" | "connections";
    readonly focus?: "voice-input";
  };
  readonly selectedSection: SettingsSectionId | undefined;
  readonly onSectionChange: (section: SettingsSectionId) => void;
  readonly pageRef: Ref<HTMLElement>;
  readonly closeRequestRef?: RefObject<(() => void) | undefined>;
  readonly client: Client;
  readonly snapshot: Snapshot;
  readonly dispatch: DispatchAction;
  readonly dispatchResult: DispatchActionResult;
  readonly refreshError: string | undefined;
  readonly refreshing: boolean;
  readonly retryRefresh: () => void;
  readonly onSnapshot: (snapshot: Snapshot) => void;
  readonly onError: (message: string | undefined) => void;
  readonly onClose: () => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  readonly onUseDraft?: (text: string) => void;
  readonly onOpenSession?: (sessionId: string) => void;
  readonly onStartConversation?: (
    profile: import("@wanex/assistant/assistants").AssistantProfile,
  ) => void;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  const { t: controlsT } = useAppTranslation("controls");
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && window.matchMedia("(max-width: 860px)").matches);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const navRef = useRef<HTMLElement>(null);
  const navToggle = useRef<HTMLButtonElement>(null);
  const navReturnFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 860px)");
    const update = () => {
      if (media.matches && navRef.current?.contains(document.activeElement)) requestAnimationFrame(() => navToggle.current?.focus());
      setNarrow(media.matches); setDrawerOpen(false);
    };
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const closeNavigation = () => setDrawerOpen(false);
  const navigationBoundary = useFocusBoundary({ active: narrow && drawerOpen, containerRef: navRef, returnFocusRef: navReturnFocus, initialFocusSelector: '[aria-current="page"]' });
  const navigationGuard = useRef<SettingsNavigationGuard["current"]>(undefined);
  const navigate = (next: () => void) => {
    if (navigationGuard.current) navigationGuard.current(next);
    else next();
  };
  useLayoutEffect(() => {
    if (!closeRequestRef) return;
    const request = () => {
      if (connectionSettings?.canLeave() !== false) navigate(onClose);
    };
    closeRequestRef.current = request;
    return () => { if (closeRequestRef.current === request) closeRequestRef.current = undefined; };
  }, [closeRequestRef, connectionSettings?.canLeave, onClose]);
  const sections = [
    ...availableSections(snapshot, client),
    ...(connectionSettings === undefined ? [] : ["connections" as const]),
    ...(client.readUsageSummary === undefined ? [] : ["usage" as const]),
    "archived" as const,
  ];
  const section =
    selectedSection !== undefined && sections.includes(selectedSection)
      ? selectedSection
      : sections[0]!;
  const contentRef = useRef<HTMLDivElement>(null);
  useSectionMotion(contentRef, section);
  useLayoutEffect(() => {
    if (selectedSection !== section) onSectionChange(section);
  }, [selectedSection, section, onSectionChange]);
  useLayoutEffect(() => {
    if (selectionRequest !== undefined) navigate(() => onSectionChange(selectionRequest.section));
  }, [selectionRequest]);
  const notice =
    refreshError === undefined ? null : (
      <AvailabilityNotice message={refreshError} retrying={refreshing} retry={retryRefresh} />
    );

  return (
    <section
      ref={pageRef}
      className={settingsStyles["settings-page"]}
      aria-label={t("settings")}
      data-ui-settings-panel
      data-ui-settings-section={section}
      data-ui-settings-navigation={narrow ? (drawerOpen ? "open" : "closed") : (collapsed ? "closed" : "open")}
      onKeyDown={(event) => {
        if (narrow && drawerOpen) {
          navigationBoundary.handleKeyDown(event);
          if (event.key === "Escape" && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); closeNavigation(); }
          return;
        }
        if (event.key === "Escape" && !event.defaultPrevented) {
          event.preventDefault();
          navigate(onClose);
        } else onKeyDown(event);
      }}
    >
      {narrow && drawerOpen ? <button type="button" className={settingsStyles["settings-scrim"]} data-ui-settings-scrim aria-label={controlsT("hideSidebar")} onClick={closeNavigation}/> : null}
      <nav ref={navRef} id="settings-navigation" className={settingsStyles["settings-nav"]} aria-label={t("settingsSections")}
        inert={(narrow ? !drawerOpen : collapsed) || undefined} role={narrow ? "dialog" : undefined} aria-modal={narrow && drawerOpen || undefined}>
        <button type="button" className={settingsStyles["settings-nav-toggle"]} data-ui-settings-navigation-close aria-label={controlsT("hideSidebar")}
          onClick={() => { if (narrow) closeNavigation(); else { setCollapsed(true); requestAnimationFrame(() => navToggle.current?.focus()); } }}><PanelLeft size={18}/></button>
        <button
          type="button"
          className={settingsStyles["settings-back"]}
          data-ui-action="close-settings"
          disabled={connectionSettings?.busy}
          onClick={() => navigate(onClose)}
        >
          <ArrowLeft size={18} aria-hidden="true" /> {t("backToApp")}
        </button>
        <h2 className={settingsStyles["settings-nav-title"]}>{t("settings")}</h2>
        <ul>
          {sections.map((id, index) => {
            const Icon = sectionIcons[id];
            const groupStart = index > 0 && sectionGroup(sections[index - 1]!) !== sectionGroup(id);
            return (
              <li key={id} data-ui-settings-group-start={groupStart ? "true" : undefined}>
                <button
                  type="button"
                  className={settingsStyles["settings-nav-item"]}
                  aria-current={id === section ? "page" : undefined}
                  data-ui-settings-nav={id}
                  data-ui-initial-focus={id === section && !narrow && !collapsed ? "true" : undefined}
                  disabled={connectionSettings?.busy}
                  onClick={() => {
                    if (connectionSettings?.canLeave() !== false)
                      navigate(() => { onSectionChange(id); if (narrow) closeNavigation(); });
                  }}
                >
                  <Icon size={18} aria-hidden="true" />
                  <span>
                    {id === "connections" ? connectionSettings?.label : t(sectionLabels[id])}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </nav>
      <header className={settingsStyles["settings-topbar"]} inert={narrow && drawerOpen || undefined}>
        <button ref={navToggle} type="button" className={sharedStyles["icon-button"]} data-ui-settings-navigation-open
          data-ui-initial-focus={narrow || collapsed ? "true" : undefined} aria-controls="settings-navigation" aria-expanded={narrow ? drawerOpen : !collapsed} aria-label={controlsT("showSidebar")}
          onClick={() => { if (narrow) { navReturnFocus.current = navToggle.current; setDrawerOpen(true); } else { setCollapsed(false); requestAnimationFrame(() => navRef.current?.querySelector<HTMLButtonElement>('[data-ui-settings-navigation-close]')?.focus()); } }}><PanelLeft size={18}/></button>
        <h1>{t("settings")}</h1>
      </header>
      <div className={settingsStyles["settings-content"]} inert={narrow && drawerOpen || undefined}>
        <div ref={contentRef} className={settingsStyles["settings-content-inner"]} data-ui-settings-content>
          {section === "connections" ? null : notice}
          {section === "connections" ? (
            connectionSettings?.content
          ) : section === "assistants" ? (
            <AssistantsSection
              client={client}
              snapshot={snapshot}
              dispatch={dispatchResult}
              navigationGuard={navigationGuard}
              {...(onStartConversation ? { onStartConversation } : {})}
            />
          ) : section === "skills" && client.skillLibrary ? (
            <SkillsSection library={client.skillLibrary} navigationGuard={navigationGuard}/>
          ) : section === "models" ? (
            <>
              <ModelsSection
                client={client}
                onSnapshot={onSnapshot}
                navigationGuard={navigationGuard}
                {...(selectionRequest?.section === "models" && selectionRequest.focus === "voice-input"
                  ? { openVoiceRequestId: selectionRequest.id }
                  : {})}
              />
              <ImageUnderstandingSetting snapshot={snapshot} dispatch={dispatch} />
            </>
          ) : section === "general" ? (
            <GeneralSection
              supportsNativeNotifications={client.supportsNativeNotifications === true}
              snapshot={snapshot}
              dispatch={dispatch}
            />
          ) : section === "memory" ? (
            <MemoriesSection snapshot={snapshot} dispatch={dispatchResult} navigationGuard={navigationGuard}/>
          ) : section === "usage" ? (
            <UsageSection client={client} snapshot={snapshot} dispatch={dispatch} />
          ) : section === "archived" ? (
            <ArchivedSection client={client} snapshot={snapshot} dispatch={dispatch} {...(sessionNavigation ? { sessionNavigation } : {})}/>
          ) : section === "appearance" ? (
            <AppearanceSection snapshot={snapshot} dispatch={dispatch} />
          ) : section === "schedules" ? (
            <SchedulesSection
              scheduleSettings={snapshot.view.settings.schedules}
              snapshot={snapshot}
              dispatch={dispatchResult}
              navigationGuard={navigationGuard}
              {...(client.channelSettings === undefined ? {} : { channelSettings: client.channelSettings })}
              {...(onOpenSession ? { onOpenSession } : {})}
            />
          ) : section === "extensions" ? (
            <ExtensionsSection plugins={snapshot.view.settings.plugins} dispatch={dispatchResult} />
          ) : section === "channels" ? (
            <ChannelsSection
              {...(client.channelSettings === undefined ? {} : { channels: client.channelSettings })}
              snapshot={snapshot}
              dispatch={dispatchResult}
              navigationGuard={navigationGuard}
              {...(client.openExternalUrl ? { openExternalUrl: client.openExternalUrl } : {})}
            />
          ) : (
            <McpSection settings={client.mcpSettings} navigationGuard={navigationGuard} {...(client.openExternalUrl ? { openExternalUrl: client.openExternalUrl } : {})} {...(onUseDraft ? { onUseDraft } : {})} />
          )}
        </div>
      </div>
    </section>
  );
}

function sectionGroup(id: SettingsSectionId): number {
  if (id === "general" || id === "appearance") return 0;
  if (id === "assistants" || id === "memory" || id === "models") return 1;
  if (id === "skills" || id === "tool-servers" || id === "channels" || id === "schedules" || id === "extensions") return 2;
  return 3;
}

function availableSections(snapshot: Snapshot, client: Client): readonly SettingsSectionId[] {
  return [
    "general",
    "appearance",
    ...(snapshot.team.availability?.state === "ready" ? ["assistants" as const] : []),
    ...(snapshot.team.availability?.state === "ready" ? ["memory" as const] : []),
    "models",
    // A capability this host does not offer gets no page, rather than a page saying so.
    ...(client.skillLibrary === undefined ? [] : ["skills" as const]),
    ...(client.mcpSettings === undefined ? [] : ["tool-servers" as const]),
    ...(client.channelSettings === undefined ? [] : ["channels" as const]),
    ...(snapshot.view.settings.schedules.state === "unavailable" ? [] : ["schedules" as const]),
    ...(snapshot.view.settings.plugins.state === "unavailable" ? [] : ["extensions" as const]),
  ];
}
