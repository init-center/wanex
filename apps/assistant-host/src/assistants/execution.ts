import type { CoreStore } from "@wanex/storage";
import type { SessionTurnExecutionBinding } from "@wanex/protocol";
import { assistantVersionEvidence } from "./store.js";

/** One version owner for ordinary conversations and group executions. */
export async function resolveAssistantExecution(
  storage: CoreStore,
  id: string,
  revision: number,
  binding?: SessionTurnExecutionBinding,
) {
  const evidence = await assistantVersionEvidence(storage, id, revision);
  if (binding !== undefined) {
    const references =
      binding.admissionConditions?.filter((condition) =>
        condition.key.startsWith("assistant.library.version."),
      ) ?? [];
    if (
      references.length !== 1 ||
      references[0]!.key !== evidence.condition.key ||
      references[0]!.expectedRevision !== evidence.condition.expectedRevision ||
      references[0]!.expectedValueDigest !== evidence.condition.expectedValueDigest
    )
      throw new Error("Assistant version evidence changed");
  }
  return evidence;
}
