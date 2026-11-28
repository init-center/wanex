import type { LanguagePreference } from "@wanex/assistant";
import type { Action, Snapshot } from "../../application/model.js";
import { captureReturnFocus } from "../shared/active-layer.js";

export const LAYERED_CONTROL =
  '[role="listbox"], [role="menu"], [role="dialog"], [role="alertdialog"]';

export function browserLanguages(): readonly string[] {
  return typeof navigator === "undefined" ? [] : [...navigator.languages];
}

export function languagePreference(snapshot: Snapshot | undefined): LanguagePreference | undefined {
  return snapshot?.status.ok
    ? snapshot.status.value?.state?.preferences?.language
    : snapshot?.settings.ok
      ? snapshot.settings.value?.renderer?.preferences?.language
      : undefined;
}

export function isTeamFailurePresented(snapshot: Snapshot, message: string | undefined): boolean {
  const selection = snapshot.view.selection;
  return (
    message !== undefined &&
    selection?.kind === "team" &&
    snapshot.team.state === "failed" &&
    snapshot.team.conversationId === selection.conversationId &&
    snapshot.team.message === message
  );
}

export function hasOpenSettingsLayer(root: ParentNode | null | undefined): boolean {
  // Portaled editors remain the Escape owner even when disabling their focused
  // submit button makes the browser briefly move focus to the document body.
  return (
    root?.querySelector(
      '[data-ui-settings-subdialog], [data-ui-editor-dialog], [role="alertdialog"]',
    ) != null
  );
}

export function isWorkflowActionType(type: Action["type"]): boolean {
  return (
    type === "start-side-query" ||
    type === "cancel-side-query" ||
    type === "dismiss-side-query" ||
    type === "start-plan-generation" ||
    type === "cancel-plan-generation" ||
    type === "dismiss-plan-generation" ||
    type === "revise-plan-proposal" ||
    type === "decide-plan-proposal" ||
    type === "execute-plan-proposal" ||
    type === "start-goal" ||
    type === "pause-goal" ||
    type === "resume-goal" ||
    type === "cancel-goal"
  );
}

export function inFlightActionKey(action: Action): string {
  if (action.type === "read-group-folders") return `${action.type}:${action.input.conversationId}`;
  if (action.type === "mutate-queued-message") return `${action.type}:${action.input.itemId}`;
  if (action.type === "remove-conversation-attachment") {
    return `${action.type}:${action.input.resourceId}`;
  }
  if (action.type === "update-preferences") {
    const keys = Object.keys(action.input.preferences).sort().join(",");
    return `${action.type}:${keys}`;
  }
  return action.type === "resolve-conversation-approval"
    ? `${action.type}:${action.input.approvalId}`
    : action.type;
}

export function createRequestId(): string {
  const randomUuid = globalThis.crypto?.randomUUID;
  if (randomUuid === undefined) {
    throw new Error("The browser client requires crypto.randomUUID");
  }
  return randomUuid.call(globalThis.crypto);
}

export function activeElement(): HTMLElement | null {
  return captureReturnFocus();
}
