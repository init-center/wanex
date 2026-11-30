import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { HomeReadModel } from "@wanex/assistant";
import {
  createTuiFullScreen,
  type TuiFullScreenClient,
} from "../../src/full-screen/index";
import { TuiSelectOverlay } from "../../src/full-screen/components";
import {
  createTuiAutocompleteProvider,
  matchTuiSlashCommand,
} from "../../src/full-screen/slash-commands";
import { highlightTerminalCode } from "../../src/full-screen/syntax";
import {
  getTuiTheme,
  getTuiThemeMode,
  setTuiThemeMode,
  tuiSelectListTheme,
} from "../../src/full-screen/theme";
import { TuiTranscriptView } from "../../src/full-screen/transcript";
import { createScreenLocalization } from "../../src/i18n/screen";
import { TuiVirtualTerminal } from "./virtual-terminal";

afterEach(() => {
  setTuiThemeMode("dark");
});

function createMinimalFullScreenClient(
  markdownReply: string,
): {
  readonly client: TuiFullScreenClient;
  readonly submitMock: ReturnType<typeof vi.fn>;
} {
  const submitMock = vi.fn(async () => ({
    ok: false as const,
    error: { code: "unexpected_submit", message: "Should not submit slash command" },
  }));
  const home: HomeReadModel = {
    schemaVersion: 1,
    state: {
      activeSessionId: "session-v2",
      selection: { kind: "session", sessionId: "session-v2" },
      preferences: { language: "en" },
    },
    providerReadiness: {
      status: "ready",
      canRun: true,
      activeEndpoint: {
        providerId: "openai",
        endpointId: "ep-1",
        model: { id: "gpt-5.4", displayName: "GPT-5.4" },
      },
    },
    assistant: {
      sessions: {
        recent: [
          {
            sessionId: "session-v2",
            title: "Lunar Workbench",
            updatedAt: "2026-11-30T00:00:00.000Z",
            messageCount: 1,
            hasActiveOperation: false,
          },
        ],
      },
    },
  } as unknown as HomeReadModel;

  const client = {
    readHome: async () => ({ ok: true as const, value: home }),
    readSessionTranscript: async () => ({
      ok: true as const,
      value: {
        sessionId: "session-v2",
        rows: [
          {
            id: "row-1",
            role: "assistant",
            status: "completed",
            parts: [{ type: "text", text: markdownReply }],
          },
        ],
      },
    }),
    readTeamConversation: async () => ({ ok: false as const, error: { code: "not_found", message: "none" } }),
    listTeamConversations: async () => ({ ok: true as const, value: { conversations: [] } }),
    readTrackedConversationOperation: async () => ({
      ok: true as const,
      value: { kind: "assistant.conversation-operation.none" as const },
    }),
    readConversationAttachments: async () => ({
      ok: true as const,
      value: { sessionId: "session-v2", attachments: [] },
    }),
    submitConversationOperation: submitMock,
    subscribeSurfaceEvents: () => () => undefined,
  } as unknown as TuiFullScreenClient;

  return { client, submitMock };
}

