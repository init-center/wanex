// @vitest-environment happy-dom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { MemoryPage, MemoryRecord } from "@wanex/assistant/memories";
import type { SkillDetail } from "@wanex/assistant/skills";
import { MemoryPanel } from "../src/ui/settings/memory.js";
import { SkillDialog } from "../src/ui/settings/skill-dialog.js";
import {
  downloadMemoryExport,
  downloadSkillMarkdown,
  formatMemoryExportJson,
  MAX_MEMORY_IMPORT_BYTES,
  MEMORY_EXPORT_KIND,
  MEMORY_EXPORT_VERSION,
  parseMemoryImportJson,
} from "../src/ui/settings/memory-portability.js";
import type { DispatchActionResult } from "../src/ui/shared/action.js";
import type { Action, ActionResult, Snapshot } from "../src/application/model.js";
import type { useSkills } from "../src/ui/settings/use-skills.js";

const roots: Root[] = [];

beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));

afterEach(async () => {
  await act(async () => {
    while (roots.length > 0) roots.pop()?.unmount();
  });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

async function render(node: ReactNode): Promise<HTMLDivElement> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  await act(async () => {
    root.render(node);
  });
  return host;
}

function makeRecord(overrides: Partial<MemoryRecord> & { readonly id: string; readonly text: string }): MemoryRecord {
  return {
    scope: { kind: "user", id: "self" },
    revision: 1,
    state: "saved",
    updatedAt: 1_700_000_000_000,
    ...overrides,
  };
}

const fakeSnapshot = {} as Snapshot;

describe("memory-portability helpers", () => {
  it("formats only active saved memories and round-trips through parseMemoryImportJson with deduplication", () => {
    const existing = [
      makeRecord({ id: "m1", text: "Prefer TypeScript strict mode", state: "saved" }),
      makeRecord({ id: "m2", text: "Draft suggestion", state: "candidate" }),
      makeRecord({ id: "m3", text: "Forgotten item", state: "forgotten" }),
    ];
    const exported = formatMemoryExportJson(existing, new Date("2026-11-26T00:00:00.000Z"));
    const parsedJson = JSON.parse(exported) as { kind: string; version: number; records: { text: string }[] };
    expect(parsedJson.kind).toBe(MEMORY_EXPORT_KIND);
    expect(parsedJson.version).toBe(MEMORY_EXPORT_VERSION);
    expect(parsedJson.records).toHaveLength(1);
    expect(parsedJson.records[0]?.text).toBe("Prefer TypeScript strict mode");

    const importText = JSON.stringify({
      kind: MEMORY_EXPORT_KIND,
      version: MEMORY_EXPORT_VERSION,
      exportedAt: "2026-11-26T00:00:00.000Z",
      records: [
        { text: "  prefer   typescript strict mode " },
        { text: "Use concise Chinese replies" },
        { text: "Use concise Chinese replies" },
      ],
    });
    const result = parseMemoryImportJson(importText, existing);
    expect(result).toEqual({
      ok: true,
      items: ["Use concise Chinese replies"],
      skippedDuplicates: 2,
    });
  });

  it("rejects malformed, empty, and oversized import payloads", () => {
    expect(parseMemoryImportJson("{not json", [])).toEqual({ ok: false, error: "invalid_format" });
    expect(parseMemoryImportJson(JSON.stringify({ kind: "other", version: 1, records: [] }), [])).toEqual({
      ok: false,
      error: "invalid_format",
    });
    expect(
      parseMemoryImportJson(
        JSON.stringify({ kind: MEMORY_EXPORT_KIND, version: 1, records: [] }),
        [],
      ),
    ).toEqual({ ok: false, error: "empty" });
    expect(parseMemoryImportJson("x".repeat(MAX_MEMORY_IMPORT_BYTES + 16), [])).toEqual({
      ok: false,
      error: "too_large",
    });
  });

  it("downloads memory JSON and SKILL.md locally with sanitized filenames", () => {
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:wanex-test");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const downloads: string[] = [];
    const origClick = HTMLAnchorElement.prototype.click;
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download);
      void origClick;
    });

    downloadMemoryExport([makeRecord({ id: "m1", text: "Hello" })], new Date("2026-11-26T12:00:00.000Z"));
    downloadSkillMarkdown({ name: "code-review", instructions: "---\nname: code-review\n---\nBody" });

    expect(createObjectURL).toHaveBeenCalledTimes(2);
    expect(downloads).toEqual(["wanex-memories-2026-11-26.json", "code-review.SKILL.md"]);
  });
});

