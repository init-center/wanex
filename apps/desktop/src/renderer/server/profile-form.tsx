import { Disclosure, DisclosureTrigger, EditorDialog, SettingsConfirmation } from "@wanex/assistant-ui/client";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import { useDesktopTranslation } from "../i18n.js";
import type { DesktopServerProfile, SaveDesktopServerProfileInput } from "../../server/profile.js";

export function ServerProfileForm({
  profile, pending, isBusy, refreshRequired, error, onRefresh, refreshRef, returnFocus, onCancel, onSave,
}: {
  readonly profile: DesktopServerProfile | undefined;
  readonly pending: boolean;
  readonly isBusy: () => boolean;
  readonly refreshRequired: boolean;
  readonly error: string | undefined;
  readonly onRefresh: () => void;
  readonly refreshRef: RefObject<HTMLButtonElement | null>;
  readonly returnFocus: () => HTMLElement | null;
  readonly onCancel: () => void;
  readonly onSave: (input: SaveDesktopServerProfileInput, acknowledged: () => void) => void;
}): ReactNode {
  const t = useDesktopTranslation();
  const [initialId] = useState(profile?.profileId ?? `server_${crypto.randomUUID()}`);
  const [profileId, setProfileId] = useState(initialId);
  const [name, setName] = useState(profile?.name ?? "");
  const [serverUrl, setServerUrl] = useState(profile?.serverUrl ?? "https://");
  const [credential, setCredential] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [discard, setDiscard] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null), cancelRef = useRef<HTMLButtonElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const confirmationReturn = useRef<HTMLElement | null>(null);
  const live = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const dirty = !acknowledged && (profileId !== initialId || name !== (profile?.name ?? "") ||
    serverUrl !== (profile?.serverUrl ?? "https://") || credential !== "");
  const disabled = pending || refreshRequired;
  const ready = name.trim().length > 0 && URL.canParse(serverUrl.trim()) &&
    /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u.test(profileId) && (profile?.credentialConfigured || credential.length > 0);
  useLayoutEffect(() => {
    if (pending) formRef.current?.closest<HTMLElement>('[data-ui-editor-dialog]')?.focus({ preventScroll: true });
  }, [pending]);
  function close(): void {
    if (isBusy()) return;
    if (!dirty) { onCancel(); return; }
    confirmationReturn.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDiscard(true);
  }
  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (isBusy() || refreshRequired || discard || !ready) return;
    onSave({ profileId, name, serverUrl, ...(credential.length === 0 ? {} : { credential }) }, () => {
      // Retain a failed draft for explicit retry; forget the credential as soon
      // as its owning save is acknowledged, even if the following read fails.
      if (live.current) { setCredential(""); setAcknowledged(true); }
    });
  }
  return <EditorDialog title={t(profile ? "editServer" : "addServer")} closeLabel={t("close")} busy={pending}
    initialFocus={nameRef} returnFocus={returnFocus} onClose={close}>
    <form ref={formRef} className="server-profile-form" data-ui-server-profile-form onSubmit={submit}>
      <div className="server-profile-fields">
        <label><span>{t("name")}</span><input ref={nameRef} data-ui-field data-ui-server-profile-field="name"
          value={name} onChange={event => setName(event.target.value)} disabled={disabled} required /></label>
        <label><span>{t("serverUrl")}</span><input data-ui-field data-ui-server-profile-field="server-url"
          value={serverUrl} onChange={event => setServerUrl(event.target.value)} disabled={disabled} type="url" required /></label>
        <label><span>{profile?.credentialConfigured ? t("newCredential") : t("bearerCredential")}</span>
          <input data-ui-field data-ui-server-profile-field="credential" value={credential}
            onChange={event => setCredential(event.target.value)} disabled={disabled} type="password" autoComplete="off"
            required={!profile?.credentialConfigured && !acknowledged} /></label>
        <Disclosure className="server-profile-advanced"><DisclosureTrigger>{t("advanced")}</DisclosureTrigger>
          <label><span>{t("profileId")}</span><input data-ui-field data-ui-server-profile-field="profile-id"
            value={profileId} onChange={event => setProfileId(event.target.value)} disabled={disabled || profile !== undefined} required /></label>
        </Disclosure>
      </div>
      <footer className="server-profile-actions">
        {error ? <div className="connection-feedback" role="alert"><span>{error}</span>{refreshRequired ?
          <button ref={refreshRef} type="button" className="connection-button" disabled={pending} onClick={onRefresh}>{t("refreshConnections")}</button> : null}</div> : null}
        <button ref={cancelRef} type="button" className="connection-button" data-quiet disabled={pending} onClick={close}>{t("cancel")}</button>
        <button type="submit" className="connection-button" data-primary disabled={disabled || !ready}>{t("save")}</button>
      </footer>
    </form>
    {discard ? <SettingsConfirmation qa="connection-discard" title={t("discardConnectionTitle")} description={t("discardConnectionDescription")}
      confirmLabel={t("discardConnection")} cancelLabel={t("keepEditing")} busy={pending} isBusy={isBusy}
      returnFocus={confirmationReturn} fallbackFocus={cancelRef} onCancel={() => setDiscard(false)} onConfirm={() => { confirmationReturn.current = returnFocus(); onCancel(); }}/> : null}
  </EditorDialog>;
}
