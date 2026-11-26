import { mentionBoundary, type TeamMention } from "@wanex/assistant/team";

/**
 * Inline `@` mentions for group messages. Mentions stay in the message text;
 * recipients are resolved from active agent display names, so a typed
 * `@Name` and a name picked from the suggestion list behave the same.
 */

export interface MentionCandidate {
  readonly participantId: string;
  readonly displayName: string;
}

/** Every selected occurrence owns its identity independently of other equal names. */
export type MentionPicks = readonly TeamMention[];

export interface MentionQuery {
  /** Index of the `@` character. */
  readonly start: number;
  readonly query: string;
}

export interface ResolvedMentions {
  readonly participantIds: readonly string[];
  readonly mentions: readonly TeamMention[];
  readonly invalid: boolean;
  /** Names that match several members and were not picked from the list. */
  readonly ambiguous: readonly string[];
}

const MAX_QUERY = 40;

function isBoundary(character: string | undefined): boolean {
  return mentionBoundary(character);
}

/** The mention being typed immediately before the caret, if any. */
export function activeMentionQuery(text: string, caret: number): MentionQuery | undefined {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at < 0 || !isBoundary(before[at - 1]) || before[at - 1] === "@") return undefined;
  const query = before.slice(at + 1);
  if (query.length > MAX_QUERY || /\s/u.test(query)) return undefined;
  return { start: at, query };
}

export function matchingCandidates(
  candidates: readonly MentionCandidate[],
  query: string,
): readonly MentionCandidate[] {
  const needle = query.toLocaleLowerCase();
  const starts: MentionCandidate[] = [];
  const contains: MentionCandidate[] = [];
  for (const candidate of candidates) {
    const name = candidate.displayName.toLocaleLowerCase();
    if (name.startsWith(needle)) starts.push(candidate);
    else if (needle.length > 0 && name.includes(needle)) contains.push(candidate);
  }
  return [...starts, ...contains];
}

/** Replace the typed query with the chosen name and a trailing space. */
export function insertMention(
  text: string,
  query: MentionQuery,
  caret: number,
  displayName: string,
): { readonly text: string; readonly caret: number } {
  const inserted = `@${displayName} `;
  const after = text.slice(caret).replace(/^\s/u, "");
  return {
    text: `${text.slice(0, query.start)}${inserted}${after}`,
    caret: query.start + inserted.length,
  };
}

/**
 * Every `@Name` in the text that names an active member, matching the longest
 * name first so "Ana Lee" wins over "Ana". Recipients keep first-mention order.
 */
export function resolveMentions(
  text: string,
  candidates: readonly MentionCandidate[],
  picks: MentionPicks = [],
): ResolvedMentions {
  const names = [...new Set(candidates.map((candidate) => candidate.displayName))]
    .filter((name) => name.length > 0)
    .sort((left, right) => right.length - left.length);
  const participantIds: string[] = [];
  const ambiguous: string[] = [];
  const mentions: TeamMention[] = [];
  let invalid = false;
  for (let index = text.indexOf("@"); index >= 0; index = text.indexOf("@", index + 1)) {
    if (!isBoundary(text[index - 1]) || text[index - 1] === "@") continue;
    const name = names.find(
      (candidate) =>
        text.startsWith(candidate, index + 1) && isBoundary(text[index + 1 + candidate.length]),
    );
    if (name === undefined) continue;
    const owners = candidates.filter((candidate) => candidate.displayName === name);
    const selected = picks.find(pick => pick.start === index && pick.end === index + 1 + name.length && pick.displayName === name);
    const picked = selected && owners.find(candidate => candidate.participantId === selected.participantId);
    if (selected && !picked) { invalid = true; continue; }
    const owner = picked ?? (owners.length === 1 ? owners[0] : undefined);
    if (owner === undefined) {
      if (!ambiguous.includes(name)) ambiguous.push(name);
      continue;
    }
    mentions.push({ start: index, end: index + 1 + name.length, participantId: owner.participantId, displayName: name });
    if (!participantIds.includes(owner.participantId)) participantIds.push(owner.participantId);
    index += name.length;
  }
  // A renamed/departed selected member must not turn an explicit recipient into broadcast.
  if (picks.some(pick => text.slice(pick.start, pick.end) === `@${pick.displayName}` &&
      !candidates.some(candidate => candidate.participantId === pick.participantId && candidate.displayName === pick.displayName))) invalid = true;
  return { participantIds, ambiguous, mentions, invalid };
}

/** Rebase an observed textarea edit; an edit inside a mention revokes its identity. */
export function rebaseMentionPicks(
  previous: string, text: string, picks: MentionPicks = [], caret = text.length,
  selection?: { readonly start: number; readonly end: number },
): MentionPicks {
  const delta = text.length - previous.length;
  let end = Math.max(0, caret - delta);
  let start = 0;
  while (start < Math.min(caret, end) && previous[start] === text[start]) start++;
  if (selection && previous.slice(0, selection.start) === text.slice(0, selection.start) &&
      previous.slice(selection.end) === text.slice(selection.end + delta)) {
    start = selection.start; end = selection.end;
  }
  if (previous.slice(end) !== text.slice(end + delta)) return [];
  return picks.flatMap(pick => {
    if (start < pick.end && end > pick.start || start === end && start > pick.start && start < pick.end) return [];
    const shift = end <= pick.start ? delta : 0;
    const next = { ...pick, start: pick.start + shift, end: pick.end + shift };
    return text.slice(next.start, next.end) === `@${next.displayName}` &&
      isBoundary(text[next.start - 1]) && isBoundary(text[next.end]) ? [next] : [];
  });
}