describe("MemoryPanel batch review, export/import, and forget-all", () => {
  it("batch confirms only non-replacement candidates using exact revisions and leaves replacements for individual review", async () => {
    const page: MemoryPage = {
      kind: "assistant.memory-page",
      scope: { kind: "user", id: "self" },
      settings: { revision: 1, recall: true, suggestions: true, autoRememberPreferences: false },
      records: [
        makeRecord({ id: "mem_cand1", revision: 2, state: "candidate", text: "Prefers dark mode" }),
        makeRecord({ id: "mem_cand2", revision: 3, state: "candidate", text: "Uses pnpm 11" }),
        makeRecord({
          id: "mem_cand3",
          revision: 4,
          state: "candidate",
          text: "Prefers light mode",
          replaces: { id: "mem_saved1", revision: 1 },
        }),
        makeRecord({ id: "mem_saved1", revision: 1, state: "saved", text: "Prefers system theme" }),
      ],
      history: [],
    };
    const decided: { id: string; expectedRevision: number; decision: string }[] = [];
    const dispatch: DispatchActionResult = vi.fn(async (action: Action): Promise<ActionResult> => {
      if (action.type === "read-memories") {
        return { ok: true, action: action.type, snapshot: fakeSnapshot, output: { kind: "web.memory", result: page } };
      }
      if (action.type === "decide-memory") {
        decided.push({
          id: action.input.id,
          expectedRevision: action.input.expectedRevision,
          decision: action.input.decision,
        });
        const existing = page.records.find((r) => r.id === action.input.id)!;
        return {
          ok: true,
          action: action.type,
          snapshot: fakeSnapshot,
          output: {
            kind: "web.memory",
            result: {
              kind: "assistant.memory.saved",
              record: { ...existing, revision: existing.revision + 1, state: "saved" },
            },
          },
        };
      }
      return { ok: false, action: action.type, snapshot: fakeSnapshot, message: "unexpected" };
    });

    const host = await render(
      <MemoryPanel scope={{ kind: "user", id: "self" }} dispatch={dispatch} />,
    );

    await vi.waitFor(() => {
      expect(host.querySelector("[data-ui-memory-confirm-all]")).not.toBeNull();
    });

    await act(async () => {
      host.querySelector<HTMLButtonElement>("[data-ui-memory-confirm-all]")!.click();
    });

    expect(decided).toEqual([
      { id: "mem_cand1", expectedRevision: 2, decision: "confirm" },
      { id: "mem_cand2", expectedRevision: 3, decision: "confirm" },
    ]);
    // Replacement candidate remains visible for manual side-by-side comparison.
    expect(host.querySelector('[data-ui-memory-review="mem_cand3"]')).not.toBeNull();
  });

  it("exports, imports with duplicate preview confirmation, and forgets all saved memories via CAS", async () => {
    const records: MemoryRecord[] = [
      makeRecord({ id: "mem_saved1", revision: 2, state: "saved", text: "Existing note one" }),
      makeRecord({ id: "mem_saved2", revision: 5, state: "saved", text: "Existing note two" }),
    ];
    const page: MemoryPage = {
      kind: "assistant.memory-page",
      scope: { kind: "user", id: "self" },
      settings: { revision: 1, recall: true, suggestions: true, autoRememberPreferences: false },
      records,
      history: [],
    };
    const savedCalls: { id: string; expectedRevision: number | null; text: string; state: string }[] = [];
    const dispatch: DispatchActionResult = vi.fn(async (action: Action): Promise<ActionResult> => {
      if (action.type === "read-memories") {
        return { ok: true, action: action.type, snapshot: fakeSnapshot, output: { kind: "web.memory", result: page } };
      }
      if (action.type === "save-memory") {
        savedCalls.push({
          id: action.input.id,
          expectedRevision: action.input.expectedRevision,
          text: action.input.text,
          state: action.input.state,
        });
        return {
          ok: true,
          action: action.type,
          snapshot: fakeSnapshot,
          output: {
            kind: "web.memory",
            result: {
              kind: "assistant.memory.saved",
              record: makeRecord({
                id: action.input.id,
                revision: (action.input.expectedRevision ?? 0) + 1,
                text: action.input.text,
                state: action.input.state,
              }),
            },
          },
        };
      }
      return { ok: false, action: action.type, snapshot: fakeSnapshot, message: "unexpected" };
    });

    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:wanex-mem");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    const host = await render(
      <MemoryPanel scope={{ kind: "user", id: "self" }} dispatch={dispatch} />,
    );

    await vi.waitFor(() => {
      expect(host.querySelector("[data-ui-memory-export]")).not.toBeNull();
    });

    // Export triggers local download
    await act(async () => {
      host.querySelector<HTMLButtonElement>("[data-ui-memory-export]")!.click();
    });
    expect(anchorClick).toHaveBeenCalledTimes(1);

    // Import shows preview confirmation and saves only non-duplicate records
    const importPayload = JSON.stringify({
      kind: MEMORY_EXPORT_KIND,
      version: MEMORY_EXPORT_VERSION,
      exportedAt: "2026-11-26T00:00:00.000Z",
      records: [{ text: "Existing note one" }, { text: "Brand new memory" }],
    });
    const file = new File([importPayload], "memories.json", { type: "application/json" });
    const fileInput = host.querySelector<HTMLInputElement>("[data-ui-memory-import-input]")!;
    Object.defineProperty(fileInput, "files", { value: [file], configurable: true });
    await act(async () => {
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await vi.waitFor(() => {
      expect(document.querySelector('[data-ui-settings-confirm-action="memory-import"]')).not.toBeNull();
    });
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-ui-settings-confirm-action="memory-import"]')!.click();
    });
    expect(savedCalls).toHaveLength(1);
    expect(savedCalls[0]).toMatchObject({
      expectedRevision: null,
      text: "Brand new memory",
      state: "saved",
    });

    // Forget all requires confirmation and passes exact revisions
    await act(async () => {
      host.querySelector<HTMLButtonElement>("[data-ui-memory-forget-all]")!.click();
    });
    await vi.waitFor(() => {
      expect(document.querySelector('[data-ui-settings-confirm-action="memory-forget-all"]')).not.toBeNull();
    });
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-ui-settings-confirm-action="memory-forget-all"]')!.click();
    });
    const forgetCalls = savedCalls.filter((call) => call.state === "forgotten");
    expect(forgetCalls).toHaveLength(3);
    expect(forgetCalls.map((call) => call.expectedRevision).sort()).toEqual([1, 2, 5]);
  });
});

