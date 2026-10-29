import { Code2, FileText, FolderOpen, History, ListChecks } from "../icons/index.js";
import type { ComponentType } from "react";
import type { Snapshot } from "../../application/model.js";
import type { TFunction } from "i18next";
import { createAppI18n } from "../../i18n/instance.js";

type SuggestionIcon = ComponentType<{ readonly size?: number; readonly "aria-hidden"?: boolean | "true" | "false" }>;

export type EmptyStateSuggestion =
  | { readonly key: string; readonly label: string; readonly icon: SuggestionIcon; readonly kind: "prompt"; readonly prompt: string }
  | { readonly key: string; readonly label: string; readonly icon: SuggestionIcon; readonly kind: "regrant"; readonly recentRef: string }
  | { readonly key: string; readonly label: string; readonly icon: SuggestionIcon; readonly kind: "grant" };

/** At most three suggestions, chosen from the folders and abilities that exist right now. */
export function emptyStateSuggestions(snapshot: Snapshot, t: TFunction<"conversation"> = createAppI18n("en").getFixedT("en", "conversation")): readonly EmptyStateSuggestion[] {
  const folders = snapshot.view.workspaceFolders;
  const starters: EmptyStateSuggestion[] = [];
  if (!folders.available) {
    starters.push({ key: "explain", label: t("explainCodebase"), icon: Code2, kind: "prompt", prompt: t("explainPrompt") });
  } else if (folders.folders.length > 0) {
    starters.push({ key: "explain", label: t("explainFolder", { name: folders.folders[0]!.name }), icon: Code2, kind: "prompt", prompt: t("explainPrompt") });
  } else if (folders.recent.length > 0) {
    const recent = folders.recent[0]!;
    starters.push({ key: "continue", label: t("continueFolder", { name: recent.name }), icon: History, kind: "regrant", recentRef: recent.recentRef });
  } else if (folders.canPick) {
    starters.push({ key: "open", label: t("workFolder"), icon: FolderOpen, kind: "grant" });
  }
  starters.push({ key: "plan", label: t("draftPlan"), icon: ListChecks, kind: "prompt", prompt: t("planPrompt") });
  if (snapshot.view.conversationAttachmentCanUpload) {
    starters.push({ key: "summarize", label: t("summarizeDocument"), icon: FileText, kind: "prompt", prompt: t("summarizePrompt") });
  }
  return starters.slice(0, 3);
}
