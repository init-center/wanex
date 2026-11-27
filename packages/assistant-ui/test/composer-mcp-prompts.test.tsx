// @vitest-environment happy-dom

import { act, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { McpSettingsClient } from "../src/client/contracts.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import {
  ComposerCommandList,
  matchingComposerCommands,
  slashToken,
  useComposerCommands,
} from "../src/ui/composer/commands.js";
import {
  clearMcpComposerCatalogCache,
  McpPromptArgumentsDialog,
  useMcpComposerCommands,
} from "../src/ui/composer/mcp-prompts.js";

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

function createFixtureMcpClient(): McpSettingsClient {
  return {
    listServers: vi.fn(async () => ({
      kind: "assistant-host.mcp-servers" as const,
      servers: [
        {
          serverId: "docs",
          label: "Docs MCP",
          enabled: true,
          configurationState: "valid" as const,
          runtimeState: "ready" as const,
          toolCount: 1,
        },
      ],
    })),
    stageCredential: vi.fn(),
    saveServer: vi.fn(),
    updateServer: vi.fn(),
    setServerEnabled: vi.fn(),
    removeServer: vi.fn(),
    reloadServers: vi.fn(),
    catalog: vi.fn(async () => ({
      capabilities: { tools: true, resources: true, prompts: true },
      tools: [{ name: "lookup", inputSchema: { type: "object" } }],
      resources: [
        {
          name: "Architecture Notes",
          uri: "memo://arch",
          description: "System design overview",
          mimeType: "text/markdown",
        },
      ],
      prompts: [
        {
          name: "standup",
          description: "Daily standup template",
          arguments: [],
        },
        {
          name: "code_review",
          description: "Review changes in a target area",
          arguments: [
            { name: "area", description: "Module or path", required: true },
            { name: "focus", description: "Optional focus", required: false },
          ],
        },
      ],
    })),
    previewPrompt: vi.fn(async ({ name, arguments: args }) => ({
      text:
        name === "standup"
          ? "Yesterday / Today / Blockers"
          : `Review ${args.area}${args.focus ? ` focusing on ${args.focus}` : ""}`,
      truncated: false,
    })),
    previewResource: vi.fn(async ({ uri }) => ({
      text: `Contents of ${uri}: Wanex Kernel`,
      truncated: false,
    })),
  };
}

function Harness({ mcpSettings }: { readonly mcpSettings: McpSettingsClient }) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string>();
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const slash = useComposerCommands("session");
  const token = slashToken(draft, draft.length);
  const mcp = useMcpComposerCommands({
    mcpSettings,
    active: slash.visible && !!token,
    tokenRange: token ? { start: token.start, end: token.end } : undefined,
    onInsertText: (inserted, range) => {
      const start = range ? range.start : draft.length;
      const end = range ? range.end : draft.length;
      setDraft(`${draft.slice(0, start)}${inserted}${draft.slice(end)}`);
      slash.dismiss();
    },
    onError: (msg) => setError(msg),
  });
  const matches = slash.visible && token ? matchingComposerCommands(token.token, mcp.commands) : [];
  return (
    <AppLanguageProvider locale="en">
      <textarea
        ref={ref}
        aria-label="composer"
        value={draft}
        onFocus={() => slash.focus()}
        onChange={(e) => {
          slash.reset();
          setDraft(e.target.value);
        }}
      />
      <ComposerCommandList
        anchor={ref}
        commands={matches}
        state={slash}
        index={0}
        select={(cmd) => cmd.select()}
      />
      <McpPromptArgumentsDialog
        pending={mcp.pendingPrompt}
        busy={mcp.busy}
        error={mcp.dialogError}
        onClose={mcp.closePromptDialog}
        onSubmit={mcp.submitPromptArguments}
      />
      {error ? <div role="alert">{error}</div> : null}
    </AppLanguageProvider>
  );
}

function setControlValue(el: HTMLTextAreaElement | HTMLInputElement, value: string): void {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  setter?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}

describe("Composer MCP prompts and resources", () => {
  it("lazily loads MCP prompts and resources on slash and expands zero-arg prompts, parameterized prompts, and resources", async () => {
    const mcpSettings = createFixtureMcpClient();
    clearMcpComposerCatalogCache(mcpSettings);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    roots.push(root);
    await act(async () => {
      root.render(<Harness mcpSettings={mcpSettings} />);
    });

    // Zero cold-start calls before typing "/"
    expect(mcpSettings.listServers).not.toHaveBeenCalled();

    const textarea = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="composer"]')!;
    await act(async () => {
      textarea.focus();
      textarea.dispatchEvent(new FocusEvent("focus", { bubbles: true }));
      setControlValue(textarea, "/stan");
    });
    await flush();

    const standupOption = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(
      (btn) => /standup/i.test(btn.textContent ?? ""),
    );
    expect(standupOption).toBeTruthy();
    await act(async () => {
      standupOption!.click();
    });
    await flush();
    expect(textarea.value).toBe("Yesterday / Today / Blockers");

    // Parameterized prompt opens argument dialog
    await act(async () => {
      setControlValue(textarea, "/code_review");
    });
    await flush();
    const reviewOption = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(
      (btn) => /code_review/i.test(btn.textContent ?? ""),
    );
    expect(reviewOption).toBeTruthy();
    await act(async () => {
      reviewOption!.click();
    });
    await flush();

    const form = document.querySelector<HTMLFormElement>("[data-ui-mcp-prompt-dialog]")!;
    expect(form).toBeTruthy();
    const areaInput = form.querySelector<HTMLInputElement>('[data-ui-mcp-prompt-arg="area"]')!;
    const focusInput = form.querySelector<HTMLInputElement>('[data-ui-mcp-prompt-arg="focus"]')!;
    await act(async () => {
      setControlValue(areaInput, "runtime");
      setControlValue(focusInput, "security");
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await flush();
    expect(textarea.value).toBe("Review runtime focusing on security");

    // Resource insertion frames server + URI + excerpt
    await act(async () => {
      setControlValue(textarea, "/arch");
    });
    await flush();
    const resourceOption = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(
      (btn) => /architecture-notes/i.test(btn.textContent ?? ""),
    );
    expect(resourceOption).toBeTruthy();
    await act(async () => {
      resourceOption!.click();
    });
    await flush();
    expect(textarea.value).toContain("[MCP resource Docs MCP · Architecture Notes (memo://arch)]");
    expect(textarea.value).toContain("Contents of memo://arch: Wanex Kernel");
  });
});
