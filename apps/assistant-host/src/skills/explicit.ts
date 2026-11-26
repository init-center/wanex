import { activateSkill, formatSkillActivationResult, type SkillActivationOptions, type SkillSource } from "@wanex/runtime/context";
import { parseComposerSkill } from "@wanex/assistant/skills";

/** The caller supplies the admitted catalog and, for folder skills, its authorized reader. */
export async function explicitSkillInstructions(selection: unknown, sources: readonly SkillSource[],
  fs?: SkillActivationOptions["fs"]) {
  const ref = parseComposerSkill(selection);
  const source = sources.find(item => item.id === ref.id && item.hash === ref.hash);
  if (!source) throw new Error("Selected skill changed or is unavailable for this assistant");
  if (source.scope !== "global" && !fs) throw new Error("Selected skill requires an authorized folder");
  const result = await activateSkill({ snapshot: { complete: true, diagnostics: [], sources: [source] },
    name: source.name, ...(fs ? { fs } : {}) });
  if ("error" in result) throw new Error(result.message);
  return "The user selected this skill for this task. Apply its instructions within the available permissions.\n" +
    formatSkillActivationResult(result);
}
