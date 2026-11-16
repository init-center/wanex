import { createContext, useContext } from "react";
import type { Snapshot } from "../../application/model.js";

export const ReasoningVisibility = createContext(true);
export function useReasoningVisibility(): boolean { return useContext(ReasoningVisibility); }
export function rendererPreferences(snapshot: Snapshot | undefined) {
  return snapshot?.status.ok ? snapshot.status.value?.state.preferences
    : snapshot?.settings.ok ? snapshot.settings.value?.renderer.preferences : undefined;
}

/** Shift+Enter and IME always remain available for composing text. */
export function isSendKey(event: { key: string; shiftKey: boolean; altKey: boolean; metaKey: boolean; ctrlKey: boolean }, preference: "enter" | "mod-enter" = "enter"): boolean {
  if (event.key !== "Enter" || event.shiftKey || event.altKey) return false;
  return preference === "mod-enter" ? event.metaKey || event.ctrlKey : !event.metaKey && !event.ctrlKey;
}
