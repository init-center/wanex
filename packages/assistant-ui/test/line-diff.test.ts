import { describe, expect, it } from "vite-plus/test";
import { collapseDiffRows, lineDiff, lineDiffFull } from "../src/ui/conversation/line-diff.js";

describe("lineDiff", () => {
  it("marks a replaced line and keeps numbering from both sides", () => {
    const rows = lineDiff("a\nb\nc\n", "a\nB\nc\n");
    expect(rows).toEqual([
      { kind: "same", text: "a", oldNo: 1, newNo: 1 },
      { kind: "del", text: "b", oldNo: 2 },
      { kind: "add", text: "B", newNo: 2 },
      { kind: "same", text: "c", oldNo: 3, newNo: 3 },
    ]);
  });

  it("shows a new file as additions and a deleted file as removals", () => {
    expect(lineDiff(undefined, "x\ny")).toEqual([
      { kind: "add", text: "x", newNo: 1 },
      { kind: "add", text: "y", newNo: 2 },
    ]);
    expect(lineDiff("x", undefined)).toEqual([{ kind: "del", text: "x", oldNo: 1 }]);
  });

  it("collapses long unchanged runs into one gap and keeps the surrounding context", () => {
    const body = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`);
    const changed = body.map((line, i) => (i === 15 ? "changed" : line));
    const rows = lineDiff(body.join("\n"), changed.join("\n"));
    expect(rows.filter((row) => row.kind === "gap")).toEqual([
      { kind: "gap", hidden: 12 },
      { kind: "gap", hidden: 11 },
    ]);
    expect(rows.filter((row) => row.kind === "add")).toHaveLength(1);
    expect(rows.filter((row) => row.kind === "del")).toHaveLength(1);
  });

  it("returns nothing for identical empty input and one gap for identical text", () => {
    expect(lineDiff(undefined, undefined)).toEqual([]);
    expect(lineDiff("same\ntext", "same\ntext")).toEqual([{ kind: "gap", hidden: 2 }]);
  });

  it("falls back to replace-all for very large inputs instead of stalling", () => {
    const big = Array.from({ length: 800 }, (_, i) => `a${i}`).join("\n");
    const other = Array.from({ length: 800 }, (_, i) => `b${i}`).join("\n");
    const rows = lineDiff(big, other);
    expect(rows.filter((row) => row.kind === "del")).toHaveLength(800);
    expect(rows.filter((row) => row.kind === "add")).toHaveLength(800);
  });

  it("keeps localized edits in large files crisp via prefix/suffix trimming", () => {
    const lines = Array.from({ length: 1_200 }, (_, i) => `const line_${i} = ${i};`);
    const edited = lines.map((line, i) => (i === 600 ? "const line_600 = 9999;" : line));
    const rows = lineDiff(lines.join("\n"), edited.join("\n"));
    expect(rows.filter((row) => row.kind === "del")).toHaveLength(1);
    expect(rows.filter((row) => row.kind === "add")).toHaveLength(1);
    expect(rows.filter((row) => row.kind === "gap")).toEqual([
      { kind: "gap", hidden: 597 },
      { kind: "gap", hidden: 596 },
    ]);
  });

  it("expands a collapsed gap on demand while preserving other gaps", () => {
    const body = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`);
    const changed = body.map((line, i) => (i === 15 ? "changed" : line));
    const full = lineDiffFull(body.join("\n"), changed.join("\n"));
    const collapsed = collapseDiffRows(full);
    const firstGap = collapsed.find((row) => row.kind === "gap");
    expect(firstGap).toEqual({ kind: "gap", hidden: 12, startIndex: 0 });
    const expanded = collapseDiffRows(full, new Set([0]));
    expect(expanded.filter((row) => row.kind === "gap")).toEqual([
      { kind: "gap", hidden: 11, startIndex: 20 },
    ]);
    expect(expanded.some((row) => row.kind === "same" && row.text === "line 1")).toBe(true);
  });
});
