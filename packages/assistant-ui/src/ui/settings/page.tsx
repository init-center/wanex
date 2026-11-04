import { SkillsSection } from "./skills.js";
import { AssistantsSection, type SettingsNavigationGuard } from "./assistants.js";
import settingsStyles from "./styles.module.css";
import { useAppTranslation } from "../../i18n/provider.js";
import {
  Assistant,
  ArrowLeft,
  ModelChip,
  BookOpen,
  Devices,
  Sliders,
  CalendarClock,
  Palette,
  Puzzle,
  Wrench,
} from "../icons/index.js";
import { useRef, useLayoutEffect, type KeyboardEvent, type ReactNode, type Ref } from "react";
import type { Snapshot } from "../../application/model.js";
import type { AppProps, Client } from "../../client/contracts.js";
import type { DispatchAction, DispatchActionResult } from "../shared/action.js";
import { AvailabilityNotice } from "../shared/availability.js";
import { GeneralSection } from "./general.js";
import { AppearanceSection } from "./appearance.js";
import { ExtensionsSection } from "./extensions.js";
import { McpSection } from "./mcp.js";
import { ImageUnderstandingSetting } from "./image-understanding.js";
import { ModelsSection } from "./models.js";
import { SchedulesSection } from "./schedules.js";

export type SettingsSectionId =
  | "skills"
  | "assistants"
  | "models"
  | "general"
  | "appearance"
  | "schedules"
  | "extensions"
  | "tool-servers"
  | "connections";

const sectionIcons = {
  skills: BookOpen,
  assistants: Assistant,
  models: ModelChip,
  general: Sliders,
  appearance: Palette,
  schedules: CalendarClock,
  extensions: Puzzle,
  "tool-servers": Wrench,
  connections: Devices,
} as const;

const sectionLabels = {
  skills: "skills",
  assistants: "assistants",
  models: "models",
  general: "general",
  appearance: "appearance",
  schedules: "schedules",
  extensions: "extensions",
  "tool-servers": "toolServers",
} as const;

/**
 * Settings is a page, not a dialog: it takes over the window with its own
 * section navigation, and "Back to app" returns to the untouched conversation.
 * Navigation belongs to the current Client shell and is independent of model readiness.
 */
export function SettingsPage({
  connectionSettings,
  selectionRequest,
  selectedSection,
  onSectionChange,
  pageRef,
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
  onUseDraft,
}: {
  readonly connectionSettings?: AppProps["connectionSettings"];
  readonly selectionRequest?: { readonly id: number; readonly section: "models" | "connections" };
  readonly selectedSection: SettingsSectionId | undefined;
  readonly onSectionChange: (section: SettingsSectionId) => void;
  readonly pageRef: Ref<HTMLElement>;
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
  readonly onStartConversation?: (
    profile: import("@wanex/assistant/assistants").AssistantProfile,
  ) => void;
}): ReactNode {
  const { t } = useAppTranslation("settings");
  const navigationGuard = useRef<SettingsNavigationGuard["current"]>(undefined);
  const navigate = (next: () => void) => {
    if (navigationGuard.current) navigationGuard.current(next);
    else next();
  };
  const sections = [
    ...availableSections(snapshot, client),
    ...(connectionSettings === undefined ? [] : ["connections" as const]),
  ];
  const section =
    selectedSection !== undefined && sections.includes(selectedSection)
      ? selectedSection
      : sections[0]!;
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
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) {
          event.preventDefault();
          navigate(onClose);
        } else onKeyDown(event);
      }}
    >
      <nav className={settingsStyles["settings-nav"]} aria-label={t("settingsSections")}>
        <button
          type="button"
          className={settingsStyles["settings-back"]}
          data-ui-action="close-settings"
          disabled={connectionSettings?.busy}
          onClick={() => navigate(onClose)}
        >
          <ArrowLeft size={16} aria-hidden="true" /> {t("backToApp")}
        </button>
        <h1 className={settingsStyles["settings-nav-title"]}>{t("settings")}</h1>
        <ul>
          {sections.map((id) => {
            const Icon = sectionIcons[id];
            return (
              <li key={id}>
                <button
                  type="button"
                  className={settingsStyles["settings-nav-item"]}
                  aria-current={id === section ? "page" : undefined}
                  data-ui-settings-nav={id}
                  data-ui-initial-focus={id === section ? "true" : undefined}
                  disabled={connectionSettings?.busy}
                  onClick={() => {
                    if (connectionSettings?.canLeave() !== false)
                      navigate(() => onSectionChange(id));
                  }}
                >
                  <Icon size={16} aria-hidden="true" />
                  <span>
                    {id === "connections" ? connectionSettings?.label : t(sectionLabels[id])}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className={settingsStyles["settings-content"]}>
        <div className={settingsStyles["settings-content-inner"]}>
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
            <SkillsSection library={client.skillLibrary} navigationGuard={navigationGuard} {...(snapshot.workspaceFolders.ok && snapshot.workspaceFolders.value.canPick ? { pickProject: async () => {
              const result = await dispatchResult({ type: "pick-project" });
              if (!result?.ok || result.output?.kind !== "web.projects" || result.output.result.kind !== "assistant.project-picked") throw new Error("Project selection failed");
              return result.output.result.project?.id;
            } } : {})} />
          ) : section === "models" ? (
            <>
              <ModelsSection client={client} onSnapshot={onSnapshot} onError={onError} />
              <ImageUnderstandingSetting snapshot={snapshot} dispatch={dispatch} />
            </>
          ) : section === "general" ? (
            <GeneralSection
              supportsNativeNotifications={client.supportsNativeNotifications === true}
              snapshot={snapshot}
              dispatch={dispatch}
            />
          ) : section === "appearance" ? (
            <AppearanceSection snapshot={snapshot} dispatch={dispatch} />
          ) : section === "schedules" ? (
            <SchedulesSection
              scheduleSettings={snapshot.view.settings.schedules}
              snapshot={snapshot}
              dispatch={dispatchResult}
            />
          ) : section === "extensions" ? (
            <ExtensionsSection plugins={snapshot.view.settings.plugins} dispatch={dispatchResult} />
          ) : (
            <McpSection settings={client.mcpSettings} navigationGuard={navigationGuard} {...(client.openExternalUrl ? { openExternalUrl: client.openExternalUrl } : {})} {...(onUseDraft ? { onUseDraft } : {})} />
          )}
        </div>
      </div>
    </section>
  );
}

function availableSections(snapshot: Snapshot, client: Client): readonly SettingsSectionId[] {
  return [
    "general",
    "appearance",
    ...(snapshot.team.availability?.state === "ready" ? ["assistants" as const] : []),
    "models",
    // A capability this host does not offer gets no page, rather than a page saying so.
    ...(client.skillLibrary === undefined ? [] : ["skills" as const]),
    ...(client.mcpSettings === undefined ? [] : ["tool-servers" as const]),
    ...(snapshot.view.settings.schedules.state === "unavailable" ? [] : ["schedules" as const]),
    ...(snapshot.view.settings.plugins.state === "unavailable" ? [] : ["extensions" as const]),
  ];
}
