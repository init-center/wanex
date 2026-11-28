import { readWorkbenchTools } from "./workbench/view.js";
const workspaceTools = readWorkbenchTools();
import {
  AlertCircle,
  Laptop,
  LoaderCircle,
  Server,
  Settings2,
  X,
} from "@wanex/assistant-ui/icons";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
  type ReactNode,
} from "react";
import {
  App as AssistantApp,
  ComposerContextChip,
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
  PopoutCardContext,
  ScreenCaptureContext,
  type ScreenCaptureContextValue,
} from "@wanex/assistant-ui/client";
import type { DesktopCardsRendererBridge } from "../cards/bridge.js";
import type { DesktopQuickAskRendererBridge } from "../quick-ask/bridge.js";
import type { Client as AssistantClient, AppProps } from "@wanex/assistant-ui/client";
import type { Snapshot } from "@wanex/assistant-ui";
import type { ServerProfileClient } from "./server/client.js";
import { ConnectionsSection } from "./server/connections.js";
import type { DesktopServerProfile } from "../server/profile.js";
import type { DesktopMobileAccessRendererBridge } from "../mobile/bridge.js";
import type {
  DesktopAssistantLocation,
  DesktopAssistantRendererBridge,
} from "../assistant/bridge.js";
import { openNavigationCache } from "./assistant/navigation-cache.js";
import { AssistantDirectory } from "./assistant/directory.js";
import { navigationPreview } from "./assistant/navigation-preview.js";
import type { NavigationSession } from "@wanex/assistant-ui/client";
import { markDesktopRendererRootCommit } from "./startup.js";
import { resolveLocale, type AppLocale } from "@wanex/assistant-ui/localization";
import type { DesktopLocalizationBridge } from "../localization/bridge.js";
import { DesktopLanguageProvider, desktopDisplayError, useDesktopTranslation, type DesktopDisplayError } from "./i18n.js";

export const ProductRenderer = memo(function ProductRenderer({
  createLocalAssistantClient,
  assistantLocationClient,
  serverProfileClient,
  mobileAccessClient,
  localizationClient,
  initialLocale,
  onLanguageChange: notifyBootstrapLanguage,
  clientLanguages = typeof navigator === "undefined" ? [] : navigator.languages,
}: {
  readonly createLocalAssistantClient: () => AssistantClient;
  readonly assistantLocationClient: DesktopAssistantRendererBridge | undefined;
  readonly serverProfileClient: ServerProfileClient | undefined;
  readonly mobileAccessClient?: DesktopMobileAccessRendererBridge | undefined;
  readonly localizationClient?: DesktopLocalizationBridge | undefined;
  readonly initialLocale?: AppLocale;
  readonly onLanguageChange?: (locale: AppLocale) => void;
  readonly clientLanguages?: readonly string[];
}): ReactNode {
  const [locale, setLocale] = useState<AppLocale>(() => initialLocale ?? resolveLocale(undefined, clientLanguages));
  const onLanguageChange = useCallback((next: AppLocale) => {
    setLocale(next);
    // Native synchronization is display-only and must not roll back canonical preferences.
    void localizationClient?.setDisplayLocale(next).catch(() => {});
  }, [localizationClient]);
  useLayoutEffect(() => { notifyBootstrapLanguage?.(locale); }, [locale, notifyBootstrapLanguage]);
  return (
    <DesktopLanguageProvider locale={locale}>
      <ProductContents
        createLocalAssistantClient={createLocalAssistantClient}
        assistantLocationClient={assistantLocationClient}
        serverProfileClient={serverProfileClient}
        mobileAccessClient={mobileAccessClient}
        locale={locale}
        clientLanguages={clientLanguages}
        onLanguageChange={onLanguageChange}
      />
    </DesktopLanguageProvider>
  );
});

