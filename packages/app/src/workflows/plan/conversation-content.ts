import type { PlanProposalContent, PlanProposalStep } from "@wanex/protocol";

/** Only explicit, contiguous top-level numbered steps are structural evidence.
 * Ambiguous Markdown stays intact; presentation must not invent a plan's steps. */
export function conversationPlanContent(text: string): Omit<PlanProposalContent, "references"> {
  const heading = (text.split(/\r?\n/u).find((line) => line.trim()) ?? "Plan")
    .trim().replace(/^#{1,6}\s*/u, "");
  const title = [...heading].slice(0, 500).join("") || "Plan";
  const fallback = { title, summary: text, steps: [{ id: "implement", title }] };
  const lines = text.split(/\r?\n/u);
  const steps: PlanProposalStep[] = [];
  let fence: { character: string; length: number } | undefined;
  let start = -1,
    indentation = 0,
    detail: string[] = [];
  function finish() {
    const value = detail.join("\n").trim();
    if (value) steps[steps.length - 1] = { ...steps.at(-1)!, detail: value };
    detail = [];
  }
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const marker = line.match(/^\s*(`{3,}|~{3,})/u)?.[1];
    if (fence) {
      if (
        marker?.[0] === fence.character &&
        marker.length >= fence.length &&
        line.trim() === marker
      )
        fence = undefined;
      if (start !== -1)
        detail.push(line.slice(Math.min(indentation, line.match(/^ */u)![0].length)));
      continue;
    }
    if (marker) {
      if (start !== -1 && !line.startsWith(" ".repeat(indentation))) return fallback;
      fence = { character: marker[0]!, length: marker.length };
      if (start !== -1) detail.push(line.slice(indentation));
      continue;
    }
    const step = line.match(/^(\d+)[.)] +(\S.*)$/u);
    if (step) {
      if (Number(step[1]) !== steps.length + 1 || steps.length >= 256 || [...step[2]!].length > 500)
        return fallback;
      if (start === -1) start = index;
      else finish();
      indentation = line.length - step[2]!.length;
      steps.push({ id: `step_${steps.length + 1}`, title: step[2]! });
    } else if (start !== -1) {
      if (line.trim() && !line.startsWith(" ".repeat(indentation))) return fallback;
      detail.push(line.slice(indentation));
    }
  }
  if (!steps.length || fence) return fallback;
  finish();
  return { title, summary: lines.slice(0, start).join("\n").trim() || title, steps };
}
