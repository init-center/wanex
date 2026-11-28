import composerStyles from "./styles.module.css";
import {
  Check,
  ChevronDown,
  ShieldAlert,
  ShieldEye,
  ShieldPencil,
} from "../icons/index.js";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type { WorkspacePermissionPreset, WorkspacePermissionsReadModel } from "@wanex/assistant";
import type { Snapshot } from "../../application/model.js";
import type { DispatchAction } from "../shared/action.js";
import { Popover } from "@base-ui/react/popover";
import { CSPProvider } from "@base-ui/react/csp-provider";
import { usePortalContainer } from "../primitives/portal.js";
import { ConfirmDialog } from "../primitives/confirm-dialog.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { WorkspaceFoldersPanel } from "./folders.js";

const ACCESS_ICONS = {
  read_only: ShieldEye,
  workspace_edit: ShieldPencil,
  full_access: ShieldAlert,
} as const;

export function PermissionSelector({
  snapshot,
  busy,
  dispatch,
  readOnly = false,
}: {
  readonly snapshot: Snapshot;
  readonly busy: boolean;
  readonly readOnly?: boolean;
  readonly dispatch: DispatchAction;
}): ReactNode {
  const permissions = snapshot.view.workspaceFolders.permissions;
  if (permissions === undefined) return null;
  // A confirmation must never survive a Host or conversation switch.
  return (
    <Selector
      key={`${permissions.hostId}:${snapshot.view.workspaceFolders.sessionId ?? snapshot.conversation.sessionId ?? "new"}:${readOnly}`}
      readOnly={readOnly}
      permissions={permissions}
      snapshot={snapshot}
      busy={busy}
      dispatch={dispatch}
    />
  );
}

