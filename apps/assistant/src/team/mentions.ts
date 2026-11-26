/** UTF-16 offsets into the exact message text, matching textarea selection APIs. */
export interface TeamMention {
  readonly start: number;
  readonly end: number;
  readonly participantId: string;
  readonly displayName: string;
}

/** Validates presentation evidence; active membership is checked by the Host. */
export function normalizeTeamMentions(text: string, value: unknown): readonly TeamMention[] {
  if (!Array.isArray(value) || value.length > 256) throw new Error("Invalid group mentions");
  let end = 0;
  return value.map((item: unknown) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("Invalid group mention");
    const row = item as Record<string, unknown>;
    if (Object.keys(row).some(key => !["start", "end", "participantId", "displayName"].includes(key)) ||
        !Number.isSafeInteger(row.start) || !Number.isSafeInteger(row.end) ||
        (row.start as number) < end || (row.end as number) > text.length ||
        typeof row.participantId !== "string" || !/^[a-zA-Z0-9_-]{1,256}$/u.test(row.participantId) ||
        typeof row.displayName !== "string" || !row.displayName.trim() || row.displayName.length > 200 ||
        text.slice(row.start as number, row.end as number) !== `@${row.displayName}` ||
        text[(row.start as number) - 1] === "@" ||
        !mentionBoundary(text[(row.start as number) - 1]) || !mentionBoundary(text[row.end as number])) {
      throw new Error("Invalid group mention evidence");
    }
    end = row.end as number;
    return { start: row.start as number, end, participantId: row.participantId, displayName: row.displayName };
  });
}

export function mentionBoundary(character: string | undefined): boolean {
  return character === undefined || /[\s\p{P}\p{S}]/u.test(character);
}

/** Metadata never exposes arbitrary Host data on the public message projection. */
export function readTeamMentions(text: string, metadata: unknown): readonly TeamMention[] {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata) || !("assistantMentions" in metadata)) return [];
  const evidence = metadata.assistantMentions;
  if (!evidence || typeof evidence !== "object" || Array.isArray(evidence) ||
      !("version" in evidence) || evidence.version !== 1 || !("items" in evidence)) return [];
  try { return normalizeTeamMentions(text, evidence.items); }
  catch { return []; }
}