function ProductContents({ createLocalAssistantClient, assistantLocationClient, serverProfileClient, mobileAccessClient, locale, clientLanguages, onLanguageChange }: {
  readonly createLocalAssistantClient: () => AssistantClient;
  readonly assistantLocationClient: DesktopAssistantRendererBridge | undefined;
  readonly serverProfileClient: ServerProfileClient | undefined;
  readonly mobileAccessClient?: DesktopMobileAccessRendererBridge | undefined;
  readonly locale: AppLocale;
  readonly clientLanguages: readonly string[];
  readonly onLanguageChange: (locale: AppLocale) => void;
}): ReactNode {
  const t = useDesktopTranslation();
  useLayoutEffect(markDesktopRendererRootCommit, []);
  const [settingsRequest, setSettingsRequest] = useState<{
    readonly id: number;
    readonly section?: "connections";
  }>();
  const [shortcutsRequest, setShortcutsRequest] = useState<number>();
  const requestSequence = useRef(0);
  const connectionBusy = useRef(false);
  const [connectionsBusy, setConnectionsBusy] = useState(false);
  const onConnectionPending = useCallback((pending: boolean) => { connectionBusy.current = pending; setConnectionsBusy(pending); }, []);
  const canLeaveConnections = useCallback(() => !connectionBusy.current, []);
  const consumeSettingsRequest = useCallback(() => setSettingsRequest(undefined), []);
  const consumeShortcutsRequest = useCallback(() => setShortcutsRequest(undefined), []);
  const openGeneralSettings = useCallback(() => {
    requestSequence.current += 1;
    setSettingsRequest({ id: requestSequence.current });
  }, []);
  const openShortcuts = useCallback(() => {
    requestSequence.current += 1;
    setShortcutsRequest(requestSequence.current);
  }, []);
  const locationTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [theme, setTheme] = useState<Snapshot["view"]["theme"]>("system");
  const [profiles, setProfiles] = useState<readonly DesktopServerProfile[]>([]);
  const [profilesLoading, setProfilesLoading] = useState(
    serverProfileClient !== undefined,
  );
  const [profilesError, setProfilesError] = useState<DesktopDisplayError>();
  useEffect(() => {
    let current = true;
    if (serverProfileClient === undefined) {
      setProfiles([]);
      setProfilesLoading(false);
      return () => { current = false; };
    }
    setProfilesLoading(true);
    setProfilesError(undefined);
    void serverProfileClient.listProfiles().then(
      (value) => {
        if (!current) return;
        setProfiles(value);
        setProfilesLoading(false);
      },
      (reason) => {
        if (!current) return;
        setProfilesError(desktopDisplayError(reason, "locationUnavailable"));
        setProfilesLoading(false);
      },
    );
    return () => { current = false; };
  }, [serverProfileClient]);
  const openConnections = useCallback(() => {
    if (serverProfileClient !== undefined) {
      requestSequence.current += 1;
      setSettingsRequest({ id: requestSequence.current, section: "connections" });
    }
  }, [serverProfileClient]);
  const handleProfilesChanged = useCallback((value: readonly DesktopServerProfile[]) => {
    setProfiles(value);
    setProfilesError(undefined);
  }, []);
  const connectionSettings = useMemo<AppProps["connectionSettings"]>(
    () =>
      serverProfileClient === undefined
        ? undefined
        : {
            label: t("connections"),
            busy: connectionsBusy,
            canLeave: canLeaveConnections,
            content: (
              <ConnectionsSection
                client={serverProfileClient}
                {...(mobileAccessClient === undefined ? {} : { mobileAccessClient })}
                profiles={profiles}
                loading={profilesLoading}
                loadError={
                  profilesError === undefined
                    ? undefined
                    : (profilesError.detail ?? t(profilesError.key))
                }
                onPendingChange={onConnectionPending}
                onProfilesChanged={handleProfilesChanged}
              />
            ),
          },
    [
      serverProfileClient,
      t,
      connectionsBusy,
      canLeaveConnections,
      mobileAccessClient,
      profiles,
      profilesLoading,
      profilesError,
      onConnectionPending,
      handleProfilesChanged,
    ],
  );
  return (
    <div className="desktop-renderer" data-ui-product-renderer data-ui-surface="assistant" data-theme={theme} lang={locale}>
      <div className="workspace-viewport">
        <AssistantWorkspace
          createLocalClient={createLocalAssistantClient}
          locationClient={assistantLocationClient}
          profiles={profiles}
          profilesLoading={profilesLoading}
          locationTriggerRef={locationTriggerRef}
          onThemeChange={setTheme}
          onLanguageChange={onLanguageChange}
          clientLanguages={clientLanguages}
          onManageServers={serverProfileClient === undefined ? undefined : openConnections}
          onOpenSettings={openGeneralSettings}
          onOpenShortcuts={openShortcuts}
          openSettingsRequest={settingsRequest?.id}
          openSettingsSection={settingsRequest?.section}
          onSettingsRequestHandled={consumeSettingsRequest}
          openShortcutsRequest={shortcutsRequest}
          onShortcutsRequestHandled={consumeShortcutsRequest}
          connectionSettings={connectionSettings}
        />
      </div>

    </div>
  );
}

