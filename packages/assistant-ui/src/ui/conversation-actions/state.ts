import type { TFunction } from "i18next";
import { workflowsEn } from "../../i18n/workflows.js";

export function workflowState(value: string, t: TFunction<"workflows">): string {
  return Object.hasOwn(workflowsEn.states, value)
    ? t(`states.${value as keyof typeof workflowsEn.states}`)
    : value;
}
