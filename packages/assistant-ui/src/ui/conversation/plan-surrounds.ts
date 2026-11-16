import type { ConversationHistoryRow } from "../../application/model.js";

type Parts = ConversationHistoryRow["parts"];

/** Presentation only: replace one explicit plan block, retaining the rest of its
 * source message. Approval and plan content still come from the App read model. */
export function planSurrounds(parts: Parts): { before: Parts; after: Parts } | undefined {
  const text = parts.flatMap(part => part.type === "text" ? [part.text] : []).join("");
  let fence: string | undefined;
  let start: number | undefined, end: number | undefined, offset = 0;
  for (const line of text.split("\n")) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/u)?.[1];
    if (!fence && marker) fence = marker;
    else if (fence && new RegExp(`^${fence[0]}{${fence.length},}\\s*$`, "u").test(line.trim())) fence = undefined;
    if (!fence && line.trim() === "<proposed_plan>") {
      if (start !== undefined) return undefined;
      start = offset;
    } else if (!fence && line.trim() === "</proposed_plan>") {
      if (start === undefined || end !== undefined) return undefined;
      end = Math.min(text.length, offset + line.length + 1);
    }
    offset += line.length + 1;
  }
  if (start === undefined || end === undefined) return undefined;
  const before: Parts[number][] = [], after: Parts[number][] = [];
  offset = 0;
  for (const part of parts) {
    if (part.type !== "text") {
      (offset <= start ? before : after).push(part);
      continue;
    }
    const prefix = part.text.slice(0, Math.max(0, start - offset));
    const suffix = part.text.slice(Math.max(0, end - offset));
    if (prefix.trim()) before.push({ ...part, text: prefix });
    if (suffix.trim()) after.push({ ...part, text: suffix });
    offset += part.text.length;
  }
  return { before, after };
}