interface WorkspaceProps {
  readonly connectionSettings?: AppProps["connectionSettings"];
  readonly openSettingsRequest?: number | undefined;
  readonly openSettingsSection?: "connections" | undefined;
  readonly onSettingsRequestHandled?: (() => void) | undefined;
  readonly openShortcutsRequest?: number | undefined;
  readonly onShortcutsRequestHandled?: (() => void) | undefined;
  readonly onOpenSettings?: (() => void) | undefined;
  readonly onOpenShortcuts?: (() => void) | undefined;
  readonly createLocalClient: () => AssistantClient;
  readonly locationClient: DesktopAssistantRendererBridge | undefined;
  readonly profiles: readonly DesktopServerProfile[];
  readonly profilesLoading: boolean;
  readonly onManageServers: (() => void) | undefined;
  readonly onThemeChange?: (theme: Snapshot["view"]["theme"]) => void;
  readonly onLanguageChange?: (locale: AppLocale) => void;
  readonly clientLanguages?: readonly string[];
  readonly locationTriggerRef?: RefObject<HTMLButtonElement | null>;
}

export function AssistantWorkspace(props: WorkspaceProps): ReactNode {
  const t = useDesktopTranslation();
  const [directory, setDirectory] = useState<AssistantDirectory>();
  useEffect(() => {
    let current = true;
    let owner: AssistantDirectory | undefined;
    void openNavigationCache(props.locationClient).then(cache => {
      if (!current) return;
      owner = new AssistantDirectory(props.createLocalClient(), props.locationClient, cache);
      setDirectory(owner);
    });
    return () => { current = false; owner?.close(); };
  }, [props.createLocalClient, props.locationClient]);
  if (directory === undefined) return <main className="assistant-location-loading" aria-busy="true">
    <LoaderCircle className="spin" size={18} aria-hidden="true" /><span role="status">{t("openingChat")}</span>
  </main>;
  return <DirectoryWorkspace {...props} directory={directory} />;
}

