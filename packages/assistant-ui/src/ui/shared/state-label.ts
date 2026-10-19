import type { ControlsTranslator } from "../../i18n/controls.js";

/** Maps canonical workflow states to short, user-facing labels. */
export function humanState(value: string, t?: ControlsTranslator): string {
  if (t !== undefined) {
    switch (value) {
      case "idle": case "missing": case "open": case "running": case "active":
      case "succeeded": case "completed": case "cancel_requested": case "recovery_required":
        return t(`state.${value}`);
    }
  }
  switch (value) {
    case "idle":
    case "missing": return "Not started";
    case "open": return "Ready for review";
    case "running": return "Working";
    case "active": return "In progress";
    case "succeeded":
    case "completed": return "Done";
    case "cancel_requested": return "Stopping";
    case "recovery_required": return "Needs review";
  }
  const words = value.replaceAll("_", " ").replaceAll("-", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
