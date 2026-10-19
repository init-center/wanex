import type { Action, ProviderRunGateViewModel } from "../../application/model.js";
import type { ControlsTranslator } from "../../i18n/controls.js";
import { controlsEn } from "../../i18n/controls.js";

export function providerRunGateMessage(gate: Pick<ProviderRunGateViewModel, "canRun" | "status">, t?: ControlsTranslator): string {
  const key = gate.canRun ? "ready" : gate.status === "missing_required_credential" ? "setupRequired"
    : gate.status === "missing_active_endpoint" ? "noActiveProvider" : "blocked";
  return t === undefined ? controlsEn.providerGate[key] : t(`providerGate.${key}`);
}

export type ComposerMode = "submit" | "queue";

export function actionType(mode: ComposerMode): Action["type"] {
  if (mode === "queue") return "queue-guided-follow-up";
  return "submit-conversation";
}

export function placeholder(mode: ComposerMode, t?: ControlsTranslator): string {
  if (t !== undefined) return t(mode === "queue" ? "nextInstruction" : "askAnything");
  if (mode === "queue") return "Add the next instruction...";
  return "Ask anything...";
}