function DirectoryWorkspace({ directory, profiles, profilesLoading, locationClient, onManageServers, onOpenSettings, onOpenShortcuts,
  onThemeChange, onLanguageChange, clientLanguages, locationTriggerRef, connectionSettings, openSettingsRequest, openSettingsSection, onSettingsRequestHandled, openShortcutsRequest, onShortcutsRequestHandled }: WorkspaceProps & { readonly directory: AssistantDirectory }): ReactNode {
  const t = useDesktopTranslation();
  const directoryVersion = useSyncExternalStore(directory.subscribe, directory.version, directory.version);
  const [route, setRoute] = useState<{ key: string; generation: number; snapshot: Snapshot | undefined }>({ key: "local", generation: 0, snapshot: undefined });
  const [pendingLocation, setPendingLocation] = useState<string>();
  const [pendingSelection, setPendingSelection] = useState<{ key: string; sessionId?: string; teamId?: string }>();
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState(false);
  const [failedCreation, setFailedCreation] = useState<string>();
  const navigationRevision = useRef(0);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; navigationRevision.current += 1; }; }, []);
  useEffect(() => {
    if (profilesLoading) return;
    directory.setProfiles(profiles);
    let current = true;
    const queue = profiles.map(profile => `server:${profile.profileId}`);
    async function connectNext(): Promise<void> {
      while (current && queue.length > 0) {
        const key = queue.shift()!;
        try { await directory.connect(key); }
        catch { if (current) setFailed(previous => new Set(previous).add(key)); }
      }
    }
    void Promise.all(Array.from({ length: Math.min(4, queue.length) }, () => connectNext()));
    return () => { current = false; };
  }, [directory, profiles, profilesLoading]);
  const workspace = directory.get(route.key) ?? directory.get("local")!;
  const selectedScope = workspace.snapshot?.view.selection?.kind === "team" ? "group" : "session";
  const selectedId = selectedScope === "group" && workspace.snapshot?.view.selection?.kind === "team" ? workspace.snapshot.view.selection.conversationId : workspace.snapshot?.conversation.sessionId;
  useEffect(() => {
    const update = () => directory.setAttentionView(document.hasFocus() && document.visibilityState === "visible" && selectedId ? { key: workspace.key, generation: workspace.generation, scope: selectedScope, id: selectedId } : undefined);
    update(); window.addEventListener("focus", update); window.addEventListener("blur", update); document.addEventListener("visibilitychange", update);
    return () => { directory.setAttentionView(undefined); window.removeEventListener("focus", update); window.removeEventListener("blur", update); document.removeEventListener("visibilitychange", update); };
  }, [directory, workspace.key, workspace.generation, selectedScope, selectedId]);
  const attentionNavigate = useRef(navigate);
  attentionNavigate.current = navigate;
  useEffect(() => locationClient?.subscribeAttentionActivation?.(target => {
    const entry = directory.get(target.key);
    if (!entry || entry.generation !== target.generation) return;
    void attentionNavigate.current(target.key, target.scope === "session" ? target.id : undefined, false, target.scope === "group" ? target.id : undefined);
  }), [directory, locationClient]);
  const startPreferredNewRef = useRef<() => void>(() => {});
  startPreferredNewRef.current = () => {
    void navigate(
      directory.preferredLocation === "local" ||
        profiles.some((profile) => `server:${profile.profileId}` === directory.preferredLocation)
        ? directory.preferredLocation
        : "local",
    );
  };
  useEffect(() => locationClient?.subscribeSummon?.(mode => {
    if (mode === "settings") {
      onOpenSettings?.();
      return;
    }
    if (mode === "shortcuts") {
      onOpenShortcuts?.();
      return;
    }
    const focusComposer = () => {
      const hasBlockingLayer = [
        ...document.querySelectorAll('[role="dialog"], [role="alertdialog"], [data-ui-settings-panel]'),
      ].some((node) => node.closest("[hidden], [inert], [data-closed]") === null);
      if (hasBlockingLayer) return;
      const active = document.activeElement;
      if (
        mode === "focus" &&
        active instanceof Element &&
        active.closest('input, textarea, select, [contenteditable="true"], [data-ui-terminal]') !== null
      ) {
        return;
      }
      const composer =
        document.querySelector<HTMLTextAreaElement>('[data-ui-composer] textarea[name="text"]') ??
        document.querySelector<HTMLTextAreaElement>('textarea[name="team-message"]');
      if (composer && !composer.disabled) composer.focus();
    };
    if (mode === "new") {
      startPreferredNewRef.current();
      setTimeout(focusComposer, 60);
    } else {
      requestAnimationFrame(focusComposer);
    }
  }), [locationClient, onOpenSettings, onOpenShortcuts]);

  async function navigate(key: string, sessionId?: string, chooseLocation = false, teamId?: string): Promise<void> {
    const currentSelection = workspace.snapshot?.view.selection;
    if (pendingLocation === undefined && !workspace.unavailable && workspace.key === key &&
      (teamId !== undefined ? currentSelection?.kind === "team" && currentSelection.conversationId === teamId
        : sessionId !== undefined && currentSelection?.kind !== "team" && workspace.snapshot?.conversation.sessionId === sessionId)) return;
    const revision = ++navigationRevision.current;
    setPendingLocation(key);
    setPendingSelection({ key, ...(sessionId === undefined ? {} : { sessionId }), ...(teamId === undefined ? {} : { teamId }) });
    setError(false);
    setFailedCreation(undefined);
    try {
      const entry = await directory.connect(key);
      if (revision !== navigationRevision.current || !mounted.current) return;
      const scope = teamId === undefined ? sessionId : undefined;
      const cached = scope === undefined ? undefined : entry.conversations.get(scope);
      if (cached !== undefined) setRoute({ key, generation: entry.generation, snapshot: navigationPreview(cached, entry.snapshot) });
      const selected = await directory.navigate(entry, teamId !== undefined ? { type: "select-team-conversation", conversationId: teamId } : sessionId === undefined
        ? { type: "start-new-conversation" }
        : { type: "select-session", sessionId });
      if (!selected || revision !== navigationRevision.current || !mounted.current) return;
      if (chooseLocation) {
        directory.rememberLocation(key);
      }
      setFailed(previous => { const next = new Set(previous); next.delete(key); return next; });
      setRoute({ key, generation: entry.generation, snapshot: entry.snapshot });
    } catch {
      if (revision === navigationRevision.current && mounted.current) {
        const entry = directory.get(key);
        if (entry !== undefined) setRoute({ key, generation: entry.generation, snapshot: entry.snapshot });
        setError(true);
        if (sessionId === undefined && teamId === undefined) setFailedCreation(key);
      }
    } finally {
      if (revision === navigationRevision.current && mounted.current) { setPendingLocation(undefined); setPendingSelection(undefined); }
    }
  }

  const label = workspace.location.kind === "local" ? t("thisComputer") : workspace.location.name;
  const retry = useCallback(async (key: string): Promise<void> => {
    try {
      await directory.reconnect(key);
      if (mounted.current) setFailed(previous => { const next = new Set(previous); next.delete(key); return next; });
    } catch { if (mounted.current) setError(true); }
  }, [directory]);
  const failedCreationProfile = profiles.find(profile => `server:${profile.profileId}` === failedCreation);
  const cardsBridge = (globalThis as typeof globalThis & { wanexCards?: DesktopCardsRendererBridge }).wanexCards;
  const popoutValue = useMemo(
    () =>
      workspace.location.kind === "local" && cardsBridge
        ? {
            openCardPopout: (target: Parameters<DesktopCardsRendererBridge["openPopout"]>[0]) =>
              cardsBridge.openPopout(target).then(() => undefined),
          }
        : undefined,
    [workspace.location.kind, cardsBridge],
  );
  const sessionNavigation = useMemo<NonNullable<AppProps["sessionNavigation"]>>(() => {
    void directoryVersion;
    const buildRows = (archived: boolean): NavigationSession[] => directory.summaries().flatMap(summary => {
      const entry = directory.get(summary.key);
      const sessions = archived ? summary.archived : summary.recent;
      return (sessions ?? []).map(({ activity: _activity, ...session }) => {
        const activity = entry?.unavailable ? undefined : entry?.activity.read(session.sessionId);
        const attention = entry === undefined ? undefined : directory.attention.read({ key: entry.key, generation: entry.generation, scope: "session", id: session.sessionId });
        return {
          ...session,
          ...(activity === undefined ? {} : { activity }),
          ...(attention ? { attention } : {}),
          selected: pendingSelection !== undefined
            ? pendingSelection.key === summary.key && pendingSelection.sessionId === session.sessionId
            : entry !== undefined && entry === workspace && entry.snapshot?.view.selection?.kind !== "team" && entry.snapshot?.conversation.sessionId === session.sessionId,
          navigation: {
            key: JSON.stringify([summary.key, session.sessionId]),
            ...(entry === undefined ? {} : { generation: entry.generation }),
            ...(summary.location.kind === "server" ? { locationLabel: summary.location.name } : {}),
            unavailable: summary.unavailable,
            select: () => { void attentionNavigate.current(summary.key, session.sessionId); },
            setPinned: async (pinned: boolean) => {
              if (entry === undefined) return false;
              try { return await directory.setPinned(entry, session.sessionId, pinned); }
              catch { setError(true); return false; }
            },
            dispatch: async (action: Parameters<AssistantClient["dispatchAction"]>[0]) => {
              try { if (entry === undefined) throw new Error("Location unavailable"); return await directory.dispatch(entry, action); }
              catch { setError(true); return false; }
            },
            ...(entry?.client.readConversation === undefined ? {} : {
              readConversation: (request: Parameters<NonNullable<AssistantClient["readConversation"]>>[0], options?: Parameters<NonNullable<AssistantClient["readConversation"]>>[1]) =>
                entry.client.readConversation!(request, options),
            }),
          },
        };
      });
    }).sort((left, right) => right.updatedAt - left.updatedAt || left.navigation!.key.localeCompare(right.navigation!.key));
    const unavailable = profiles.filter(profile => failed.has(`server:${profile.profileId}`) || directory.get(`server:${profile.profileId}`)?.unavailable);
    return {
      sessions: buildRows(false),
      archived: buildRows(true),
      groups: directory.list().flatMap(entry => {
        const pinnedGroups = new Set(entry.index?.status.ok ? (entry.index.status.value?.state.preferences.pinnedGroups ?? []) : []);
        return (entry.index?.team.conversations ?? []).map(group => {
          const attention = directory.attention.read({ key: entry.key, generation: entry.generation, scope: "group", id: group.conversationId });
          return {
            ...group,
            pinned: pinnedGroups.has(group.conversationId),
            ...(attention ? { attention } : {}),
            navigation: {
              key: JSON.stringify([entry.key, group.conversationId]),
              ...(entry.location.kind === "server" ? { locationLabel: entry.location.name } : {}),
              selected: pendingSelection !== undefined ? pendingSelection.key === entry.key && pendingSelection.teamId === group.conversationId
                : entry === workspace && entry.snapshot?.view.selection?.kind === "team" && entry.snapshot.view.selection.conversationId === group.conversationId,
              select: () => { void attentionNavigate.current(entry.key, undefined, false, group.conversationId); },
              dispatch: (action) => directory.dispatch(entry, action),
              setPinned: (pinned) => directory.setGroupPinned(entry, group.conversationId, pinned),
            },
          };
        });
      }),
      startNew: () => { void attentionNavigate.current(directory.preferredLocation === "local" || profiles.some(profile => `server:${profile.profileId}` === directory.preferredLocation) ? directory.preferredLocation : "local"); },
      searchConversations: async (request, options) => {
        const entries = directory.list().filter(entry => !entry.unavailable && entry.client.searchConversations !== undefined);
        if (entries.length === 0) return [];
        const settled = await Promise.allSettled(
          entries.map(async entry => {
            const result = await entry.client.searchConversations!(request, options);
            return result.hits.map(hit => ({
              ...hit,
              navigation: {
                key: JSON.stringify([entry.key, hit.sessionId]),
                ...(entry.location.kind === "server" ? { locationLabel: entry.location.name } : {}),
                unavailable: entry.unavailable,
                select: () => { void attentionNavigate.current(entry.key, hit.sessionId); },
                dispatch: async (action: Parameters<AssistantClient["dispatchAction"]>[0]) => {
                  try { return await directory.dispatch(entry, action); }
                  catch { setError(true); return false; }
                },
                ...(entry.client.readConversation === undefined ? {} : {
                  readConversation: (readReq: Parameters<NonNullable<AssistantClient["readConversation"]>>[0], readOpts?: Parameters<NonNullable<AssistantClient["readConversation"]>>[1]) =>
                    entry.client.readConversation!(readReq, readOpts),
                }),
              },
            }));
          }),
        );
        if (options?.signal?.aborted) return [];
        const merged = settled.flatMap(item => item.status === "fulfilled" ? item.value : []);
        merged.sort((left, right) => {
          const activeLeft = left.status === "active" ? 0 : 1;
          const activeRight = right.status === "active" ? 0 : 1;
          if (activeLeft !== activeRight) return activeLeft - activeRight;
          const rankLeft = left.matchedIn === "both" ? 0 : left.matchedIn === "title" ? 1 : 2;
          const rankRight = right.matchedIn === "both" ? 0 : right.matchedIn === "title" ? 1 : 2;
          if (rankLeft !== rankRight) return rankLeft - rankRight;
          return right.updatedAt - left.updatedAt || (left.navigation?.key ?? left.sessionId).localeCompare(right.navigation?.key ?? right.sessionId);
        });
        return merged.slice(0, request.limit ?? 20);
      },
      status: unavailable.length === 0 ? null : <div className="location-status-list">{unavailable.map(profile => <button key={profile.profileId} type="button" className="quiet-button" title={t("reconnectLocation", { name: profile.name })} aria-label={t("reconnectLocation", { name: profile.name })} onClick={() => { void retry(`server:${profile.profileId}`); }}><AlertCircle size={13} aria-hidden="true" />{profile.name} · {t("locationOffline")}</button>)}</div>,
    };
  }, [directory, directoryVersion, pendingSelection, workspace, profiles, failed, retry, t]);
  const conversationLocationNode = useMemo(
    () => (
      <span className="conversation-location" data-ui-conversation-location title={t("executionLocation")}>
        {workspace.location.kind === "local" ? <Laptop size={14} aria-hidden="true" /> : <Server size={14} aria-hidden="true" />}
        {label}
        {workspace.unavailable ? ` · ${t("locationOffline")}` : ""}
      </span>
    ),
    [workspace.location.kind, workspace.unavailable, label, t],
  );
  const composerContextNode = useMemo(
    () => (
      <AssistantLocationControl
        {...(locationTriggerRef === undefined ? {} : { triggerRef: locationTriggerRef })}
        location={workspace.location}
        profiles={profiles}
        pending={pendingLocation !== undefined}
        disabled={locationClient === undefined || profilesLoading}
        onManageServers={onManageServers}
        onSelect={value => { if (value !== workspace.key) void attentionNavigate.current(value, undefined, true); }}
      />
    ),
    [locationTriggerRef, workspace.location, workspace.key, profiles, pendingLocation, locationClient, profilesLoading, onManageServers],
  );
  useEffect(() => {
    const quickAskBridge = (globalThis as typeof globalThis & {
      wanexQuickAsk?: DesktopQuickAskRendererBridge;
    }).wanexQuickAsk;
    return quickAskBridge?.subscribeOpenSession((sessionId) => {
      if (sessionId !== undefined) {
        void attentionNavigate.current("local", sessionId);
      }
    });
  }, []);

  const screenCaptureValue = useRef<ScreenCaptureContextValue | undefined>(undefined);
  const quickAskBridgeForCapture = (globalThis as typeof globalThis & {
    wanexQuickAsk?: DesktopQuickAskRendererBridge;
  }).wanexQuickAsk;
  if (quickAskBridgeForCapture === undefined) {
    screenCaptureValue.current = undefined;
  } else if (screenCaptureValue.current === undefined) {
    screenCaptureValue.current = {
      captureScreenRegion: async () => {
        const result = await quickAskBridgeForCapture.captureRegion();
        if (result.kind === "captured") {
          const copy = new Uint8Array(result.bytes);
          return {
            kind: "captured",
            file: new File([copy], result.filename, { type: result.mediaType }),
          };
        }
        if (result.kind === "permission_denied") {
          void quickAskBridgeForCapture.openScreenPermissionSettings().catch(() => {});
        }
        return result;
      },
      openScreenPermissionSettings: () =>
        quickAskBridgeForCapture.openScreenPermissionSettings(),
    };
  }

  return <ScreenCaptureContext.Provider value={screenCaptureValue.current}><PopoutCardContext.Provider value={popoutValue}><section className="assistant-workspace" data-ui-assistant-location={workspace.location.kind} data-ui-location-key={workspace.key}>
    {!error ? null : <div className="assistant-location-error" role="alert">
      <AlertCircle size={13} aria-hidden="true" /><span>{t("locationUnavailable")}</span>
      {failedCreation === undefined ? null : <div className="assistant-location-error-choice"><AssistantLocationControl
        location={failedCreationProfile === undefined ? { kind: "local" } : { kind: "server", profileId: failedCreationProfile.profileId, name: failedCreationProfile.name }}
        profiles={profiles} pending={pendingLocation !== undefined} disabled={profilesLoading}
        onManageServers={onManageServers}
        onSelect={value => { void navigate(value, undefined, true); }}
      /></div>}
      <button type="button" aria-label={t("dismissLocationError")} onClick={() => { setError(false); setFailedCreation(undefined); }}><X size={13} aria-hidden="true" /></button>
    </div>}
    <AssistantApp
      key={`${workspace.key}:${workspace.generation}`}
      {...(route.key === workspace.key && route.generation === workspace.generation && route.snapshot !== undefined ? { navigationSnapshot: route.snapshot } : {})}
      {...(workspace.location.kind === "local" && workspaceTools ? { workspaceTools } : {})}
      client={workspace.client}
      drafts={workspace.drafts}
      workflowDrafts={workspace.workflowDrafts}
      connectionUnavailable={workspace.unavailable || pendingLocation !== undefined}
      navigationPending={pendingLocation !== undefined}
      {...(workspace.snapshot === undefined ? {} : { initialSnapshot: workspace.snapshot })}
      {...(onThemeChange === undefined ? {} : { onThemeChange })}
      {...(onLanguageChange === undefined ? {} : { onLanguageChange })}
      {...(clientLanguages === undefined ? {} : { clientLanguages })}
      {...(connectionSettings === undefined ? {} : { connectionSettings })}
      {...(openSettingsRequest === undefined ? {} : { openSettingsRequest, ...(openSettingsSection === undefined ? {} : { openSettingsSection }) })}
      {...(onSettingsRequestHandled === undefined ? {} : { onSettingsRequestHandled })}
      {...(openShortcutsRequest === undefined ? {} : { openShortcutsRequest })}
      {...(onShortcutsRequestHandled === undefined ? {} : { onShortcutsRequestHandled })}
      sessionNavigation={sessionNavigation}
      conversationLocation={conversationLocationNode}
      composerContext={composerContextNode}
    />
  </section></PopoutCardContext.Provider></ScreenCaptureContext.Provider>;
}

