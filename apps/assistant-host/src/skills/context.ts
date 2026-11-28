import { createHash } from "node:crypto";
import type { CoreStore } from "@wanex/storage";
import type { ResolveSessionTurnAgentContextRequest } from "@wanex/runtime/execution";
import type { AssistantSkillSelection } from "@wanex/assistant/skills";
import type { SkillLibrary } from "./library.js";
import type { SkillSnapshot } from "@wanex/runtime/context";
import { canonicalJson, type JsonValue, type SessionTurnAdmissionCondition, type SessionTurnExecutionBinding } from "@wanex/protocol";
const PREFIX = "assistant.skills.generation.";
const digest = (v: unknown) => createHash("sha256").update(canonicalJson(v)).digest("hex");
/** Only admission reads current preferences. Recovery/inheritance uses exact content-addressed evidence. */
export async function resolveSkillLibraryContext(storage: CoreStore, library: SkillLibrary | undefined, phase: ResolveSessionTurnAgentContextRequest["phase"], binding: SessionTurnExecutionBinding | undefined, selection?: AssistantSkillSelection, workspace?: { paths: readonly string[]; conditions: readonly SessionTurnAdmissionCondition[] }) {
  const bound = binding?.admissionConditions?.filter(c => c.key.startsWith(PREFIX));
  if (bound?.length) {
    if (bound.length !== 1) throw new Error("Ambiguous Skill generation");
    const reference = bound[0]!, entry = await storage.getConfigEntry(reference.key);
    if (!entry || entry.revision !== 1 || reference.expectedRevision !== 1 || reference.expectedValueDigest !== digest(entry.value) || reference.key !== PREFIX + digest(entry.value)) throw new Error("Admitted Skill generation is missing or corrupt");
    const value = entry.value as unknown as { snapshot: SkillSnapshot; selectedIds: readonly string[] | null };
    const indexCondition = phase === "inheritance" ? undefined : binding?.admissionConditions?.find(c => c.key === "assistant.skills.index");
    return { snapshot: value.snapshot, conditions: indexCondition ? [indexCondition, reference] : [reference], include: (source: import("@wanex/runtime/context").SkillSource) => (value.selectedIds === null || value.selectedIds.includes(source.id)) };
  }
  if (binding || !library || phase !== "admission") return undefined;
  const current = await library.admission(selection);
  const value = { snapshot: current.snapshot, selectedIds: selection?.mode === "selected" ? selection.ids : null };
  const key = PREFIX + digest(value);
  await storage.compareAndApplyConfigMutations({ conditions: [{ key, expectedRevision: null }], puts: [{ key, value: JSON.parse(JSON.stringify(value)) as JsonValue }], deletes: [] });
  const entry = await storage.getConfigEntry(key);
  if (!entry || entry.revision !== 1 || digest(entry.value) !== digest(value)) throw new Error("Skill generation could not be frozen");
  const reference: SessionTurnAdmissionCondition = { key, expectedRevision: 1, expectedValueDigest: digest(value) };
  return { ...current, conditions: [current.condition, reference, ...(workspace?.conditions ?? [])] };
}