function Selector({
  permissions,
  snapshot,
  busy,
  dispatch,
  readOnly,
}: {
  readonly permissions: WorkspacePermissionsReadModel;
  readonly readOnly: boolean;
  readonly snapshot: Snapshot;
  readonly busy: boolean;
  readonly dispatch: DispatchAction;
}): ReactNode {
  const { t } = useAppTranslation("permissions");
  const [confirmation, setConfirmation] = useState<{ readonly permissions: WorkspacePermissionsReadModel; readonly sessionId: string | undefined }>();
  const [acknowledged, setAcknowledged] = useState(false);
  const [confirmationFailed, setConfirmationFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const submitting = useRef(false);
  const permissionScope = useRef(0);
  const [open, setOpen] = useState(false);
  const container = usePortalContainer();
  const modes = useRef<HTMLDivElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const descriptionId = useId();
  function navigate(event: KeyboardEvent<HTMLDivElement>): void {
    const items = [
      ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
        '[role="menuitemradio"]:not(:disabled), [role="menuitem"]:not(:disabled)',
      ),
    ];
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    let next: number;
    switch (event.key) {
      case "ArrowDown":
        next = (current + 1) % items.length;
        break;
      case "ArrowUp":
        next = (current - 1 + items.length) % items.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = items.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    items[next]?.focus();
  }

  const sessionId = snapshot.view.workspaceFolders.sessionId ?? snapshot.conversation.sessionId;
  const folders = snapshot.view.workspaceFolders;
  useLayoutEffect(() => {
    permissionScope.current++;
    setConfirmation(undefined);
    setAcknowledged(false);
    setConfirmationFailed(false);
    setPending(false);
    submitting.current = false;
    setOpen(false);
    return () => { permissionScope.current++; };
  }, [sessionId, permissions.hostId, permissions.revision, readOnly]);

  async function configure(
    preset: WorkspacePermissionPreset,
    confirmed = false,
    source = permissions,
  ): Promise<void> {
    if (submitting.current || busy || readOnly) return;
    submitting.current = true; setPending(true);
    const scope = permissionScope.current;
    if (confirmed) setConfirmationFailed(false);
    let success = false;
    try { success = await dispatch({
      type: "configure-workspace-permissions",
      input: {
        ...(sessionId === undefined ? {} : { sessionId }),
        hostId: source.hostId,
        expectedRevision: source.revision,
        preset,
        ...(confirmed ? { confirmFullAccess: true } : {}),
      },
    }); } catch { /* Only a confirmed receipt can enable the new mode. */ }
    if (scope !== permissionScope.current) return;
    submitting.current = false; setPending(false);
    if (success) {
      setConfirmation(undefined);
      setAcknowledged(false);
    } else if (confirmed) setConfirmationFailed(true);
  }

  const effectivePreset = readOnly ? "read_only" : permissions.preset;
  const Icon = ACCESS_ICONS[effectivePreset];
  const descriptionKey =
    !readOnly && permissions.execution.commands.available
      ? "presetDescriptionsWithCommands"
      : "presetDescriptions";
  const description = (preset: WorkspacePermissionPreset): string => {
    if (
      !readOnly &&
      permissions.execution.commands.available &&
      preset === "read_only" &&
      permissions.preset === "read_only" &&
      permissions.execution.network?.commandAccess === "unrestricted"
    ) {
      return t("presetDescriptionsWithCommands.read_only_unrestricted_network");
    }
    return t(`${descriptionKey}.${preset}`);
  };
  return (
    <>
      <CSPProvider disableStyleElements>
        <Popover.Root
          open={open}
          onOpenChange={setOpen}
        >
          <Popover.Trigger
            className={composerStyles["model-picker"]}
            aria-label={t("mode", { name: t(`presets.${effectivePreset}`) })}
            disabled={busy || pending}
            data-ui-permission-selector={effectivePreset}
          >
            <Icon size={15} aria-hidden="true" />
            <span>{t(`presets.${effectivePreset}`)}</span>
            <ChevronDown size={13} aria-hidden="true" />
          </Popover.Trigger>
          <Popover.Portal container={container}>
            <Popover.Positioner
              side="top"
              align="start"
              sideOffset={8}
              collisionPadding={12}
              className={composerStyles["permission-positioner"]}
            >
              <Popover.Popup
                ref={popup}
                className={composerStyles["permission-popup"]}
                aria-label={t("title")}
                data-ui-permission-menu
                initialFocus={() =>
                  modes.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]') ?? false
                }
              >
                {readOnly ? (
                  <p className={composerStyles["permission-constraint"]}>
                    {t("assistantReadOnly")}
                  </p>
                ) : null}
                <div
                  ref={modes}
                  role="menu"
                  aria-label={t("title")}
                  className={composerStyles["permission-modes"]}
                  onKeyDown={navigate}
                >
                  {(["read_only", "workspace_edit", "full_access"] as const).map((preset) => {
                    const PresetIcon = ACCESS_ICONS[preset];
                    const selected = effectivePreset === preset;
                    const unavailable =
                      !permissions.allowedPresets.includes(preset) ||
                      (readOnly && preset !== "read_only");
                    return (
                      <div key={preset} data-ui-permission-mode={preset}>
                        <button
                          type="button"
                          role="menuitemradio"
                          tabIndex={selected ? 0 : -1}
                          aria-checked={selected}
                          disabled={busy || pending || unavailable}
                          aria-disabled={unavailable}
                          className={composerStyles["permission-mode"]}
                          aria-label={t(`presets.${preset}`)}
                          aria-describedby={`${descriptionId}-${preset}`}
                          onClick={() => {
                            setOpen(false);
                            if (preset === "full_access") {
                              setAcknowledged(false);
                              setConfirmationFailed(false);
                              setConfirmation({ permissions, sessionId });
                            } else if (!selected) void configure(preset);
                          }}
                        >
                          <PresetIcon size={16} aria-hidden="true" />
                          <span>
                            <span>{t(`presets.${preset}`)}</span>
                            <small id={`${descriptionId}-${preset}`}>{description(preset)}</small>
                          </span>
                          {selected ? <Check size={15} aria-hidden="true" /> : null}
                        </button>

                      </div>
                    );
                  })}
                </div>
                {folders.available && effectivePreset !== "full_access" ? <WorkspaceFoldersPanel snapshot={snapshot} busy={busy || pending} dispatch={dispatch}/> : null}
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      </CSPProvider>
      <ConfirmDialog
        open={confirmation !== undefined}
        title={t("confirmTitle")}
        description={t("confirmDescription")}
        confirmLabel={t("confirmEnable")}
        cancelLabel={t("confirmCancel")}
        tone="default"
        busy={busy || pending}
        qa="full-access"
        error={confirmationFailed ? t("confirmFailed") : undefined}
        acknowledgement={{
          label: t("confirmAcknowledge"),
          checked: acknowledged,
          onChange: setAcknowledged,
        }}
        onCancel={() => {
          setConfirmation(undefined);
          setAcknowledged(false);
          setConfirmationFailed(false);
        }}
        onConfirm={() => {
          if (confirmation !== undefined && acknowledged && !readOnly &&
            confirmation.sessionId === sessionId && confirmation.permissions.hostId === permissions.hostId &&
            confirmation.permissions.revision === permissions.revision)
            void configure("full_access", true, confirmation.permissions);
        }}
      />
    </>
  );
}