export function AssistantLocationControl({
  triggerRef,
  location,
  profiles,
  pending,
  disabled,
  onSelect,
  onManageServers,
}: {
  readonly triggerRef?: RefObject<HTMLButtonElement | null>;
  readonly location: DesktopAssistantLocation;
  readonly profiles: readonly Pick<DesktopServerProfile, "profileId" | "name">[];
  readonly pending: boolean;
  readonly disabled: boolean;
  readonly onSelect: (value: string) => void;
  readonly onManageServers?: (() => void) | undefined;
}): ReactNode {
  const t = useDesktopTranslation();
  const label = location.kind === "local" ? t("thisComputer") : location.name;
  return (
    <Menu>
      <MenuTrigger>
        <ComposerContextChip
          ref={triggerRef}
          aria-label={t("executionLocation")}
          data-ui-assistant-location-control
          data-ui-location-value={locationValue(location)}
          data-ui-location-options={["local", ...profiles.map((profile) => `server:${profile.profileId}`)].join(" ")}
          disabled={pending || disabled}
          busy={pending}
          label={label}
          icon={pending
            ? <LoaderCircle className="spin" size={14} aria-hidden="true" />
            : location.kind === "local"
              ? <Laptop size={14} aria-hidden="true" />
              : <Server size={14} aria-hidden="true" />}
        />
      </MenuTrigger>
      <MenuContent label={t("locationMenu")} side="top" align="start">
        <MenuLabel>{t("runsOn")}</MenuLabel>
        <MenuRadioGroup value={locationValue(location)} onValueChange={onSelect}>
          <MenuRadioItem value="local" title={t("thisComputer")} icon={<Laptop size={16}/>} data-ui-location="local" />
          {profiles.map((profile) => (
            <MenuRadioItem
              key={profile.profileId}
              value={`server:${profile.profileId}`}
              title={profile.name}
              icon={<Server size={16}/>}
              data-ui-location={`server:${profile.profileId}`}
            />
          ))}
        </MenuRadioGroup>
        {onManageServers === undefined ? null : (
          <>
            <MenuSeparator />
            <MenuItem
              icon={<Settings2 size={16} />}
              title={t("manageServers")}
              data-ui-action="manage-server-connections"
              onSelect={onManageServers}
            />
          </>
        )}
      </MenuContent>
    </Menu>
  );
}

function locationValue(location: DesktopAssistantLocation): string {
  return location.kind === "local" ? "local" : `server:${location.profileId}`;
}
