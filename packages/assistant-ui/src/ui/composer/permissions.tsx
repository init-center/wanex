import { ChevronDown, ShieldAlert, ShieldCheck, SquarePen } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { WorkspacePermissionPreset, WorkspacePermissionsReadModel } from "@wanex/assistant";
import type { Snapshot } from "../../application/model.js";
import type { DispatchAction } from "../shared/action.js";
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../primitives/menu.js";
import { ConfirmDialog } from "../primitives/confirm-dialog.js";
import { classes } from "../classes.js";
import { useAppTranslation } from "../../i18n/provider.js";

const ACCESS_ICONS = {
  read_only: ShieldCheck,
  workspace_edit: SquarePen,
  full_access: ShieldAlert,
} as const;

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
  const [acknowledged, setAcknowledged] = useState(false);
  const sessionId = snapshot.view.workspaceFolders.sessionId ?? snapshot.conversation.sessionId;
  async function configure(preset: WorkspacePermissionPreset, confirmed = false, source = permissions): Promise<void> {
    const success = await dispatch({ type: "configure-workspace-permissions", input: {
      ...(sessionId === undefined ? {} : { sessionId }), hostId: source.hostId, expectedRevision: source.revision,
      preset, ...(confirmed ? { confirmFullAccess: true } : {}),
    } });
    if (success) {
      setConfirmation(undefined);
      setAcknowledged(false);
    }
  }
  const Icon = ACCESS_ICONS[permissions.preset];
  const descriptionKey = permissions.execution.commands.available ? "presetDescriptionsWithCommands" : "presetDescriptions";
  const description = (preset: WorkspacePermissionPreset): string => t(`${descriptionKey}.${preset}`);
  return <>
    <Menu>
      <MenuTrigger asChild>
        <button type="button" className={classes("model-picker")} aria-label={t("mode", { name: t(`presets.${permissions.preset}`) })} title={description(permissions.preset)} disabled={busy} data-ui-permission-selector={permissions.preset}>
          <Icon size={15} aria-hidden="true" /><span>{t(`presets.${permissions.preset}`)}</span><ChevronDown size={13} aria-hidden="true" />
        </button>
      </MenuTrigger>
      <MenuContent label={t("title")} align="start" data-ui-permission-menu>
        <MenuRadioGroup value={permissions.preset} onValueChange={(value) => {
          const preset = value as WorkspacePermissionPreset;
          if (preset === "full_access") {
            setAcknowledged(false);
            setConfirmation(permissions);
          }
          else void configure(preset);
        }}>
          {(["read_only", "workspace_edit", "full_access"] as const).map((preset) => {
            const PresetIcon = ACCESS_ICONS[preset];
            return <MenuRadioItem key={preset} value={preset} icon={<PresetIcon size={16} />} title={t(`presets.${preset}`)} hint={description(preset)} disabled={!permissions.allowedPresets.includes(preset)} />;
          })}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
    <ConfirmDialog
      open={confirmation !== undefined}
      title={t("confirmTitle")}
      description={t("confirmDescription")}
      confirmLabel={t("confirmEnable")}
      cancelLabel={t("confirmCancel")}
      closeLabel={t("close")}
      showClose
      busy={busy}
      qa="full-access"
      acknowledgement={{ label: t("confirmAcknowledge"), checked: acknowledged, onChange: setAcknowledged }}
      onCancel={() => { setConfirmation(undefined); setAcknowledged(false); }}
      onConfirm={() => { if (confirmation !== undefined && acknowledged) void configure("full_access", true, confirmation); }}
    />
  </>;
}
