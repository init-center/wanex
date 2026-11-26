import {
  AlertTriangle,
  Pencil,
  Ellipsis,
  Laptop,
  Server,
  Plus,
  Trash2,
} from "@wanex/assistant-ui/icons";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Menu, MenuContent, MenuItem, MenuTrigger, SettingsConfirmation, SettingsHeading, useListLayoutMotion } from "@wanex/assistant-ui/client";
import type { DesktopServerProfile } from "../../server/profile.js";
import type { DesktopMobileAccessRendererBridge } from "../../mobile/bridge.js";
import type { ServerProfileClient } from "./client.js";
import { MobileAccessSection } from "./mobile-access.js";
import { ServerProfileForm } from "./profile-form.js";
import { desktopDisplayError, useDesktopTranslation, type DesktopDisplayError } from "../i18n.js";

interface SectionLifetime {
  active: boolean;
  pending: boolean;
  refresh: { preferredId: string | undefined } | undefined;
}

export function ConnectionsSection({
  client,
  mobileAccessClient,
  profiles,
  loading,
  loadError,
  onProfilesChanged,
  onPendingChange,
}: {
  readonly client: ServerProfileClient;
  readonly mobileAccessClient?: DesktopMobileAccessRendererBridge;
  readonly profiles: readonly DesktopServerProfile[];
  readonly loading: boolean;
  readonly loadError: string | undefined;
  readonly onProfilesChanged: (profiles: readonly DesktopServerProfile[]) => void;
  readonly onPendingChange?: (pending: boolean) => void;
}): ReactNode {
  const t = useDesktopTranslation();
  const listMotion = useListLayoutMotion("connections");
  const [selectedId, setSelectedId] = useState(profiles[0]?.profileId);
  const [editing, setEditing] = useState<DesktopServerProfile | "new">();
  const [removePending, setRemovePending] = useState(false);
  const [pending, setPending] = useState(false);
  const [refreshRequired, setRefreshRequired] = useState(false);
  const [error, setError] = useState<DesktopDisplayError & { readonly refreshFailed: boolean }>();
  const sectionRef = useRef<HTMLElement | null>(null);
  const addRef = useRef<HTMLButtonElement | null>(null);
  const profileTriggers = useRef(new Map<string, HTMLButtonElement>());
  const removeTriggerRef = useRef<HTMLButtonElement | null>(null);
  const removeConfirmRef = useRef<HTMLButtonElement | null>(null);
  const refreshRef = useRef<HTMLButtonElement | null>(null);
  const focusAfterRender = useRef<(() => HTMLElement | null) | undefined>(undefined);
  const owner = useRef<SectionLifetime>({ active: false, pending: false, refresh: undefined });
  const selected = profiles.find((profile) => profile.profileId === selectedId);

  useEffect(() => {
    if (selectedId !== undefined && profiles.some(({ profileId }) => profileId === selectedId)) {
      return;
    }
    setSelectedId(profiles[0]?.profileId);
  }, [profiles, selectedId]);

  useLayoutEffect(() => {
    const current: SectionLifetime = { active: true, pending: false, refresh: undefined };
    owner.current = current;
    setPending(false);
    setRefreshRequired(false);
    setEditing(undefined);
    setRemovePending(false);
    setError(undefined);
    focusAfterRender.current = undefined;
    return () => { current.active = false; onPendingChange?.(false); };
  }, [client, onPendingChange]);

  useLayoutEffect(() => {
    if (pending) return;
    const target = focusAfterRender.current;
    focusAfterRender.current = undefined;
    target?.()?.focus();
  }, [pending, editing, removePending]);

  function cancelSection(): void {
    if (owner.current.pending) return;
    const target = editing === "new" ? undefined : selectedId;
    focusAfterRender.current = () => refreshRequired ? refreshRef.current : target === undefined ? addRef.current : profileTriggers.current.get(target) ?? addRef.current;
    setEditing(undefined);
    setRemovePending(false);
    if (!refreshRequired) setError(undefined);
  }

  async function run(action?: () => Promise<string | undefined>, acknowledged?: () => void): Promise<void> {
    const current = owner.current;
    if (!current.active || current.pending || (action !== undefined && current.refresh !== undefined)) return;
    current.pending = true;
    onPendingChange?.(true);
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusOwner = editing === undefined ? sectionRef.current : previousFocus?.closest<HTMLElement>('[data-ui-editor-dialog]');
    if (!removePending) focusOwner?.focus();
    setPending(true);
    setError(undefined);
    let completed = false;
    try {
      if (action !== undefined) {
        const preferredId = await action();
        if (!current.active) return;
        current.refresh = { preferredId };
        acknowledged?.();
      }
      if (!current.active) return;
      const next = await client.listProfiles();
      if (!current.active) return;
      completed = true;
      const preferredId = current.refresh?.preferredId;
      current.refresh = undefined;
      setRefreshRequired(false);
      onProfilesChanged(next);
      setSelectedId(next.find(({ profileId }) => profileId === preferredId)?.profileId ?? next[0]?.profileId);
      setEditing(undefined);
      if (editing !== undefined) focusAfterRender.current = () => profileTriggers.current.get(preferredId ?? "") ?? addRef.current;
      // A removed row is no longer a valid focus return target, even if the
      // parent publishes its refreshed list in a later render.
      if (removePending) removeTriggerRef.current = null;
      setRemovePending(false);
    } catch (reason) {
      if (current.active) {
        setRefreshRequired(current.refresh !== undefined);
        setError({ ...desktopDisplayError(reason, "connectionUpdateFailed"), refreshFailed: current.refresh !== undefined });
      }
    } finally {
      current.pending = false;
      if (current.active) {
        onPendingChange?.(false);
        if (!(editing !== undefined && completed) && (removePending || editing !== undefined || document.activeElement === focusOwner)) {
          focusAfterRender.current = () => current.refresh !== undefined ? refreshRef.current
            : previousFocus?.isConnected && !previousFocus.matches(":disabled") ? previousFocus : addRef.current;
        }
        setPending(false);
      }
    }
  }

  return (
    <section
      ref={sectionRef} className="connections-section" data-ui-connections-section
      tabIndex={-1} aria-busy={pending}
      onKeyDown={event => {
        if (event.key !== "Escape") return;
        if (owner.current.pending || editing !== undefined || removePending) {
          event.preventDefault(); event.stopPropagation();
          if (!owner.current.pending) cancelSection();
        }
      }}
    >
        <SettingsHeading title={t("connections")} description={t("connectionsDescription")}>
          <button
            ref={addRef}
            type="button"
            className="connection-button connection-add" data-primary
            data-ui-server-profile-action="add"
            disabled={pending || refreshRequired}
            onClick={() => {
              if (owner.current.pending || owner.current.refresh !== undefined) return;
              setEditing("new");
              setRemovePending(false);
              setError(undefined);
            }}
          >
            <Plus size={16} /> {t("addServer")}
          </button>
        </SettingsHeading>
        {editing !== undefined || (loadError === undefined && (error === undefined || removePending)) ? null : (
          <div className="review-error" role="alert">
            <AlertTriangle size={15} />
            <span>{error === undefined ? loadError : error.refreshFailed
              ? t("connectionRefreshFailed", { message: error.detail ?? t(error.key) })
              : error.detail ?? t(error.key)}</span>
            {!refreshRequired ? null : <button ref={refreshRef} type="button" className="connection-button" disabled={pending} onClick={() => void run()}>{t("refreshConnections")}</button>}
          </div>
        )}
        {editing === undefined ? null : (
          <ServerProfileForm
            key={editing === "new" ? "new" : editing.profileId}
            profile={editing === "new" ? undefined : editing}
            pending={pending}
            isBusy={() => owner.current.pending}
            refreshRequired={refreshRequired}
            error={error === undefined ? undefined : error.refreshFailed
              ? t("connectionRefreshFailed", { message: error.detail ?? t(error.key) }) : error.detail ?? t(error.key)}
            onRefresh={() => void run()}
            refreshRef={refreshRef}
            returnFocus={() => (editing === "new" ? addRef.current : profileTriggers.current.get(editing.profileId)) ?? addRef.current}
            onCancel={cancelSection}
            onSave={(input, acknowledged) => void run(async () => {
              const saved = await client.saveProfile(input);
              return saved.profileId;
            }, acknowledged)}
          />
        )}
          <ul ref={listMotion} className="connections-list">
            <li className="server-profile-item" data-ui-list-item="local" data-ui-local-connection>
              <span className="connection-mark"><Laptop size={18} /></span>
              <span className="server-profile-copy"><span>{t("thisComputer")}</span><small>{t("localDescription")}</small></span>
            </li>
            {profiles.map((profile) => (
              <li className="server-profile-item" key={profile.profileId} data-ui-list-item={profile.profileId} data-ui-server-profile={profile.profileId}>
                <span className="connection-mark"><Server size={18} /></span>
                <span className="server-profile-copy"><span>{profile.name}</span><small>{profile.serverUrl}</small></span>
                <Menu>
                  <MenuTrigger disabled={pending || refreshRequired}>
                    <button type="button" className="connection-more" aria-label={t("serverActions", { name: profile.name })}
                      data-ui-server-profile-action="more"
                      ref={node => { if (node) profileTriggers.current.set(profile.profileId, node); else profileTriggers.current.delete(profile.profileId); }}>
                      <Ellipsis size={18} />
                    </button>
                  </MenuTrigger>
                  <MenuContent label={t("serverActions", { name: profile.name })} side="bottom" align="end"
                    finalFocus={() => editing === undefined && !removePending}>
                    <MenuItem title={t("edit")} icon={<Pencil size={14} />} data-ui-server-profile-action="edit"
                      onSelect={() => {
                        if (owner.current.pending || owner.current.refresh !== undefined) return;
                        setSelectedId(profile.profileId);
                        setEditing(profile);
                        setRemovePending(false);
                        setError(undefined);
                      }}/>
                    <MenuItem title={t("remove")} icon={<Trash2 size={14} />} tone="danger" data-ui-server-profile-action="remove"
                      onSelect={() => {
                        if (owner.current.pending || owner.current.refresh !== undefined) return;
                        setSelectedId(profile.profileId);
                        removeTriggerRef.current = profileTriggers.current.get(profile.profileId) ?? null;
                        setRemovePending(true);
                        setError(undefined);
                      }}/>
                  </MenuContent>
                </Menu>
              </li>
            ))}
          </ul>
          {loading ? <p className="muted-copy" role="status">{t("loadingConnections")}</p> : null}
          {mobileAccessClient === undefined ? null : (
            <MobileAccessSection client={mobileAccessClient} />
          )}
          {!removePending || selected === undefined ? null : <SettingsConfirmation
            qa="connection-remove" title={t("removeServerConfirmation", { name: selected.name })}
            description={t("removeServerDescription")} confirmLabel={t("removeServer")} cancelLabel={t("cancel")}
            busy={pending} isBusy={() => owner.current.pending} confirmDisabled={refreshRequired}
            returnFocus={removeTriggerRef} fallbackFocus={addRef} confirmRef={removeConfirmRef}
            settledFocus={refreshRequired ? refreshRef : removeConfirmRef}
            error={error === undefined ? undefined : <>
              <span>{error.refreshFailed ? t("connectionRefreshFailed", { message: error.detail ?? t(error.key) }) : error.detail ?? t(error.key)}</span>
              {!refreshRequired ? null : <button ref={refreshRef} type="button" className="connection-button connection-refresh" disabled={pending}
                onClick={() => void run()}>{t("refreshConnections")}</button>}
            </>}
            onCancel={cancelSection}
            onConfirm={() => void run(async () => { await client.removeProfile(selected.profileId); return undefined; })}
          /> }
    </section>
  );
}
