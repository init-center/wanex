import type { Controller } from "@wanex/assistant-ui";

/** Pin the English fixture's device fallback, including unconfigured remote profiles. */
export function desktopProofClientLanguages(clientLanguages: readonly string[], proofEnabled: boolean): readonly string[] {
  return proofEnabled ? ["en"] : [...clientLanguages];
}

/** Existing English journeys use an explicit preference in their isolated profile. */
export async function prepareDesktopProofLanguage(controller: Pick<Controller, "dispatchAction">, proofEnabled: boolean): Promise<void> {
  if (!proofEnabled) return;
  const result = await controller.dispatchAction({ type: "update-preferences", input: { preferences: { language: "en" } } });
  if (!result.ok) throw new Error("Desktop proof language preference was not accepted");
}
