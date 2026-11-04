import { createHash } from "node:crypto";
import type { CoreStore } from "@wanex/storage";
import type { ResolveSessionTurnAgentContextRequest } from "@wanex/runtime/execution";
import type { AssistantSkillSelection } from "@wanex/assistant/skills";
import type { SkillLibrary } from "./library.js";
import type { SkillSnapshot } from "@wanex/runtime/context";
import type { JsonValue, SessionTurnAdmissionCondition } from "@wanex/protocol";
const PREFIX = "assistant.skills.generation.";
const canonical = (v: unknown): string => Array.isArray(v) ? `[${v.map(canonical).join(",")}]` : v !== null && typeof v === "object" ? `{${Object.entries(v).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, item]) => `${JSON.stringify(k)}:${canonical(item)}`).join(",")}}` : JSON.stringify(v);
const digest = (v: unknown) => createHash("sha256").update(canonical(v)).digest("hex");
/** Only admission reads current preferences. Recovery/inheritance uses exact content-addressed evidence. */
export async function resolveSkillLibraryContext(storage: CoreStore, library: SkillLibrary | undefined, request: ResolveSessionTurnAgentContextRequest, selection?: AssistantSkillSelection, projectId?: string, workspace?: { paths: readonly string[]; conditions: readonly SessionTurnAdmissionCondition[] }) {
  const binding = request.phase === "admission" ? (await storage.getSessionTurn(request.turnId))?.executionBinding : request.executionBinding;
  const bound = binding?.admissionConditions?.filter(c => c.key.startsWith(PREFIX));
  if (bound?.length) {
    if (bound.length !== 1) throw new Error("Ambiguous Skill generation");
    const reference = bound[0]!, entry = await storage.getConfigEntry(reference.key);
    if (!entry || entry.revision !== 1 || reference.expectedRevision !== 1 || reference.expectedValueDigest !== digest(entry.value) || reference.key !== PREFIX + digest(entry.value)) throw new Error("Admitted Skill generation is missing or corrupt");
    const value = entry.value as unknown as { snapshot: SkillSnapshot; selectedIds: readonly string[] | null };
    return { snapshot: value.snapshot, conditions: [reference], include: (source: import("@wanex/runtime/context").SkillSource) => (value.selectedIds === null || value.selectedIds.includes(source.id)) };
  }
  if (binding || !library || request.phase !== "admission") return undefined;
  const current = await library.admission(selection, projectId, workspace?.paths);
  const value = { snapshot: current.snapshot, selectedIds: selection?.mode === "selected" ? selection.ids : null };
  const key = PREFIX + digest(value);
  await storage.compareAndApplyConfigMutations({ conditions: [{ key, expectedRevision: null }], puts: [{ key, value: JSON.parse(JSON.stringify(value)) as JsonValue }], deletes: [] });
  const entry = await storage.getConfigEntry(key);
  if (!entry || entry.revision !== 1 || digest(entry.value) !== digest(value)) throw new Error("Skill generation could not be frozen");
  const reference: SessionTurnAdmissionCondition = { key, expectedRevision: 1, expectedValueDigest: digest(value) };
  return { ...current, conditions: [current.condition, reference, ...(workspace?.conditions ?? [])] };
}
