import { Code2, FolderOpen, History, ListChecks, Target } from "../icons/index.js";
import type { Snapshot } from "../../application/model.js";
import type { TFunction } from "i18next";
import { createAppI18n } from "../../i18n/instance.js";

export type EmptyStateSuggestion = {
  readonly label: string;
  readonly description: string;
  readonly icon: typeof Code2;
} & (
  | { readonly kind: "explain" | "plan" | "goal"; readonly prompt: string }
  | { readonly kind: "regrant"; readonly recentRef: string }
  | { readonly kind: "grant" }
);

export function emptyStateSuggestions(snapshot: Snapshot, t: TFunction<"conversation"> = createAppI18n("en").getFixedT("en", "conversation")): readonly EmptyStateSuggestion[] {
  const folders = snapshot.view.workspaceFolders;
  const canRun = snapshot.view.providerRunGate.canRun;
  const cards: EmptyStateSuggestion[] = [];
  const current = folders.folders[0];
  const recent = folders.recent[0];
  if (folders.available) {
    if (current) {
      if (canRun) cards.push({ kind: "explain", label: t("explainFolder", { name: current.name }), description: t("explainDescription"),
        icon: Code2, prompt: t("explainPrompt", { path: current.displayPath }) });
    } else if (recent) {
      cards.push({ kind: "regrant", label: t("continueFolder", { name: recent.name }), description: t("continueDescription"), icon: History, recentRef: recent.recentRef });
    } else if (folders.canPick) {
      cards.push({ kind: "grant", label: t("workFolder"), description: t("folderDescription"), icon: FolderOpen });
    }
  }
  if (canRun) {
    cards.push({ kind: "plan", label: t("draftPlan"), description: t("planDescription"), icon: ListChecks, prompt: t("planPrompt") });
    if (!["active", "paused", "blocked", "cancel_requested"].includes(snapshot.goal.state))
      cards.push({ kind: "goal", label: t("setGoal"), description: t("goalDescription"), icon: Target, prompt: t("goalPrompt") });
  }
  return cards;
}
