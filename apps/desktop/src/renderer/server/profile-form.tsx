import { Check, LoaderCircle, X } from "@wanex/assistant-ui/icons";
import { useState, type FormEvent, type ReactNode } from "react";
import { useDesktopTranslation } from "../i18n.js";
import type { DesktopServerProfile, SaveDesktopServerProfileInput } from "../../server/profile.js";

export function ServerProfileForm({
  profile,
  pending,
  onCancel,
  onSave,
}: {
  readonly profile: DesktopServerProfile | undefined;
  readonly pending: boolean;
  readonly onCancel: () => void;
  readonly onSave: (input: SaveDesktopServerProfileInput) => void;
}): ReactNode {
  const t = useDesktopTranslation();
  const [profileId, setProfileId] = useState(profile?.profileId ?? `server_${crypto.randomUUID()}`);
  const [name, setName] = useState(profile?.name ?? "");
  const [serverUrl, setServerUrl] = useState(profile?.serverUrl ?? "https://");
  const [credential, setCredential] = useState("");

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    onSave({
      profileId,
      name,
      serverUrl,
      ...(credential.length === 0 ? {} : { credential }),
    });
    setCredential("");
  }

  return (
    <form className="server-profile-form" data-ui-server-profile-form onSubmit={submit}>
      <label>
        <span>{t("name")}</span>
        <input
          data-ui-field
          data-ui-server-profile-field="name"
          autoFocus
          value={name}
          onChange={(event) => setName(event.target.value)}
          disabled={pending}
          required
        />
      </label>
      <label>
        <span>{t("serverUrl")}</span>
        <input
          data-ui-field
          data-ui-server-profile-field="server-url"
          value={serverUrl}
          onChange={(event) => setServerUrl(event.target.value)}
          disabled={pending}
          type="url"
          required
        />
      </label>
      <label>
        <span>{profile?.credentialConfigured ? t("newCredential") : t("bearerCredential")}</span>
        <input
          data-ui-field
          data-ui-server-profile-field="credential"
          value={credential}
          onChange={(event) => setCredential(event.target.value)}
          disabled={pending}
          type="password"
          autoComplete="off"
          required={!profile?.credentialConfigured}
        />
      </label>
      <details className="server-profile-advanced">
        <summary>{t("advanced")}</summary>
        <label>
          <span>{t("profileId")}</span>
          <input
            data-ui-field
            data-ui-server-profile-field="profile-id"
            value={profileId}
            onChange={(event) => setProfileId(event.target.value)}
            disabled={pending || profile !== undefined}
            required
          />
        </label>
      </details>
      <div className="review-actions">
        <button type="submit" disabled={pending}>
          {pending ? <LoaderCircle className="spin" size={14} /> : <Check size={14} />}
          {t("save")}
        </button>
        <button type="button" onClick={onCancel} disabled={pending}>
          <X size={14} /> {t("cancel")}
        </button>
      </div>
    </form>
  );
}