describe("Wanex TUI v2 (pi-tui 1.7.0 + Lunar theme)", () => {
  it("highlights TypeScript syntax and unified diffs with ANSI SGR styling", () => {
    const palette = getTuiTheme();
    const tsLines = highlightTerminalCode(
      'export const count = 42;\n// comment\nconst msg = "hi";',
      "ts",
      palette,
    );
    expect(tsLines).toHaveLength(3);
    expect(tsLines.join("\n")).toContain("\u001b[");
    expect(tsLines.join("\n")).toContain("export");
    expect(tsLines.join("\n")).toContain("42");

    const diffLines = highlightTerminalCode(
      "@@ -1,2 +1,2 @@\n-old line\n+new line\n context",
      "diff",
      palette,
    );
    expect(diffLines).toHaveLength(4);
    expect(diffLines[0]).toContain("@@ -1,2 +1,2 @@");
    expect(diffLines[1]).toContain("-old line");
    expect(diffLines[2]).toContain("+new line");
    expect(diffLines[0]).toContain("\u001b[");
  });

  it("matches built-in slash commands and exposes '/' and '@' autocomplete", async () => {
    expect(matchTuiSlashCommand("/theme")).toBe("theme");
    expect(matchTuiSlashCommand("/exit")).toBe("quit");
    expect(matchTuiSlashCommand("/sidebar")).toBe("sidebar");
    expect(matchTuiSlashCommand("/unknown-cmd")).toBeUndefined();
    expect(matchTuiSlashCommand("hello /theme")).toBeUndefined();

    const provider = createTuiAutocompleteProvider(process.cwd(), () => false);
    const slashResult = await provider.getSuggestions(["/th"], 0, 3, {
      signal: new AbortController().signal,
    });
    expect(slashResult?.items.some((item) => item.value === "theme")).toBe(true);

    const fileResult = await provider.getSuggestions(["./package"], 0, 9, {
      signal: new AbortController().signal,
      force: true,
    });
    expect(fileResult?.items.some((item) => item.value.includes("package.json"))).toBe(true);
  });

  it("renders rounded Unicode bordered overlays", () => {
    const overlay = new TuiSelectOverlay(
      "Choose Model",
      [{ value: "gpt-5.4", label: "GPT-5.4", description: "Default model" }],
      {
        selectedIndex: 0,
        theme: tuiSelectListTheme,
        onSelect: () => undefined,
        onCancel: () => undefined,
      },
    );
    const rendered = overlay.render(60).join("\n");
    expect(rendered).toContain("╭─");
    expect(rendered).toContain("Choose Model");
    expect(rendered).toContain("GPT-5.4");
    expect(rendered).toContain("╰─");
  });

  it("renders Markdown headings, code blocks, and diffs in TuiTranscriptView", () => {
    const screen = createScreenLocalization("en");
    const view = new TuiTranscriptView(process.cwd(), screen);
    view.update({
      selection: { kind: "session", sessionId: "session-v2" },
      transcript: {
        sessionId: "session-v2",
        rows: [
          {
            id: "r1",
            role: "assistant",
            status: "completed",
            parts: [
              {
                type: "text",
                text: "## Summary\n\n- Fixed layout\n\n```ts\nconst ok = true;\n```",
              },
            ],
          },
        ],
      } as never,
      operation: undefined,
      team: undefined,
      transientAssistantText: undefined,
      busy: false,
    });
    const rendered = view.render(80).join("\n");
    expect(rendered).toContain("Summary");
    expect(rendered).toContain("Fixed layout");
    expect(rendered).toContain("const");
    expect(rendered).toContain("true");
    expect(rendered).toContain("\u001b[");
  });

  it("renders wide sidebar, handles Ctrl+B / /theme / /quit locally, and hides sidebar on narrow screens", async () => {
    const { client, submitMock } = createMinimalFullScreenClient(
      "## Ready\n\nUse `/theme` to switch themes.",
    );

    // Wide terminal (>= 100 columns): sidebar visible
    const wideTerminal = new TuiVirtualTerminal(120, 28);
    const wideHandle = createTuiFullScreen({
      client,
      terminal: wideTerminal,
      language: "en",
    });
    await wideHandle.start();

    const initialScreen = await wideTerminal.text();
    expect(initialScreen).toContain("◆ Wanex  Lunar Workbench");
    expect(initialScreen).toContain("Workspace");
    expect(initialScreen).toContain("gpt-5.4");
    expect(initialScreen).toContain("Ready");
    expect(wideTerminal.outputHistory()).toContain("\u001b[");

    // Toggle sidebar off via Ctrl+B
    wideTerminal.sendInput("\x02");
    await new Promise((resolve) => setTimeout(resolve, 40));
    const afterCtrlB = await wideTerminal.text();
    expect(afterCtrlB).toContain("Sidebar hidden");
    expect(afterCtrlB).not.toContain("Workspace");

    // Toggle theme via /theme slash command (must NOT call submitConversationOperation)
    expect(getTuiThemeMode()).toBe("dark");
    wideTerminal.sendInput("/theme");
    await new Promise((resolve) => setTimeout(resolve, 25));
    // First Enter accepts/submits the slash command (or closes autocomplete, second submits)
    wideTerminal.sendInput("\r");
    await new Promise((resolve) => setTimeout(resolve, 25));
    if (getTuiThemeMode() === "dark") {
      wideTerminal.sendInput("\r");
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(getTuiThemeMode()).toBe("light");
    expect(submitMock).not.toHaveBeenCalled();
    expect(await wideTerminal.text()).toContain("Switched to light theme");

    // Quit cleanly via /quit slash command
    wideTerminal.sendInput("/quit");
    await new Promise((resolve) => setTimeout(resolve, 25));
    wideTerminal.sendInput("\r");
    await new Promise((resolve) => setTimeout(resolve, 25));
    wideTerminal.sendInput("\r");
    const reason = await wideHandle.waitUntilStopped();
    expect(reason).toBe("quit");
    expect(submitMock).not.toHaveBeenCalled();

    // Narrow terminal (< 100 columns): sidebar automatically hidden
    const narrowTerminal = new TuiVirtualTerminal(80, 24);
    const narrowHandle = createTuiFullScreen({
      client,
      terminal: narrowTerminal,
      language: "en",
    });
    await narrowHandle.start();
    const narrowScreen = await narrowTerminal.text();
    expect(narrowScreen).toContain("◆ Wanex  Lunar Workbench");
    expect(narrowScreen).not.toContain("Workspace");
    await narrowHandle.stop();
  });
});
