import composerStyles from "./styles.module.css";
import {
  Check,
  ChevronDown,
  ChevronRight,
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
  const [confirmation, setConfirmation] = useState<WorkspacePermissionsReadModel>();
  const [acknowledged, setAcknowledged] = useState(false);
  const [open, setOpen] = useState(false);
  const [foldersOpen, setFoldersOpen] = useState(false);
  const container = usePortalContainer();
  const folderEntry = useRef<HTMLButtonElement>(null);
  const modes = useRef<HTMLDivElement>(null);
  const foldersPanel = useRef<HTMLDivElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const foldersId = useId();
  const descriptionId = useId();
  const focusPage = useRef(false);

  useLayoutEffect(() => {
    if (!focusPage.current) return;
    focusPage.current = false;
    const target = foldersOpen
      ? foldersPanel.current?.querySelector<HTMLButtonElement>("button")
      : folderEntry.current;
    target?.focus({ preventScroll: true });
  }, [foldersOpen]);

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

  function showFolders(): void {
    popup.current?.focus({ preventScroll: true });
    focusPage.current = true;
    setFoldersOpen(true);
  }

  function back(): void {
    // Move off the outgoing page before removing/hiding its focused control.
    popup.current?.focus({ preventScroll: true });
    focusPage.current = true;
    setFoldersOpen(false);
  }
  const sessionId = snapshot.view.workspaceFolders.sessionId ?? snapshot.conversation.sessionId;
  const folders = snapshot.view.workspaceFolders;

  async function configure(
    preset: WorkspacePermissionPreset,
    confirmed = false,
    source = permissions,
  ): Promise<void> {
    const success = await dispatch({
      type: "configure-workspace-permissions",
      input: {
        ...(sessionId === undefined ? {} : { sessionId }),
        hostId: source.hostId,
        expectedRevision: source.revision,
        preset,
        ...(confirmed ? { confirmFullAccess: true } : {}),
      },
    });
    if (success) {
      setConfirmation(undefined);
      setAcknowledged(false);
    }
  }

  const effectivePreset = readOnly ? "read_only" : permissions.preset;
  const Icon = ACCESS_ICONS[effectivePreset];
  const descriptionKey =
    !readOnly && permissions.execution.commands.available
      ? "presetDescriptionsWithCommands"
      : "presetDescriptions";
  const description = (preset: WorkspacePermissionPreset): string =>
    t(`${descriptionKey}.${preset}`);
  return (
    <>
      <CSPProvider disableStyleElements>
        <Popover.Root
          open={open}
          onOpenChange={(value, details) => {
            if (!value && details.reason === "escape-key" && foldersOpen) {
              details.cancel();
              back();
              return;
            }
            setOpen(value);
            if (!value) {
              focusPage.current = false;
              setFoldersOpen(false);
            }
          }}
        >
          <Popover.Trigger
            className={composerStyles["model-picker"]}
            aria-label={t("mode", { name: t(`presets.${effectivePreset}`) })}
            disabled={busy}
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
                data-ui-folders-open={foldersOpen ? "true" : "false"}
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
                          disabled={busy || unavailable}
                          aria-disabled={unavailable}
                          className={composerStyles["permission-mode"]}
                          aria-label={t(`presets.${preset}`)}
                          aria-describedby={`${descriptionId}-${preset}`}
                          onClick={() => {
                            setOpen(false);
                            setFoldersOpen(false);
                            if (preset === "full_access") {
                              setAcknowledged(false);
                              setConfirmation(permissions);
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
                        {(preset !== "workspace_edit" && !readOnly) ||
                        !selected ||
                        !folders.available ? null : (
                          <FolderEntry
                            refCallback={(node) => {
                              folderEntry.current = node;
                            }}
                            count={folders.folders.length}
                            open={foldersOpen}
                            panelId={foldersId}
                            disabled={busy}
                            onOpen={showFolders}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
                {!foldersOpen ? null : (
                  <div ref={foldersPanel} id={foldersId}>
                    <WorkspaceFoldersPanel
                      snapshot={snapshot}
                      busy={busy}
                      dispatch={dispatch}
                      onBack={back}
                    />
                  </div>
                )}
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
        closeLabel={t("close")}
        showClose
        busy={busy}
        qa="full-access"
        acknowledgement={{
          label: t("confirmAcknowledge"),
          checked: acknowledged,
          onChange: setAcknowledged,
        }}
        onCancel={() => {
          setConfirmation(undefined);
          setAcknowledged(false);
        }}
        onConfirm={() => {
          if (confirmation !== undefined && acknowledged)
            void configure("full_access", true, confirmation);
        }}
      />
    </>
  );
}

function FolderEntry({
  count,
  open,
  panelId,
  disabled,
  onOpen,
  refCallback,
}: {
  readonly count: number;
  readonly open: boolean;
  readonly disabled: boolean;
  readonly panelId: string;
  readonly onOpen: () => void;
  readonly refCallback: (node: HTMLButtonElement | null) => void;
}): ReactNode {
  const { t } = useAppTranslation("controls");
  return (
    <button
      ref={refCallback}
      type="button"
      role="menuitem"
      tabIndex={-1}
      className={composerStyles["permission-folder-subtrigger"]}
      disabled={disabled}
      aria-expanded={open}
      aria-controls={open ? panelId : undefined}
      data-ui-action="manage-workspace-folders"
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === "ArrowRight") {
          event.preventDefault();
          onOpen();
        }
      }}
    >
      <span>{t("manageFolders")}</span>
      <span aria-hidden="true">·</span>
      <span>{count}</span>
      <ChevronRight size={13} aria-hidden="true" />
    </button>
  );
}