describe("SkillDialog export", () => {
  it("exports loaded skill instructions as SKILL.md", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:wanex-skill");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const downloaded: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      downloaded.push(this.download);
    });

    const detail: SkillDetail = {
      id: "skill_1",
      name: "release-checklist",
      description: "Verify release gates",
      scope: "personal",
      path: "/tmp/skills/release-checklist/SKILL.md",
      enabled: true,
      revision: 1,
      instructions: "---\nname: release-checklist\n---\nRun verify.\n",
      files: ["SKILL.md"],
    };
    const model = {
      detail,
      selected: detail,
      preview: undefined,
      busy: false,
      conflict: undefined,
      removing: undefined,
      needsConflictRead: false,
      error: undefined,
      isBusy: () => false,
    } as unknown as ReturnType<typeof useSkills>;

    await render(
      <SkillDialog
        model={model}
        error={undefined}
        returnFocus={{ current: null }}
        fallbackFocus={{ current: null }}
        confirmation={null}
        onClose={vi.fn()}
        onRemove={vi.fn()}
      />,
    );

    const exportBtn = document.querySelector<HTMLButtonElement>("[data-ui-skill-export]")!;
    expect(exportBtn).not.toBeNull();
    await act(async () => {
      exportBtn.click();
    });
    expect(downloaded).toEqual(["release-checklist.SKILL.md"]);
  });
});
