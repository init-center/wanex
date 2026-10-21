import { ChevronDown, Shield, ShieldAlert, ShieldCheck } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { WorkspacePermissionPreset, WorkspacePermissionsReadModel } from "@wanex/assistant";
import type { Snapshot } from "../../application/model.js";
import type { DispatchAction } from "../shared/action.js";
import { Menu, MenuContent, MenuLabel, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../primitives/menu.js";
import { ConfirmDialog } from "../primitives/confirm-dialog.js";
import { classes } from "../classes.js";
import { useAppTranslation } from "../../i18n/provider.js";

export function PermissionSelector({ snapshot, busy, dispatch }: {
  readonly snapshot: Snapshot;
  readonly busy: boolean;
  readonly dispatch: DispatchAction;
}): ReactNode {
  const permissions = snapshot.view.workspaceFolders.permissions;
  if (permissions === undefined) return null;
  // A confirmation must never survive a Host or conversation switch.
  return <Selector key={`${permissions.hostId}:${snapshot.view.workspaceFolders.sessionId ?? snapshot.conversation.sessionId ?? "new"}`} permissions={permissions} snapshot={snapshot} busy={busy} dispatch={dispatch} />;
}

function Selector({ permissions, snapshot, busy, dispatch }: {
  readonly permissions: WorkspacePermissionsReadModel;
  readonly snapshot: Snapshot;
  readonly busy: boolean;
  readonly dispatch: DispatchAction;
}): ReactNode {
  const { t } = useAppTranslation("permissions");
  const [confirmation, setConfirmation] = useState<WorkspacePermissionsReadModel>();
  const sessionId = snapshot.view.workspaceFolders.sessionId ?? snapshot.conversation.sessionId;
  async function configure(preset: WorkspacePermissionPreset, confirmed = false, source = permissions): Promise<void> {
    const success = await dispatch({ type: "configure-workspace-permissions", input: {
      ...(sessionId === undefined ? {} : { sessionId }), hostId: source.hostId, expectedRevision: source.revision,
      preset, ...(confirmed ? { confirmFullAccess: true } : {}),
    } });
    if (success) setConfirmation(undefined);
  }
  const Icon = permissions.preset === "full_access" ? ShieldAlert : permissions.preset === "read_only" ? Shield : ShieldCheck;
  return <>
    <Menu>
      <MenuTrigger asChild>
        <button type="button" className={classes("model-picker")} aria-label={t("title")} title={t("hostTitle", { host: permissions.hostId })} disabled={busy} data-ui-permission-selector={permissions.preset}>
          <Icon size={15} aria-hidden="true" /><span>{t(`presets.${permissions.preset}`)}</span><ChevronDown size={13} aria-hidden="true" />
        </button>
      </MenuTrigger>
      <MenuContent label={t("title")} align="start">
        <MenuLabel>{t("fileAccess")}</MenuLabel>
        <MenuRadioGroup value={permissions.preset} onValueChange={(value) => {
          const preset = value as WorkspacePermissionPreset;
          if (preset === "full_access") setConfirmation(permissions);
          else void configure(preset);
        }}>
          {(["read_only", "workspace_edit", "full_access"] as const).map((preset) => <MenuRadioItem key={preset} value={preset} title={t(`presets.${preset}`)} description={t(`presetDescriptions.${preset}`)} tone={preset === "full_access" ? "danger" : "default"} disabled={!permissions.allowedPresets.includes(preset)} />)}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
    <ConfirmDialog open={confirmation !== undefined} title={t("confirmTitle")} description={t("confirmDescription", { host: permissions.hostId })} confirmLabel={t("confirm")} busy={busy} qa="full-access" onCancel={() => setConfirmation(undefined)} onConfirm={() => { if (confirmation !== undefined) void configure("full_access", true, confirmation); }} />
  </>;
}
