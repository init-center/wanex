import { isAssistantLibrary, type AssistantProfile } from "@wanex/assistant/assistants";
import type { ActionResult } from "../../application/model.js";

/** Extracts the typed assistant profiles from a `list-assistants` action result. */
export function parseAssistantLibraryOutput(
  result: ActionResult | undefined,
): readonly AssistantProfile[] | undefined {
  if (
    !result?.ok ||
    result.output?.kind !== "web.assistant-library" ||
    !isAssistantLibrary(result.output.result)
  ) {
    return undefined;
  }
  return result.output.result.assistants;
}
