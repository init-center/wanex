export type DiffLineRow = {
  readonly kind: "same" | "add" | "del";
  readonly text: string;
  readonly oldNo?: number;
  readonly newNo?: number;
};

export type DiffRow =
  | DiffLineRow
  | { readonly kind: "gap"; readonly hidden: number };

export type ExpandableDiffRow =
  | DiffLineRow
  | { readonly kind: "gap"; readonly hidden: number; readonly startIndex: number };

export interface DiffStats {
  readonly added: number;
  readonly deleted: number;
}

export type SplitDiffRow =
  | {
      readonly kind: "pair";
      readonly left?: DiffLineRow;
      readonly right?: DiffLineRow;
    }
  | {
      readonly kind: "gap";
      readonly hidden: number;
      readonly startIndex: number;
    };

export function countDiffStats(rows: readonly DiffLineRow[]): DiffStats {
  let added = 0;
  let deleted = 0;
  for (const row of rows) {
    if (row.kind === "add") added += 1;
    else if (row.kind === "del") deleted += 1;
  }
  return { added, deleted };
}

/**
 * Convert collapsed unified diff rows into side-by-side paired rows.
 * Adjacent deletion and addition runs pair line-by-line so left (before) and
 * right (after) align naturally, while unchanged and gap rows span cleanly.
 */
export function buildSplitDiffRows(rows: readonly ExpandableDiffRow[]): readonly SplitDiffRow[] {
  const result: SplitDiffRow[] = [];
  let i = 0;
  while (i < rows.length) {
    const row = rows[i]!;
    if (row.kind === "gap") {
      result.push(row);
      i += 1;
      continue;
    }
    if (row.kind === "same") {
      result.push({ kind: "pair", left: row, right: row });
      i += 1;
      continue;
    }
    const dels: DiffLineRow[] = [];
    const adds: DiffLineRow[] = [];
    while (i < rows.length && rows[i]!.kind === "del") {
      dels.push(rows[i]! as DiffLineRow);
      i += 1;
    }
    while (i < rows.length && rows[i]!.kind === "add") {
      adds.push(rows[i]! as DiffLineRow);
      i += 1;
    }
    const len = Math.max(dels.length, adds.length);
    for (let k = 0; k < len; k += 1) {
      const left = dels[k];
      const right = adds[k];
      result.push({
        kind: "pair",
        ...(left === undefined ? {} : { left }),
        ...(right === undefined ? {} : { right }),
      });
    }
  }
  return result;
}

/** Above this many cell comparisons the diff falls back to replace-all instead of stalling the UI. */
const MAX_CELLS = 250_000;
const CONTEXT_LINES = 3;

/**
 * Compute full line diff rows after trimming common prefix and suffix so large
 * files with localized edits stay crisp without hitting the LCS safety ceiling.
 */
export function lineDiffFull(before: string | undefined, after: string | undefined): readonly DiffLineRow[] {
  const a = split(before);
  const b = split(after);
  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && a[prefix] === b[prefix]) prefix += 1;
  let suffix = 0;
  while (suffix < minLen - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix += 1;

  const prefixRows: DiffLineRow[] = [];
  for (let i = 0; i < prefix; i += 1) {
    prefixRows.push({ kind: "same", text: a[i]!, oldNo: i + 1, newNo: i + 1 });
  }
  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);
  const midRows =
    midA.length * midB.length > MAX_CELLS
      ? replaceAll(midA, midB, prefix, prefix)
      : lcsDiff(midA, midB, prefix, prefix);

  const suffixRows: DiffLineRow[] = [];
  const oldSuffixStart = a.length - suffix;
  const newSuffixStart = b.length - suffix;
  for (let i = 0; i < suffix; i += 1) {
    suffixRows.push({
      kind: "same",
      text: a[oldSuffixStart + i]!,
      oldNo: oldSuffixStart + i + 1,
      newNo: newSuffixStart + i + 1,
    });
  }
  return [...prefixRows, ...midRows, ...suffixRows];
}

/**
 * Line diff for a bounded text preview. Unchanged runs longer than the context
 * window collapse into a single gap row so a one-line change stays readable.
 */
export function lineDiff(before: string | undefined, after: string | undefined): readonly DiffRow[] {
  return collapseDiffRows(lineDiffFull(before, after)).map((row) =>
    row.kind === "gap" ? { kind: "gap", hidden: row.hidden } : row,
  );
}

/** Collapse unchanged runs while preserving start indices so UI callers can expand gaps on demand. */
export function collapseDiffRows(
  rows: readonly DiffLineRow[],
  expandedStarts?: ReadonlySet<number>,
): readonly ExpandableDiffRow[] {
  const keep = new Array<boolean>(rows.length).fill(false);
  rows.forEach((row, index) => {
    if (row.kind === "same") return;
    for (let k = Math.max(0, index - CONTEXT_LINES); k <= Math.min(rows.length - 1, index + CONTEXT_LINES); k += 1) {
      keep[k] = true;
    }
  });
  if (!keep.includes(true)) {
    if (rows.length === 0) return [];
    if (expandedStarts?.has(0)) return rows;
    return [{ kind: "gap", hidden: rows.length, startIndex: 0 }];
  }
  const result: ExpandableDiffRow[] = [];
  let hiddenStart = -1;
  let hidden = 0;
  const flushHidden = () => {
    if (hidden <= 0) return;
    if (expandedStarts?.has(hiddenStart)) {
      for (let k = hiddenStart; k < hiddenStart + hidden; k += 1) result.push(rows[k]!);
    } else {
      result.push({ kind: "gap", hidden, startIndex: hiddenStart });
    }
    hidden = 0;
    hiddenStart = -1;
  };
  rows.forEach((row, index) => {
    if (keep[index]) {
      flushHidden();
      result.push(row);
    } else {
      if (hidden === 0) hiddenStart = index;
      hidden += 1;
    }
  });
  flushHidden();
  return result;
}

function split(text: string | undefined): readonly string[] {
  if (text === undefined || text.length === 0) return [];
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

function replaceAll(a: readonly string[], b: readonly string[], oldOffset: number, newOffset: number): DiffLineRow[] {
  return [
    ...a.map((text, index): DiffLineRow => ({ kind: "del", text, oldNo: oldOffset + index + 1 })),
    ...b.map((text, index): DiffLineRow => ({ kind: "add", text, newNo: newOffset + index + 1 })),
  ];
}

function lcsDiff(a: readonly string[], b: readonly string[], oldOffset: number, newOffset: number): DiffLineRow[] {
  const width = b.length + 1;
  const table = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i * width + j] = a[i] === b[j]
        ? table[(i + 1) * width + j + 1]! + 1
        : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
    }
  }
  const rows: DiffLineRow[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      rows.push({ kind: "same", text: a[i]!, oldNo: oldOffset + i + 1, newNo: newOffset + j + 1 });
      i += 1;
      j += 1;
    } else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) {
      rows.push({ kind: "del", text: a[i]!, oldNo: oldOffset + i + 1 });
      i += 1;
    } else {
      rows.push({ kind: "add", text: b[j]!, newNo: newOffset + j + 1 });
      j += 1;
    }
  }
  for (; i < a.length; i += 1) rows.push({ kind: "del", text: a[i]!, oldNo: oldOffset + i + 1 });
  for (; j < b.length; j += 1) rows.push({ kind: "add", text: b[j]!, newNo: newOffset + j + 1 });
  return rows;
}
