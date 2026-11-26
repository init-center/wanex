/** A Host-canonical directory reference, independent of an execution grant. */
export interface ConversationFolder {
  readonly id: string;
  readonly name: string;
  readonly displayPath: string;
}

export function isConversationFolder(value: unknown): value is ConversationFolder {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return Object.keys(item).length === 3 &&
    typeof item.id === "string" && /^prj_[a-f0-9]{64}$/u.test(item.id) &&
    typeof item.name === "string" && item.name.length > 0 && item.name.length <= 512 &&
    typeof item.displayPath === "string" && item.displayPath.length > 0 && item.displayPath.length <= 4096;
}
