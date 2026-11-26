// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { AppLanguageProvider } from "@wanex/assistant-ui/client";
import type { WorkbenchBridge, WorkbenchRequest } from "../src/workbench/bridge.js";
import {
  FilesView,
  formatGitActionPrompt,
  formatLineRangeMention,
  resolveLineRangeInText,
} from "../src/renderer/workbench/files.js";
import { TerminalView } from "../src/renderer/workbench/terminal.js";

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Phase 2044 Workbench to Composer bridge", () => {
  it("formats structured Git review/commit prompts with changed paths and active diff", () => {
    const prompt = formatGitActionPrompt(
      "Review these changes:",
      [
        {
          path: "src/app.ts",
          indexStatus: "M",
          workTreeStatus: " ",
          staged: true,
          modified: false,
          untracked: false,
        },
        {
          path: "src/new.ts",
          indexStatus: "?",
          workTreeStatus: "?",
          staged: false,
          modified: false,
          untracked: true,
        },
      ],
      {
        relativePath: "src/app.ts",
        staged: true,
        diff: "+const ok = true;",
        truncated: false,
        empty: false,
      },
    );
    expect(prompt).toContain("Review these changes:");
    expect(prompt).toContain("- M @src/app.ts");
    expect(prompt).toContain("- ? @src/new.ts");
    expect(prompt).toContain("+const ok = true;");
  });

  it("supports @mention, Reveal in Finder, and Git Review / Commit quick actions in FilesView", async () => {
    const requests: WorkbenchRequest[] = [];
    const onAdopt = vi.fn();
    const bridge: WorkbenchBridge = {
      async request(req) {
        requests.push(req);
        if (req.type === "files-open") return { rootName: "wanex", cwd: "/repo/wanex" };
        if (req.type === "files-list") {
          return {
            rootName: "wanex",
            relativePath: "",
            entries: [{ name: "index.ts", relativePath: "src/index.ts", kind: "file", sizeBytes: 42 }],
            truncated: false,
          };
        }
        if (req.type === "files-read") {
          return {
            relativePath: "src/index.ts",
            name: "index.ts",
            language: "typescript",
            content: "export const answer = 42;\n",
            sizeBytes: 26,
            truncated: false,
            binary: false,
          };
        }
        if (req.type === "files-git-status") {
          return {
            isGitRepo: true,
            branch: "main",
            ahead: 1,
            behind: 0,
            entries: [
              {
                path: "src/index.ts",
                indexStatus: " ",
                workTreeStatus: "M",
                staged: false,
                modified: true,
                untracked: false,
              },
            ],
            truncated: false,
          };
        }
        if (req.type === "files-reveal") return undefined;
        return undefined;
      },
      subscribe: () => () => {},
    };

    await act(async () =>
      root.render(
        createElement(AppLanguageProvider, {
          locale: "en",
          children: createElement(FilesView, {
            id: "tool_files1",
            kind: "files",
            visible: true,
            bridge,
            onTitle: vi.fn(),
            onAdopt,
          }),
        }),
      ),
    );

    const openBtn = host.querySelector<HTMLButtonElement>("[data-ui-files-open]");
    expect(openBtn).not.toBeNull();
    await act(async () => {
      openBtn!.click();
      await Promise.resolve();
    });

    const entryBtn = host.querySelector<HTMLButtonElement>('[data-ui-explorer-entry="src/index.ts"]');
    expect(entryBtn).not.toBeNull();
    await act(async () => {
      entryBtn!.click();
      await Promise.resolve();
    });

    const mentionBtn = host.querySelector<HTMLButtonElement>("[data-ui-files-mention]");
    expect(mentionBtn).not.toBeNull();
    await act(async () => mentionBtn!.click());
    expect(onAdopt).toHaveBeenCalledWith("@src/index.ts ");

    const revealBtn = host.querySelector<HTMLButtonElement>("[data-ui-files-reveal]");
    expect(revealBtn).not.toBeNull();
    await act(async () => {
      revealBtn!.click();
      await Promise.resolve();
    });
    expect(requests).toContainEqual({
      type: "files-reveal",
      id: "tool_files1",
      relativePath: "src/index.ts",
    });

    const changesTab = host.querySelector<HTMLButtonElement>('[data-ui-files-mode="changes"]');
    await act(async () => {
      changesTab!.click();
      await Promise.resolve();
    });

    const reviewBtn = host.querySelector<HTMLButtonElement>("[data-ui-git-review]");
    const commitBtn = host.querySelector<HTMLButtonElement>("[data-ui-git-commit]");
    expect(reviewBtn).not.toBeNull();
    expect(commitBtn).not.toBeNull();
    await act(async () => reviewBtn!.click());
    expect(onAdopt).toHaveBeenLastCalledWith(expect.stringContaining("@src/index.ts"));
    await act(async () => commitBtn!.click());
    expect(onAdopt).toHaveBeenLastCalledWith(expect.stringContaining("Conventional Commit"));
  });

  it("computes exact 1-based line ranges and auto-opens requestedFile after folder selection", async () => {
    const content = "line 1\nconst target = 2;\nconst second = 3;\nline 4\n";
    const snippet = resolveLineRangeInText(content, "const target = 2;\nconst second = 3;");
    expect(snippet).toEqual({
      startLine: 2,
      endLine: 3,
      text: "const target = 2;\nconst second = 3;",
    });
    const mention = formatLineRangeMention(
      { relativePath: "src/demo.ts", language: "typescript" },
      snippet!,
    );
    expect(mention).toContain("@src/demo.ts#L2-L3");
    expect(mention).toContain("```typescript");

    const requests: WorkbenchRequest[] = [];
    const bridge: WorkbenchBridge = {
      async request(req) {
        requests.push(req);
        if (req.type === "files-open") return { rootName: "wanex", cwd: "/repo/wanex" };
        if (req.type === "files-list") {
          return {
            rootName: "wanex",
            relativePath: req.relativePath ?? "",
            entries: [],
            truncated: false,
          };
        }
        if (req.type === "files-read") {
          return {
            relativePath: req.relativePath,
            name: "demo.ts",
            language: "typescript",
            content,
            sizeBytes: content.length,
            truncated: false,
            binary: false,
          };
        }
        if (req.type === "files-git-status") {
          return { isGitRepo: false, ahead: 0, behind: 0, entries: [], truncated: false };
        }
        return undefined;
      },
      subscribe: () => () => {},
    };

    await act(async () =>
      root.render(
        createElement(AppLanguageProvider, {
          locale: "en",
          children: createElement(FilesView, {
            id: "tool_files002",
            kind: "files",
            visible: true,
            bridge,
            onTitle: vi.fn(),
            onAdopt: vi.fn(),
            requestedFile: { relativePath: "src/demo.ts", nonce: 1 },
          }),
        }),
      ),
    );
    expect(host.textContent).toContain("src/demo.ts");
    const openBtn = host.querySelector<HTMLButtonElement>("[data-ui-files-open]");
    await act(async () => {
      openBtn!.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(requests).toContainEqual({
      type: "files-read",
      id: "tool_files002",
      relativePath: "src/demo.ts",
    });
  });

  it("auto-opens bound workspace folder and supports Git stage, unstage, and guarded local commit", async () => {
    const requests: WorkbenchRequest[] = [];
    let staged = false;
    let committed = false;
    const currentStatus = () => ({
      isGitRepo: true,
      branch: "main",
      ahead: committed ? 1 : 0,
      behind: 0,
      entries: committed
        ? []
        : [
            {
              path: "src/index.ts",
              indexStatus: staged ? "M" : " ",
              workTreeStatus: staged ? " " : "M",
              staged,
              modified: !staged,
              untracked: false,
            },
          ],
      truncated: false,
    });
    const bridge: WorkbenchBridge = {
      async request(req) {
        requests.push(req);
        if (req.type === "files-open") return { rootName: "wanex", cwd: "/repo/wanex" };
        if (req.type === "files-list") {
          return { rootName: "wanex", relativePath: "", entries: [], truncated: false };
        }
        if (req.type === "files-git-status") return currentStatus();
        if (req.type === "files-git-stage") {
          staged = true;
          return currentStatus();
        }
        if (req.type === "files-git-unstage") {
          staged = false;
          return currentStatus();
        }
        if (req.type === "files-git-commit") {
          committed = true;
          return { hash: "a1b2c3d", summary: req.message };
        }
        return undefined;
      },
      subscribe: () => () => {},
    };

    await act(async () => {
      root.render(
        createElement(AppLanguageProvider, {
          locale: "en",
          children: createElement(FilesView, {
            id: "tool_files003",
            kind: "files",
            visible: true,
            bridge,
            defaultWorkspacePath: "/repo/wanex",
            sessionId: "ses_bound",
            onTitle: vi.fn(),
            onAdopt: vi.fn(),
          }),
        }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(requests).toContainEqual({
      type: "files-open",
      id: "tool_files003",
      preferredCwd: "/repo/wanex",
      sessionId: "ses_bound",
      autoOnly: true,
    });

    const changesTab = host.querySelector<HTMLButtonElement>('[data-ui-files-mode="changes"]');
    await act(async () => {
      changesTab!.click();
      await Promise.resolve();
    });

    const stageBtn = host.querySelector<HTMLButtonElement>('[data-ui-git-stage="src/index.ts"]');
    expect(stageBtn).not.toBeNull();
    await act(async () => {
      stageBtn!.click();
      await Promise.resolve();
    });
    expect(requests).toContainEqual({
      type: "files-git-stage",
      id: "tool_files003",
      paths: ["src/index.ts"],
    });

    const unstageBtn = host.querySelector<HTMLButtonElement>('[data-ui-git-unstage="src/index.ts"]');
    expect(unstageBtn).not.toBeNull();
    await act(async () => {
      unstageBtn!.click();
      await Promise.resolve();
    });
    expect(requests).toContainEqual({
      type: "files-git-unstage",
      id: "tool_files003",
      paths: ["src/index.ts"],
    });

    const stageAllBtn = host.querySelector<HTMLButtonElement>("[data-ui-git-stage-all]");
    await act(async () => {
      stageAllBtn!.click();
      await Promise.resolve();
    });

    const messageInput = host.querySelector<HTMLTextAreaElement>("[data-ui-git-commit-message]");
    const commitSubmit = host.querySelector<HTMLButtonElement>("[data-ui-git-commit-submit]");
    expect(messageInput).not.toBeNull();
    expect(commitSubmit?.disabled).toBe(true);

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(messageInput!, "feat: close workbench git loop");
      messageInput!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(commitSubmit?.disabled).toBe(false);

    await act(async () => {
      commitSubmit!.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(requests).toContainEqual({
      type: "files-git-commit",
      id: "tool_files003",
      message: "feat: close workbench git loop",
    });
    expect(host.querySelector("[data-ui-git-commit-success]")?.textContent).toContain("a1b2c3d");
  });

  it("auto-opens TerminalView on bound workspace folder and adopts recent terminal output", async () => {
    const requests: WorkbenchRequest[] = [];
    const onAdopt = vi.fn();
    const bridge: WorkbenchBridge = {
      async request(req) {
        requests.push(req);
        if (req.type === "terminal-open") return { cwd: "/repo/wanex" };
        return undefined;
      },
      subscribe: () => () => {},
    };

    await act(async () => {
      root.render(
        createElement(AppLanguageProvider, {
          locale: "en",
          children: createElement(TerminalView, {
            id: "tool_term001",
            kind: "terminal",
            visible: true,
            bridge,
            defaultWorkspacePath: "/repo/wanex",
            sessionId: "ses_bound",
            onTitle: vi.fn(),
            onAdopt,
          }),
        }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(requests).toContainEqual({
      type: "terminal-open",
      id: "tool_term001",
      preferredCwd: "/repo/wanex",
      sessionId: "ses_bound",
      autoOnly: true,
    });
    const tailBtn = host.querySelector<HTMLButtonElement>("[data-ui-terminal-adopt-tail]");
    expect(tailBtn).not.toBeNull();

    const iframe = host.querySelector<HTMLIFrameElement>("iframe")!;
    const posted: unknown[] = [];
    const fakeFrameWindow = { postMessage: (msg: unknown) => posted.push(msg) } as unknown as Window;
    Object.defineProperty(iframe, "contentWindow", { configurable: true, value: fakeFrameWindow });

    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { source: fakeFrameWindow, origin: "null", data: { kind: "terminal.ready" } }));
    });
    expect(tailBtn!.disabled).toBe(false);
    await act(async () => {
      tailBtn!.click();
    });
    expect(posted).toContainEqual({ kind: "terminal.read-tail", id: "tool_term001" });

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: fakeFrameWindow,
          origin: "null",
          data: { kind: "terminal.tail-text", id: "tool_term001", text: "PASS 42 tests" },
        }),
      );
    });
    expect(onAdopt).toHaveBeenCalledWith("```\nPASS 42 tests\n```");
  });

  it("supports Text grep mode with line adoption and confirmed tracked Git discard in FilesView", async () => {
    vi.useFakeTimers();
    const requests: WorkbenchRequest[] = [];
    const onAdopt = vi.fn();
    let discarded = false;
    const currentStatus = () => ({
      isGitRepo: true,
      branch: "main",
      ahead: 0,
      behind: 0,
      entries: [
        ...(!discarded
          ? [
              {
                path: "src/app.ts",
                indexStatus: " ",
                workTreeStatus: "M",
                staged: false,
                modified: true,
                untracked: false,
              },
            ]
          : []),
        {
          path: "notes.txt",
          indexStatus: "?",
          workTreeStatus: "?",
          staged: false,
          modified: false,
          untracked: true,
        },
      ],
      truncated: false,
    });
    const bridge: WorkbenchBridge = {
      async request(req) {
        requests.push(req);
        if (req.type === "files-open") return { rootName: "wanex", cwd: "/repo/wanex" };
        if (req.type === "files-list") {
          return { rootName: "wanex", relativePath: "", entries: [], truncated: false };
        }
        if (req.type === "files-grep") {
          return {
            query: req.query,
            scannedFiles: 4,
            truncated: false,
            matches: [
              {
                path: "src/app.ts",
                line: 12,
                column: 7,
                preview: "const token = createSessionToken();",
              },
            ],
          };
        }
        if (req.type === "files-read") {
          return {
            relativePath: req.relativePath,
            name: "app.ts",
            language: "typescript",
            content: "const token = createSessionToken();\n",
            sizeBytes: 36,
            truncated: false,
            binary: false,
          };
        }
        if (req.type === "files-git-status") return currentStatus();
        if (req.type === "files-git-discard") {
          discarded = true;
          return currentStatus();
        }
        return undefined;
      },
      subscribe: () => () => {},
    };

    try {
      await act(async () => {
        root.render(
          createElement(AppLanguageProvider, {
            locale: "en",
            children: createElement(FilesView, {
              id: "tool_files004",
              kind: "files",
              visible: true,
              bridge,
              defaultWorkspacePath: "/repo/wanex",
              sessionId: "ses_bound",
              onTitle: vi.fn(),
              onAdopt,
            }),
          }),
        );
        await Promise.resolve();
        await Promise.resolve();
      });

      // Switch search mode to Text and type query
      await act(async () => {
        host.querySelector<HTMLButtonElement>('[data-ui-explorer-search-mode="text"]')!.click();
      });
      const input = host.querySelector<HTMLInputElement>("[data-ui-explorer-search]")!;
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        setter.call(input, "createSessionToken");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
        await Promise.resolve();
      });

      expect(requests).toContainEqual({
        type: "files-grep",
        id: "tool_files004",
        query: "createSessionToken",
      });
      const hit = host.querySelector('[data-ui-explorer-grep-hit="src/app.ts:12"]');
      expect(hit).not.toBeNull();
      expect(hit?.textContent).toContain("createSessionToken");

      // Mention matched line straight into chat
      await act(async () => {
        host.querySelector<HTMLButtonElement>('[data-ui-explorer-grep-mention="src/app.ts:12"]')!.click();
      });
      expect(onAdopt).toHaveBeenCalledWith(
        "@src/app.ts#L12\n```\nconst token = createSessionToken();\n```",
      );

      // Switch to Changes tab: discard button appears for tracked src/app.ts, never for untracked notes.txt
      await act(async () => {
        host.querySelector<HTMLButtonElement>('[data-ui-files-mode="changes"]')!.click();
        await Promise.resolve();
      });
      expect(host.querySelector('[data-ui-git-discard="notes.txt"]')).toBeNull();
      const discardBtn = host.querySelector<HTMLButtonElement>('[data-ui-git-discard="src/app.ts"]');
      expect(discardBtn).not.toBeNull();

      // Step 1: click discard opens inline confirmation without mutating yet
      await act(async () => {
        discardBtn!.click();
      });
      expect(requests.some((req) => req.type === "files-git-discard")).toBe(false);
      const confirmBtn = host.querySelector<HTMLButtonElement>('[data-ui-git-discard-confirm="src/app.ts"]');
      expect(confirmBtn).not.toBeNull();

      // Step 2: confirm dispatches files-git-discard and updates list
      await act(async () => {
        confirmBtn!.click();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(requests).toContainEqual({
        type: "files-git-discard",
        id: "tool_files004",
        paths: ["src/app.ts"],
      });
      expect(host.querySelector('[data-ui-git-entry="src/app.ts"]')).toBeNull();
      expect(host.querySelector('[data-ui-git-entry="notes.txt"]')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
