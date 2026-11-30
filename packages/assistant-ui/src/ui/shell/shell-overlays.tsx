import { Suspense, lazy, type ReactNode, type RefObject } from "react";
import type { AssistantProfile } from "@wanex/assistant/assistants";
import type {
  ForkSessionWorkspaceFoldersMode,
  WorkspaceFolderReadModel,
} from "@wanex/assistant";
import type { Snapshot } from "../../application/model.js";
import type { AppProps, Client } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { ForkConversationDialog } from "../conversation/fork-dialog.js";
import {
  GoalConfigDialog,
  type GoalConfigDraft,
} from "../conversation-actions/goal-form.js";
import { ShortcutsDialog } from "../navigation/shortcuts-dialog.js";
import { StatusToast } from "../primitives/toast.js";
import type { SettingsSectionId } from "../settings/page.js";
import type { DispatchAction, DispatchActionResult } from "../shared/action.js";
import { rendererPreferences } from "../shared/renderer-preferences.js";

const LazySettingsPage = lazy(() =>
  import("../settings/page.js").then((mod) => ({ default: mod.SettingsPage })),
);

export interface PendingForkState {
  readonly sessionId: string;
  readonly cursor?: string;
  readonly effectsPossible: boolean;
  readonly folders: readonly WorkspaceFolderReadModel[];
  readonly dispatchAction?: DispatchAction;
}

export interface ForkToastState {
  readonly sourceSessionId: string;
  readonly variant: "created" | "edited";
}

export function ShellOverlays({
  client,
  snapshot,
  dispatch,
  dispatchResult,
  sessionNavigation,
  connectionSettings,
  showSettings,
  settingsPageRef,
  settingsCloseRequest,
  settingsSelectionRequest,
  settingsSection,
  onSettingsSectionChange,
  snapshotError,
  snapshotRetrying,
  retrySnapshot,
  adoptArrivedSnapshot,
  onError,
  onCloseSettings,
  onSettingsKeyDown,
  onUseDraft,
  onOpenSession,
  onStartConversation,
  showShortcuts,
  onCloseShortcuts,
  goalConfigDialog,
  goalDraft,
  initialGoalObjective,
  goalBusy,
  goalConfigError,
  onSaveGoalOptions,
  onStartGoal,
  onCloseGoalConfig,
  pendingFork,
  forking,
  forkError,
  onConfirmFork,
  onCloseFork,
  exportToast,
  onDismissExportToast,
  forkToast,
  onDismissForkToast,
}: {
  readonly client: Client;
  readonly snapshot: Snapshot;
  readonly dispatch: DispatchAction;
  readonly dispatchResult: DispatchActionResult;
  readonly sessionNavigation?: AppProps["sessionNavigation"];
  readonly connectionSettings?: AppProps["connectionSettings"];
  readonly showSettings: boolean;
  readonly settingsPageRef: RefObject<HTMLElement | null>;
  readonly settingsCloseRequest: RefObject<(() => void) | undefined>;
  readonly settingsSelectionRequest?: {
    readonly id: number;
    readonly section: "models" | "connections";
    readonly focus?: "voice-input";
  };
  readonly settingsSection?: SettingsSectionId;
  readonly onSettingsSectionChange: (section: SettingsSectionId) => void;
  readonly snapshotError?: string;
  readonly snapshotRetrying: boolean;
  readonly retrySnapshot: () => void;
  readonly adoptArrivedSnapshot: (snapshot: Snapshot) => void;
  readonly onError: (message: string | undefined) => void;
  readonly onCloseSettings: () => void;
  readonly onSettingsKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void;
  readonly onUseDraft: (text: string) => void;
  readonly onOpenSession: (sessionId: string) => void;
  readonly onStartConversation: (profile: AssistantProfile) => void;
  readonly showShortcuts: boolean;
  readonly onCloseShortcuts: () => void;
  readonly goalConfigDialog?: "options" | "start";
  readonly goalDraft: GoalConfigDraft;
  readonly initialGoalObjective: string;
  readonly goalBusy: boolean;
  readonly goalConfigError?: string;
  readonly onSaveGoalOptions: (nextDraft: GoalConfigDraft) => void;
  readonly onStartGoal: (objective: string, nextDraft: GoalConfigDraft) => void;
  readonly onCloseGoalConfig: () => void;
  readonly pendingFork?: PendingForkState;
  readonly forking: boolean;
  readonly forkError?: string;
  readonly onConfirmFork: (mode: ForkSessionWorkspaceFoldersMode) => void;
  readonly onCloseFork: () => void;
  readonly exportToast?: "conversation" | "reply";
  readonly onDismissExportToast: () => void;
  readonly forkToast?: ForkToastState;
  readonly onDismissForkToast: () => void;
}): ReactNode {
  const { t: conversationT } = useAppTranslation("conversation");

  return (
    <>
      {showSettings ? (
        <Suspense fallback={null}>
          <LazySettingsPage
            pageRef={settingsPageRef}
            closeRequestRef={settingsCloseRequest}
            {...(sessionNavigation ? { sessionNavigation } : {})}
            connectionSettings={connectionSettings}
            {...(settingsSelectionRequest === undefined
              ? {}
              : { selectionRequest: settingsSelectionRequest })}
            client={client}
            snapshot={snapshot}
            dispatch={dispatch}
            dispatchResult={dispatchResult}
            refreshError={snapshotError}
            refreshing={snapshotRetrying}
            retryRefresh={retrySnapshot}
            selectedSection={settingsSection}
            onSectionChange={onSettingsSectionChange}
            onSnapshot={adoptArrivedSnapshot}
            onError={onError}
            onClose={onCloseSettings}
            onKeyDown={onSettingsKeyDown}
            onUseDraft={onUseDraft}
            onOpenSession={onOpenSession}
            onStartConversation={onStartConversation}
          />
        </Suspense>
      ) : null}
      {showShortcuts ? (
        <ShortcutsDialog
          sendKey={rendererPreferences(snapshot)?.sendKey ?? "enter"}
          onClose={onCloseShortcuts}
        />
      ) : null}
      {goalConfigDialog ? (
        <GoalConfigDialog
          mode={goalConfigDialog}
          initialObjective={initialGoalObjective}
          initialDraft={goalDraft}
          busy={goalBusy}
          {...(goalConfigError === undefined ? {} : { error: goalConfigError })}
          onSaveOptions={onSaveGoalOptions}
          onStartGoal={onStartGoal}
          onClose={onCloseGoalConfig}
        />
      ) : null}
      {pendingFork ? (
        <ForkConversationDialog
          folders={pendingFork.folders}
          effectsPossible={pendingFork.effectsPossible}
          busy={forking}
          {...(forkError === undefined ? {} : { error: forkError })}
          onConfirm={onConfirmFork}
          onClose={onCloseFork}
        />
      ) : null}
      {exportToast ? (
        <StatusToast
          message={conversationT(
            exportToast === "reply" ? "replyExported" : "conversationExported",
          )}
          onDismiss={onDismissExportToast}
          dataAttr="data-ui-export-status"
        />
      ) : forkToast ? (
        <StatusToast
          message={conversationT(
            forkToast.variant === "edited" ? "branchEditedToast" : "branchCreatedToast",
          )}
          action={{
            label: conversationT("branchBackToOriginal"),
            dataAttr: "data-ui-fork-back-to-source",
            onClick: () => {
              const target = forkToast.sourceSessionId;
              onDismissForkToast();
              void dispatch({ type: "select-session", sessionId: target });
            },
          }}
          onDismiss={onDismissForkToast}
          dataAttr="data-ui-fork-status"
        />
      ) : null}
    </>
  );
}
